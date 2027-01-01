# Sleep, supply and feedback probes

## Light sleep

Run `npm run build`, `npm run guests` and
`node --test --test-name-pattern 'light sleep' tests/firmware/diagnostic.test.ts`.
The [standalone guest](../../firmware/light-sleep/main/main.c) uses UART0
and the same F318 board as the other guests. Its merged image is
`.local/light-sleep-build/merged-binary.bin`.

For a baseline, build ESP-IDF 6.1’s [unchanged light_sleep example][sleep]
for ESP32-S31 and use its merged image with `--console uart0` in the
[native launcher](../verification.md#native-control). On Apple Silicon it passed the
GPIO61 idle check, announced GPIO, timer and UART readiness, reported
two timer wakes after 1,997 and 1,998 ms and entered sleep again. GPIO61
shares [BOOT and the LED ring](../hardware.md#reconciling-the-sources).
The example prints one reason with timer taking priority. Its UART
setup succeeds even though [esp-emu 1.7.0][wake] lacks S31 UART wake.

The diagnostic checks the sleep result and full [wake mask][mask].
Only the 150 ms timer is armed for the first two cycles. The guest then
also enables GPIO2 low. After each selected `SLEEP` marker the script
schedules [dial](../hardware/inputs.md#dial) A or B 100 ms later in virtual time.
The 75 ms pulse overlaps the timer deadline so a low pad confirms
delivery even when the timer wakes the guest.

| Cycle | Input | Wake mask | Low pad on return | Guest sleep (ms) | UART0 reply |
| --- | --- | --- | --- | ---: | --- |
| 0 | None | Timer 0x10 | Neither | 147.789 | Q → 81 |
| 1 | B | Timer 0x10 | GPIO2 | 148.106 | R → 82 |
| 2 | None | Timer 0x10 | Neither | 148.105 | S → 83 |
| 3 | A | Timer 0x10 | GPIO3 | 148.164 | T → 84 |
| 4 | B | GPIO 0x80 | GPIO2 | 111.651 | U → 85 |
| 5 | None | Timer 0x10 | Neither | 148.105 | V → 86 |

All six calls returned `ESP_OK`. Each challenge followed `READY` with
both pins high. The test allows 140–160 ms for timer wakes and 90–130 ms
for GPIO wake. Moving only cycle 4’s pulse from 85 to 115 ms shifted
the native trace by 30 ms and guest sleep from 99.152 to 127.275 ms.
These are virtual timings.

Changing only cycle 4’s input to A failed the unchanged assertion with
mask 0x10 and GPIO3 low. Restoring B passed. Holding B low before entry
also produced `ESP_OK` and 0x80, but returned in 327 µs. The test checks
both pins before sleep and rejects such immediate wakes.

## WS2812 ring

After rebuilding, run `npm run diagnostic`. The [ESP-IDF guest](../../firmware/diagnostic/main/main.c)
sends twelve distinct GRB triples on GPIO61, most significant bit first,
using RMT without DMA. At 10 MHz the nominal high/low times are 300/1000 ns
for zero and 800/700 ns for one. [Worldsemi, pp. 4–5][worldsemi] specifies
at least 1.25 µs per bit and more than 280 µs low for reset. The guest
leaves the output low. The [stock decoder][strip] needs only 50 µs low,
so a decoded frame alone cannot establish timing compliance.

In a [native session](../verification.md#native-control), send
`part ring state` after `ready`. Expect `frames=1 pixels=12` and indexed
RGB values starting with red, green and blue and ending with `11=#123456`.

The [host test](../../tests/host/guest.test.ts) checks every colour after
boot, chip reset (two frames) and process restart (one frame). The guest
disables RMT after transmission but reserves the channel until reset to
hold DIN low. Deleting it [disables GPIO output][destroy]. In esp-emu
1.7.0 this raised GPIO61, and the decoder counted an extra leading bit
on the next boot. Pixel 0 changed from `#ff0000` to `#7f0080`.

Run `npm run factory` separately with the [local V1.0 image](factory.md#factory-acceptance).
The native test checks esp-emu’s report of a DMA request on RMT TX
channel 3. In a separate run 100 virtual ms after `BOOT_FINISHED`, the
ring reported `frames=0 pixels=0`. The test checks the request without
requiring the emulator to keep producing zero frames.

## ADC

After rebuilding, run `node --test --test-name-pattern ADC2 tests/firmware/diagnostic.test.ts`.
In a [native session](../verification.md#native-control), send `part battery input set:position=40`
on the control connection, then type `V` in the emulator terminal. Each V
requests one conversion before the usual `sync 86` response. Expect
`ADC gpio=51 unit=2 channel=1 raw=3646`.

The [potentiometer][adc-source] drives GPIO51 directly in 33 mV steps.
The test checks both the drive trace and the guest output. Equivalent
rail values assume the [ideal divider](../hardware/feedback.md#switched-supply-and-adc).
Zero and overrange are emulation-only controls.

| Position (%) | Equivalent VCC_OUT (mV) | GPIO51 (mV) | Guest raw code |
| ---: | ---: | ---: | ---: |
| 0 | 0 | 0 | 2197 |
| 40 | 3300 | 1320 | 3646 |
| 45 | 3712.5 | 1485 | 3827 |
| 51 | 4207.5 | 1683 | 4045 |
| 60 | 4950 | 1980 | 4371 |
| 61 | 5032.5 | 2013 | 4393 |

Returning to 40% restored 3646. Moving only the wiper to GPIO50 left
every GPIO51 reading at 2197. The expected codes use the [emulator’s
±2000 mV range][adc-span] and [ESP-IDF’s S31 high code][adc-high] of
4393 with linear interpolation, rounding and saturation. A separate
sweep of all 101 positions matched this model on esp-emu 1.7.0. The pinned
[ESP-IDF 6.1 target][adc-cali] returned `ESP_ERR_NOT_SUPPORTED` from
`adc_cali_check_scheme`. Treat these as emulator codes. Physical gain,
offset and clipping remain unverified.

## DRV2605L

After rebuilding the part and guest, run `npm run diagnostic`. Before
`ready` the guest reads back the internal trigger mode, LRA library and
sequence on the shared touch bus. Expect this line on USB Serial/JTAG.

```text
DRV2605L mode=0 library=6 sequence=82,84,00 go=1,0 cancel=1,0
```

Two [wait entries](../hardware/feedback.md#haptic-driver) total 60 ms. The
guest samples GO after roughly 35 and 75 virtual ms. It then starts
effect 1, a 100 ms wait and effect 1 again, reads GO high, cancels and
reads it low. The native test also checks the requests and replies at
0x5A. `npm test` checks the exact virtual deadlines, sequence limits,
retrigger, clock rewind, standby and reset.

[sleep]: https://github.com/espressif/esp-idf/tree/fff9895c82d744c7237be8847347bdd1b07c6643/examples/system/light_sleep
[wake]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/FEATURES.md#L132
[mask]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hw_support/include/esp_sleep.h#L111-L122
[worldsemi]: https://www.world-semi.com/downloads/datasheets/en/ws2812e-1313-2.1.pdf#page=4
[strip]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/ws2812/README.md
[destroy]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_rmt/src/rmt_tx.c#L213-L218
[adc-source]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/potentiometer/README.md
[adc-span]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/PARTS.md#L369-L376
[adc-high]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_adc/test_apps/adc/main/test_common_adc.h#L122-L128
[adc-cali]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_adc/esp32s31/include/adc_cali_schemes.h
