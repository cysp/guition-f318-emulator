# Flash and card probes

## Flash isolation

Run `npm run build`, `npm run guests` and then
`node --test --test-name-pattern NVS tests/host/guest.test.ts`. The
[host test](../../tests/host/guest.test.ts) opens two sessions on the same
`.local/nvs-build/merged-binary.bin`. This is ESP-IDF 6.1’s unmodified
[nvs_rw_blob example][nvs] with its default 2 MiB flash header. Each boot
appends the elapsed milliseconds as a 32-bit value to
`storage:array_data` and commits it.
The values can repeat. Check the indices and retained values on UART0.

| Action | Session A entries | Session B entries |
| --- | ---: | ---: |
| Boot A, then reset its chip | 1 → 2 | — |
| Boot B | 2 | 1 |
| Software reset A, then chip reset B | 3 | 2 |
| Restart A, then chip reset B | 1 | 3 |

The test waits for the current boot’s completion line, checks for one
new entry with all previous values intact and compares the source
image byte for byte after shutdown.
[esp-emu keeps flash in memory across resets][flash]. Restart creates
a new process from the session’s saved input. Neither action writes
back to the source file.

For an independent check, use the [native launch command](../verification.md#native-control)
with `--firmware .local/nvs-build/merged-binary.bin --console uart0`.
On UART0 wait for `Blob operations completed.` in place of `@F1`. Then
send `read-region 0x9000 0x6000 .local/boot1.nvs` from the control client
with the emulator running in the repository root. Use a new filename
after each `reset` or `reset --soft`. Run ESP-IDF’s parser in the
activated ESP-IDF environment.

```sh
python .local/idf/components/nvs_flash/nvs_partition_tool/nvs_tool.py -d blobs .local/boot1.nvs
```

On Apple Silicon the parser reported 4, 8 and 12 bytes over three boots,
then 4 after restart. The other session’s 24 KiB NVS partition stayed
byte-identical across operations on its peer. Erasing the virtual NVS
partition before reset lost the second entry. Copying A’s three-entry
partition to B before its reset produced four entries instead of two.
Starting a new process with A’s three entries preserved gave four
instead of one. Flipping one bit of the first saved value before
appending preserved the count but changed 0 to 1. All four controls
failed the test and it passed after restoration.

The example’s [unrelated float log][floats] reads two elements past
the end of a two-element array. Ignore that line. A disposable build
removing just the two extra arguments and format specifiers produced
identical NVS bytes in six comparisons.

## SDMMC

At boot the ESP-IDF guest probes [slot 0](../hardware.md#reconciling-the-sources)
before starting the display. After rebuilding the board and guests, run
`node --test --test-name-pattern SDMMC tests/firmware/diagnostic.test.ts`.

- With a temporary 512 KiB raw image, the guest reads sectors 7 and 8 in
  one request. Node computes CRC32 over the two distinct sectors independently
  of the guest’s ROM routine. Expect `SDMMC slot=0 width=4 ctype=1 ssr=2 crc=644103cf`.
- Without `--sd`, expect `SDMMC init ESP_ERR_TIMEOUT`, normal readiness and
  a USB Serial/JTAG reply to Q. A timeout alone cannot identify a missing
  card. Moving the image to slot 1 produced the same timeout.

The [launcher](../../tests/firmware/native.ts) attaches images read-only.
Other runs keep the blank 64 MiB FAT16 card. The probe reads raw blocks
without mounting or formatting a filesystem.

On esp-emu 1.7.0, changing only the slot width to one bit preserved the
CRC and the card’s SD Status width field (`ssr=2`). ESP-IDF’s selected
width fell to 1 and the [controller’s CTYPE register][ctype] changed from
1 to 0. The test checks both settings. This verifies the guest’s four-bit
configuration and data delivery. Individual data lines remain unverified.

### Replace a card between reads

Send `S` over USB Serial/JTAG to run the boot probe again. Each probe
initialises the host, slot and card, then [releases the slot][sd-release]
even if card initialisation times out. On sheet `PWR`, CARD1 pin 2
(`CD/DAT3`) carries D3. The separate `SWITCH` pin 9 is marked unconnected.
The [BSP][sd-bsp] also disables card detect. The guest discovers an
empty slot when it probes.

ESP-IDF 6.1 [drives D3 high][sd-d3] during setup. [Slot removal][sd-remove]
disables that output but leaves its GPIO reservation. Both reprobes
warned of a GPIO23 conflict until the diagnostic called
[`gpio_reset_pin`][sd-reset] after teardown. Reset the [fixed D3 pad][sd-pads]
for the selected slot. Using the caller’s GPIO23 in the slot 1 comparison
left GPIO38 reserved. Both CRCs stayed the same after cleanup.

The SDMMC test uses one running guest. Only sectors 7 and 8 differ
between images A and B. Wait for each reply before the next step.

| Action | Guest output |
| --- | --- |
| Boot with A on slot 0 | Four-bit read, CRC `644103cf`, then `ready` |
| [Eject][sd-control] with `sd eject slot`, send `S` | `SDMMC init ESP_ERR_TIMEOUT`, then `sync 83` |
| Send `Q` while empty | `sync 81` |
| Run `sd insert replacement.img,ro,slot=0`, send `S` | Four-bit read, CRC `2491fd42`, then `sync 83` |
| Send `Z` | `sync 90` |

The test checks the reports in order with sequence numbers 0–4.
Changing only the insert command to use `card.img` again returned
`644103cf` and failed the second CRC check. Restoring B passed.
This covers idle replacement on esp-emu 1.7.0. Removal during a transfer,
filesystem recovery and physical contact timing remain untested.

### Can the same pins select either slot?

Sheets `PWR` (CARD1) and `S31` route the socket to GPIO20–25. The ZIP
demo's `device/sd_card.c` uses [ESP-IDF's S31 default, slot 0][default-slot].
The [BSP][sd-bsp] explicitly selects slot 1. [Board Manager 0.7.3~1][bm]
copies that value into the host configuration. On S31 [neither slot
supports GPIO matrix routing][sd-ll]. The [driver][sd-host] uses the
[slot's fixed pads][sd-pads] even when the caller supplies pin numbers.

To compare, change only `host.slot` in `probe_sdmmc`, rebuild the guest
and boot each image with the same test card attached first with
`--sd card.img,ro,slot=0` and then with `slot=1`. On esp-emu 1.7.0,
`gpio_get_io_config` after `sdmmc_host_init_slot` showed the following
groups changing from their initial mux settings.

| Guest slot | Pads configured | Card on 0 | Card on 1 |
| --- | --- | --- | --- |
| 0 | GPIO20–25 | CTYPE 1, CRC 644103cf | timeout |
| 1 | GPIO35–40 | timeout | CTYPE 2, CRC 644103cf |

Changing only the slot 0 guest’s CLK field to GPIO39 also left the pad group
and CRC unchanged. Matching the virtual card to a slot 1 guest can hide a board
wiring error. Keep slot 0 for the F318. Confirm the delivered revision
and probe CLK, CMD and D0–D3 during a read before claiming physical support.

### Does the card require a routed clock?

**esp-emu 1.7.0 delivered data with CLK disconnected in the guest.**
The [register snapshots](../verification.md#guest-pad-readback) showed CTYPE 1 and mux 4
on GPIO20–25 for factory playback, CTYPE 2 and mux 4 on GPIO35–40 for
GUITION’s SD test. The other group read mux 0 in each run. Both set bit 0 of CNNT_IO_MUX_CTRL.

The [pin header][sd-pads] names function 0 for slot 0 and 4 for slot 1.
The [driver][sd-func] writes [function 4][sd-ll] for both slots and
[enables the dedicated path][sd-ded] at controller setup.
[Espressif TRM v0.3 §7.7][sd-trm]
describes this bit as switching **all** GPIO20–25 away from the generic
mux. Thus a mux value alone cannot establish which pads carry the clock.
The manual still lists its SDHOST chapter as pending.

To reproduce in emulation, use a disposable copy of `probe_sdmmc`.
After card initialisation repeat the two-sector read five times, clearing
the destination first. Read back both words before and after each read.
Change only GPIO24's mux (bits 14–12 at `0x20582060`), then the dedicated
selector (bit 0 at `0x205883f4`), then restore them in reverse order.

| Dedicated bit | GPIO24 mux word | First sector | Card A CRC | Card B CRC |
| ---: | --- | ---: | --- | --- |
| 1 | 0x4e02 | 7 | 644103cf | 2491fd42 |
| 1 | 0x1e02 | 9 | f345d8c4 | 055a3507 |
| 0 | 0x1e02 | 11 | 02cef782 | 288e229e |
| 1 | 0x1e02 | 13 | 78f42add | ab24a8b2 |
| 1 | 0x4e02 | 15 | 493ba64f | c0540bc9 |

Extend the [test pattern](../../tests/firmware/diagnostic.test.ts) from
sector 7 through 16 without restarting the byte index. Boot once per
card. All ten CRCs matched Node's CRC32. In the middle row GPIO24
selected ordinary GPIO (GPIO_FUNC24_OUT_SEL_CFG at `0x20583b54` read
256, GPIO_ENABLE at `0x20583034` had bit 24 clear).
Both runs still reported four-bit mode and replied to Q. Reading
sectors 7–8 every time also preserved both original CRCs. The slot
comparison tests controller and card selection. It cannot detect this
disconnected clock configuration.

### Who controls CLK after teardown?

**ESP-IDF 6.1 left the dedicated selector set. The virtual GPIO still
worked.** On Apple Silicon, esp-emu 1.7.0 delivered GPIO24 pulses to a
passive part with the selector both set and clear. The [S31 manual,
§7.7.1][sd-trm] assigns GPIO20–25 as a group to the dedicated path
when set. A successful virtual toggle cannot establish that a physical
peripheral can reclaim GPIO24. Keep the board on slot 0. On GUITION’s
`S31` and `PWR` sheets, U1 pin 32 (SDIO_CLK) connects to CARD1 pin 5
via SDMMC_SCK. GPIO39 goes to FPC1 pin 14 on `CONN`, pin 18 on `P_CONN`.

The [host setup][sd-ded] selects that group before slot initialisation.
[Removing the slot][sd-remove] calls
[`gpio_output_disable`][sd-oe] on CLK. This selects GPIO function 1
and software output enable. [Deleting the controller after the last slot][sd-delete]
[gates the bus clock][sd-gate] and [powers down memory][sd-hal].
None clears the dedicated selector. Even a slot 1 probe therefore
leaves a setting that affects the slot 0 group according to the manual.

Both guests reproduced the [slot comparison](#can-the-same-pins-select-either-slot)
and timed out with no card. All six cases followed the same sequence
on the fixed CLK (GPIO24 for slot 0, GPIO39 for slot 1).
These are first-boot register words in hex, except for the individual
bits. The other clock's mux stayed at 0x0002 through deinit.

| Stage | Dedicated bit | IO MUX | OUT_SEL_CFG | GPIO enable |
| --- | ---: | ---: | ---: | ---: |
| Before host init | 0 | 0002 | 100 | 0 |
| After host init | 1 | 0002 | 100 | 0 |
| Slot ready, then read or timeout | 1 | 4e02 | 100 | 0 |
| After slot deinit and again after D3 reset | 1 | 1e02 | 500 | 0 |
| Reset CLK | 1 | 1d02 | 500 | 0 |
| Configure CLK as GPIO input/output with pull-up | 1 | 21f02 | 500 | 1 |

Both [output words][sd-out] select signal 256. Bit 10 changes the
enable source. Check ESP-IDF's [reservation mask][sd-mask] separately
with `esp_gpio_is_reserved(1ULL << pin)` from
`esp_private/esp_gpio_reserve.h` for each of GPIO20–25 and GPIO35–40.
Only D3 (GPIO23 or GPIO38 respectively) was reserved at slot setup and
teardown. The diagnostic’s [D3 reset](#replace-a-card-between-reads)
cleared it. CLK was unreserved both before and after the read.
Calling [`gpio_config`][sd-config] for GPIO output
reserved it. Switching to input kept that reservation until pin reset.

**Reproduce in emulation only.** In a disposable copy of
[`probe_sdmmc`](../../firmware/diagnostic/main/main.c), print snapshots
at the stages above. Read `CNNT_PAD_CTRL.ctrl.sdio_pad_pin_ctrl_ded_sel`
from `soc/cnnt_io_mux_struct.h` (bit 0 at 0x205883f4). For GPIO24/39
read mux 0x20582060/0x2058209c, output 0x20583b54/0x20583b90 and
enable bit 24/7 at 0x20583034/0x20583040 respectively.

1. After D3 cleanup, exercise GPIO24 then GPIO39, one at a time.
   Reset the pin, set its latch low and call `gpio_config` as above.
   Write low for four ticks, then twice write high for three ticks
   (GPIO24) or five (GPIO39) and low for four. Use `gpio_set_level`
   and `vTaskDelay` with the diagnostic’s 1 kHz tick.
2. Repeat the writes after each change. Use `gpio_set_direction` for
   input only, then input/output. Clear only the dedicated bit, then
   set it again. Finally reset the pin. The selector affects all six
   pads, so these writes belong only in the isolated experiment.
3. Rebuild for each [guest slot](#can-the-same-pins-select-either-slot).
   Use the [native command](../verification.md#native-control) with `--console usb-jtag`
   and `--cosim-log trace.jsonl --cosim-log-filter GpioLevel`. Replace
   the blank card with [card A](../../tests/firmware/diagnostic.test.ts)
   (`sdImage(0).card`). For each guest independently run
   `--sd card.img,ro,slot=0`, then `--sd card.img,ro,slot=1`, then omit
   `--sd`. The [test launcher](../../tests/firmware/native.ts) fixes slot 0
   and needs `card: null` for an empty socket.
   Filter by pin (the trace uses `part: "*"`).
   Count high intervals within 0.1 ms of the requested
   width. Each pin yielded **2, 0, 2, 2, 2** pulses across the five bursts.
   The input-only interval stayed high. The writes alone produced no train.
4. Repeat with a passive [Wasm part][sd-watch] claiming
   `watches((1u64 << 24) | (1u64 << 39))`. Time rising to falling edges
   in `on_pins`. All six runs reproduced the board-only traces' counts.
   After `ready`, send Q, S and Z in order, waiting for `sync 81`,
   `sync 83` and `sync 90`. S repeated the same CRC or timeout and
   raised each count from 8 to 16 without a reservation warning.
   Skipping just the GPIO24 re-enable in the matching slot 0 run
   failed the first count check with 2 and 8. Restoring the byte-identical
   guest passed with 8 and 8.

[nvs]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/examples/storage/nvs/nvs_rw_blob/main/nvs_blob_example_main.c#L83-L133
[floats]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/examples/storage/nvs/nvs_rw_blob/main/nvs_blob_example_main.c#L149-L155
[flash]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/HOST-INTERFACES.md#L145-L149
[sd-oe]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_gpio/src/gpio.c#L217-L224
[sd-delete]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L407-L421
[sd-gate]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L847-L858
[sd-hal]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_sd/sdmmc_hal.c#L20-L24
[sd-mask]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hw_support/esp_gpio_reserve.c#L13-L28
[sd-config]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_gpio/src/gpio.c#L381-L405
[sd-out]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/gpio_reg.h#L17026-L17064
[sd-watch]: https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/esp-part/src/lib.rs#L87-L100
[sd-func]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L1177-L1183
[sd-ded]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L110-L113
[sd-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=347
[default-slot]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/legacy/include/driver/sdmmc_default_configs.h#L25-L32
[sd-bsp]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_devices.yaml#L122-L147
[sd-release]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/legacy/src/sdmmc_host.c#L155-L170
[sd-d3]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L1376-L1395
[sd-remove]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L374-L405
[sd-reset]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_gpio/src/gpio.c#L496-L515
[sd-control]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/HOST-INTERFACES.md#host-control-channel
[bm]: https://github.com/espressif/esp-board-manager/blob/a00b85b22c28831693529a6af01a1f842529ae3b/esp_board_manager/devices/dev_fs_fat/dev_fs_fat_sub_sdmmc.c#L55-L89
[sd-ll]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_sd/esp32s31/include/hal/sdmmc_ll.h#L91-L92
[sd-host]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L1315-L1348
[sd-pads]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_sd/esp32s31/include/soc/sdmmc_pins.h#L9-L23
[ctype]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/sdmmc_struct.h#L245-L265
