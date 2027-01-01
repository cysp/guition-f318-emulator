# Touch identification and interrupt timing

Both unmodified guests needed a successful ChipID read. Both
logged and accepted all four values tested. **GUITION’s board test polls.
Factory V1.0 needs GPIO8 interrupts.** A missing tap can originate
at the simulated scan or later, when the guest reads the latest report.

## Evidence

The [F318 drawing](../hardware/inputs.md#touch) routes INT to GPIO8. GUITION’s
[board configuration][board] leaves that pin unused. Its pinned
[CST816S driver][driver] (1.1.1~1) matched the ZIP’s Arduino
`esp_lcd_touch_cst816s.c` byte for byte. It logs the ID and returns
success after a successful read. V1.0 logged CST816 version 1.0.3.
The observations below come from the two binaries on Apple Silicon
with esp-emu 1.7.0.

| Observation | GUITION board test | Factory V1.0 |
| --- | --- | --- |
| GPIO8 configuration | 0x00000000, IRQ disabled | 0x00002100, falling edge enabled |
| I²C0, 7-bit address 0x15 | Five bytes from 0x02 every 33 ms (median) | 15 bytes from 0x00, one read per change in the long gesture |
| Press, move, release | Five reads at each point, then zero contacts. Both white dots remained. | Three reads. The timer changed from 25:00 to 00:25 on press and stayed there. |
| Suppress only INT | Same 91 report reads over the run and both dots | No report reads. Timer stayed at 25:00. |

Both probed 0x15, read one byte from 0xA7 and printed its decimal
value. Changing 0xB5 to 0xB4, 0x00 or 0xFF preserved the long gesture
in both guests. Returning a NACK on just that read left the probe
working and eliminated report reads. GUITION displayed “Touch
initialization failed”. V1.0 logged `Read version failed` and still
reached `BOOT_FINISHED`. The dial opened the timer but touch had no effect.

The [CST816S register description][registers] names ChipID without
specifying a value. Page 3 gives a default 1 ms low pulse (0xED)
and 10 ms normal scan period (0xEE). Varying only pulse width to
0.1 or 20 ms preserved both long gestures. Factory reads followed
the three pulse requests by 0.621, 13.621 and 3.621 ms at all three
widths. Even the shortest pulse worked when the read came later.
The trace timestamps show virtual bus activity. They cannot establish
when an interrupt handler ran.
Neither guest accessed 0xED, 0xEE or the IRQ controls at 0xFA.
Keep the default timing of the [model](../../parts/cst816/src/lib.rs) unchanged pending
[physical checks](../measurements.md).

## Short taps

Schedule the same 5 ms contact at three offsets. With the standard
scan phase each produced two pulse requests 10 ms apart (rounded).
Count only the test tap, excluding GUITION’s menu selection.

| Start offset | GUITION board test | Factory V1.0 |
| --- | --- | --- |
| 60 ms | No dot | Press and release read, 00:25 |
| 70 ms | No dot | Only release read, 25:00 |
| 80 ms | One dot | Press and release read, 00:25 |

At 60 ms GUITION polled at 2886.11 and 2919.11 ms. The simulated
controller requested press and release pulses between those reads,
at 2890.00 and 2900.05 ms. At 80 ms the same
2919.11 ms poll saw the press. In V1.0 at 70 ms both pulse requests
preceded the sole read at 3430.64 ms. The report already contained
zero contacts. This does not establish how many handlers ran.

Shift only the scan grid by 5 ms and repeat the 60 ms case. Neither
guest produced a tap response. The part emitted **no** tap pulses.
The same shift preserved both long gestures. Restoring the original
part reproduced the 60 ms results. These offsets depend on the images
and schedule. They give no minimum reliable tap duration on hardware.

## Reproduce

1. Run `npm run build`. Use the [GUITION launcher and image](guition.md#reproduce)
   and [factory V1.0](../evidence/README.md#source-identity) in separate
   fresh processes with UART0, the blank slot 0 card and disposable flash
   copies. Omit audio recording. Log `BusRequest,BusReply,PulseDrive`.
   Match touch requests and replies by correlation ID.
2. For GUITION wait 2300 ms, press (181,140) for 175 ms, release and
   wait 350 ms. For V1.0 wait for `BOOT_FINISHED`, delay 1300 ms,
   send `part dial input b` and delay 500 ms. Take a screenshot.
3. Send `part touch input down:125,75`, delay 175 ms and capture.
   Send `part touch input move:139,80`, delay 175 ms and capture.
   Send `part touch input up`, delay 400 ms and capture. Compare
   bytes 0–4 (GUITION) or 2–6 (factory) with `01 00 7d 00 4b`,
   `01 00 8b 00 50` and five zeros. Check both pixels against the
   initially black canvas. Compare the [timer regions](../../tests/firmware/references.ts)
   with the historical `start` and `touch` images.
4. For a short tap replace step 3 with consecutive controls
   `part touch input down:125,75 after 60` and `part touch input up after 65`.
   Delay 460 ms and capture. Increase both offsets together by 10 ms
   per run, keeping the final delay fixed.
5. In a disposable checkout change one thing in the CST816 part per
   run, rebuilding with `npm run build`. Change the 0xA7 reply byte
   or return `Some(reply)` there before setting ACK. In `poll`, change
   the pulse width in ns or replace the final `Some(play(...))` with
   `None` **after** updating `reported`. For the phase test set
   `self.next = ((now + 5_000_000) / 10_000_000 + 1) * 10_000_000 - 5_000_000;`.
   The unchanged [factory timer test](../../tests/firmware/factory.test.ts)
   passed, failed at the `touch` screenshot with pulses suppressed,
   then passed with the byte-identical restored Wasm.
6. Check GPIO8 separately with [GDB](../verification.md#guest-pad-readback)
   after the first screenshot. Allow an extra 2200 ms at the end.
   Read `x/wx 0x20583114`. Both [ESP-IDF 6.1][idf] and the
   [factory revision][factory] put interrupt type in bits 9–7 and
   interrupt enable in bits 17–13.

[board]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_devices.yaml#L74-L113
[driver]: https://github.com/espressif/esp-bsp/blob/ab5696c61e761b272a163740f94b0e5720c3dde4/components/lcd_touch/esp_lcd_touch_cst816s/esp_lcd_touch_cst816s.c#L194-L204
[registers]: https://files.waveshare.com/wiki/common/CST816S_register_declaration.pdf
[idf]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/gpio_reg.h#L1541-L1627
[factory]: https://github.com/espressif/esp-idf/blob/0e6b480f858c69862ffb6001d96e9eef74599a6e/components/soc/esp32s31/register/soc/gpio_reg.h#L1541-L1627
