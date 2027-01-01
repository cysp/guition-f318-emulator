# Display routing and pixel controls

## Resolution and addressing

These observations use esp-emu 1.7.0 on Apple Silicon. For the
[controller rules](../hardware/display.md#addressing-and-reset), distinguish
the host write window, the RAM addresses, the square preview and the
physical glass.

### Unmodified guests

Log `BusRequest,GpioLevel` for the [factory clock and first B turn](factory.md#factory-psram)
and [GUITION screen colours](guition.md#display-and-touch). Group display
SPI requests until CS releases. Decode the four header bytes before
interpreting the payload. Both images selected RGB565 and wrote MADCTL
zero. Both sent F0/F1 = 01/01 before D0–D2 = 91 68 68, then F0/F3 =
10/10 before D0–D2 = 10 47 56. Reading the last three values without
their page would mistake gate driver settings for resolution.

| Run | RAMWR windows | Independent image check |
| --- | --- | --- |
| V1.0 | 19 full windows of 259,200 bytes | Clock and timer regions matched the preserved references |
| GUITION | Seven full and five partial windows | All 129,600 pixels in each of red, green, blue, white and black matched |

Neither run used RAMWRC or addressed beyond 359. The ESP-IDF and Rust
diagnostics draw the initial pair without programming resolution.
These results cannot determine whether MY on the fitted panel maps
row zero to 359 or 389.

### Asymmetric window probe

Use a temporary [ESP-IDF diagnostic](../../firmware/diagnostic/main/main.c)
with a serial G handler. Use the same quad path for 0x3C as for 0x2C.
Rebuild and run a [native script](../verification.md#native-control)
with USB Serial/JTAG. After `ready`, send one G per step below, wait for
`sync 71` and capture the complete square after each. Keep prior pixels.

1. On the first G replay the Command2 and GIP groups, closing the first with
   F1/F0 = 10/00 and the second with F3/F0 = 01/00. For eight successive
   G commands set MADCTL to 00, 20, 40, 60, 80, A0, C0 and E0 hex.
   Set columns 101–103 and rows 141–142 each time. Send red and green
   with RAMWR, then blue, white, yellow and cyan with RAMWRC (pp. 191–192). For the
   first red pixel, Fig. 28 (p. 120) predicts (101,141), (141,101),
   (258,141), (218,101), (101,248), (141,288), (258,248) and (218,288)
   in full RAM. The second row begins with white.
2. On the ninth G, clear MADCTL. At X=9 write red, blue and green to
   rows 359, 360 and 389. Only red appeared. Set MY and at X=10 write
   red, green, blue and white to rows 0, 29, 30 and 389. Blue appeared
   at 359 and white at 0. The [part tests](../../parts/st77916/src/tests.rs)
   also check hidden RAM, dirty rows and the window after pin reset.
3. End that step with MADCTL = 0x60. On G ten use SWRESET. On G eleven
   pulse GPIO18 low for 20 ms instead. After each reset wait 130 ms,
   send SLPOUT, wait 130 ms, then send INVON and DISPON. Only after
   SWRESET, write white at (303,151) before selecting RGB565. Select
   RGB565 and write red at (313,151) after SWRESET or (314,151) after
   pin reset. Send Q and require `@F1 12 sync 81 0 0`.

Repeat with only Command2 D2 changed from 68 to 86 hex (390 gates).
Of 107 display transfers, only that byte changed. All eleven images
matched the 360-gate run. This confirms the model ignores gate count.
It gives no evidence of where the glass starts. Restore the stock
guest and rebuild after both runs.

With D2 fixed at 68 hex, all 107 SPI transfers matched across
runs. Before the fix SWRESET lost white and left red at (313,151). With the fix white appeared at (208,303)
and red at (208,313). Pin reset preserved both and placed the new red at
(314,151). Clearing only MADCTL misplaced both markers. Clearing only
COLMOD lost white. Restoring the part matched all eleven full images.
In separate unit mutations, using the power-on window for pin reset
overwrote hidden row 360, mirroring around 360 rows failed the boundary
check and restarting RAMWRC overwrote the first pixel.

## Pixel formats

Rebuild the [diagnostic](../verification.md) with a temporary UART
command on P. Acquire the panel bus and use polling transactions with
the existing 8-bit command and 24-bit address phases. Compare these
four-pixel vectors under INVON and MADCTL zero. Each group in the
last column gives the expected preview RGB bytes in hex.

| COLMOD | Bytes sent | Expected colours |
| --- | --- | --- |
| 55 | `8411 1967 F800 001F` | `84828C 182C39 FF0000 0000FF` |
| 66 | `0480FC FF0307 54A840 7C8084` | `0482FF FF0004 55AA41 7D8286` |

1. For each vector try opcode 02 then 32 (QIO data). Start at row 100,
   set columns 120–125 and advance one row per window. For every split
   inside pixel two, send RAMWR through the split with
   `SPI_TRANS_CS_KEEP_ACTIVE`. Finish through pixel three without a
   header (variable command and address lengths both zero). Release CS
   and send pixel four with RAMWRC. Expect all four colours in order.
2. After each held case, repeat the prefix on the next row with CS
   released at the split. Send pixels three and four via RAMWRC.
   Expect colours one, three and four starting at column 120. This
   tests the [model choice](../hardware/display.md#pixel-formats).
   Sitronix pp. 58–60, 69 and 191 leave recovery after a partial
   QSPI pixel uncertain.
3. With 66 still selected, issue SWRESET. Wait 130 ms, issue SLPOUT,
   wait 130 ms, then send INVON and DISPON. Write the second vector
   directly and the first after selecting 55. Repeat with a 20 ms low
   GPIO18 pulse in place of SWRESET and quad data in place of single.
   Before each of these four RAMWRs, reissue CASET for columns 120–125
   and RASET for a single row. Use rows 112 and 113 after SWRESET,
   then 114 and 115 after GPIO18 reset. Release the bus. Capture the
   square after the P reply and send Q.

On Apple Silicon with esp-emu 1.7.0 the [SPI messages][spi] preserved
all 88 requests including startup, phase bytes, line counts and CS
flags. Data arrives as bytes with no separate valid bit count. GPIO18
went low then high twice. The next reply was `@F1 2 sync 81 0 0`.
Before RGB666 support all 36 RGB666 pixels were missing and every
other pixel matched. After decoding on write all 129,600 pixels matched,
including the original diagnostic pair. The unmodified GUITION colour
control above also passed.

With unchanged expectations, dropping bit 2 in each RGB666 component
changed 36 pixels, passing padding through changed six and clearing
partial bytes at every chunk changed 18. Each fault also failed the
[part tests](../../parts/st77916/src/tests.rs). Restoring the decoder
passed both checks.

[spi]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1918-L1992

## Register readback

After `npm run guests` and `npm run build`, run
`node --test --test-name-pattern FASTREAD tests/firmware/diagnostic.test.ts`.
The [guest](../../firmware/diagnostic/main/main.c) receives R after
startup, writes MADCTL A8 and COLMOD 65 under INVON and reads 0B, 0C
and 0D. It restores 00 and 55 and repeats all three reads. Check the
entire original square and send Q. Expect these USB records after ready.

```text
@F1 1 panel 168 101 32
@F1 2 panel 0 85 32
@F1 3 sync 82 0 0
@F1 4 sync 81 0 0
```

On Apple Silicon with esp-emu 1.7.0 the original part returned empty
[BusReply][reply] messages with ack false. The guest saw 255 on
every read. With the [read profile](../hardware/display.md#register-reads)
both sets of replies matched the guest records. Masking COLMOD to IFPF
alone gave 5 instead of 101. Omitting the COLMOD restoration left
101 instead of 85 in the second report. Both checks passed after restoration.

For the extended probe acquire the SPI bus around the sequence and log
`BusRequest,BusReply`. Pair by correlation ID. Use 8-bit command 0B
and 24-bit address `00 reg 00`. Set [variable dummy clocks][dummy]
and receive eight bits. The [SPI trace][spi] reported one line, pins
14 and 15, and each requested clock count.

- Split 0C at the end of the address with `SPI_TRANS_CS_KEEP_ACTIVE`.
  Set variable command and address lengths to zero in the receive
  transaction. The guest still read 65 hex.
- Repeat 0B with zero, seven and nine dummy clocks. All returned FF.
- Write F0/F1 = 01/01 then MADCTL 00. Read 0B before and after F1/F0 =
  10/00. The guest read FF then A8. Read 0C again to confirm 65 before
  restoring the original settings.

The [part tests](../../parts/st77916/src/tests.rs) also use a held
header in TX bytes. Accepting seven clocks or answering on a vendor
page failed the respective tests. Both passed after restoration.
These are emulated observations. The [physical return path](../measurements.md#display-and-controls)
and page behaviour need measurement.

### Command coverage

In the [unmodified runs](#unmodified-guests), neither guest requested
SPI receive bytes. Both used this sequence of page writes (hex):
`F0:28 F0:00 F0:01 F1:01 F1:10 F0:00 F0:02 F0:10 F3:10 F3:01 F0:00`.
The initial 28 has no exact entry in the p. 142 enable table. Neither
run isolates the effect of omitting a key. With F0 zero, both used
11, 21, 29, 2A, 2B, 2C, 36 and 3A. Only V1.0 also used 35. Partial
write windows alone provide no evidence for partial display mode.

[reply]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1853-L1869
[dummy]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_spi/src/gpspi/spi_master.c#L781-L785

## SPI routing

Keep D0 on GPIO14. The [vendor archive](../hardware.md#reconciling-the-sources)
shows two separate paths from U1 on sheet `S31` to FPC2 on sheet `PWR`
(`6-Schematic diagram/JC3636F318_PWR.pdf`).

| U1 pin | GPIO | Board connection | FPC2 pin |
| --- | --- | --- | --- |
| 21 | 14 | RN4 (22 Ω) to `LCD_QSPI_D0` | 10 |
| 17 | 11 | `TP_SCL`, shared with `HAPTIC_SCL` (U13 pin 2 on `CONN`) | 4 |

The [BSP][pins] and `ESP-IDF_6.1.0/demo/main/device/pinconfig.h` agree.
The archived ESP32-S31 datasheet (p. 105) lists SPI2 D as a native
function of GPIO11. That explains why the pad can appear in the trace
even though the schematic takes it to the touch clock. [esp-emu routes
SPI by chip select][claim]. A single reported D0 cannot describe every
pad selected for the signal.

Run `npm run build`, `npm run guests` and `npm run diagnostic`. The
[guest](../../firmware/diagnostic/main/main.c) prints each GPIO as
`pin:mux/output` before the initial writes and after touch bus setup.
On Apple Silicon with esp-emu 1.7.0, GPIO14 read `1/55` both times
([matrix output SPI2 D][signals]). The SPI2 D input also read back as
matrix GPIO14 in a separate register check. The display registered CS on GPIO13,
SCK on GPIO12 and D0–D3 on GPIO14–17 throughout.

| Diagnostic writes | GPIO11 | Single-line report | Quad report |
| --- | --- | --- | --- |
| Initial pixels, before I²C setup | `0/256` | 11, 15 | 11, 15, 16, 17 |
| Redraws after touch ID read | `1/68` | 14, 15 | 14, 15, 16, 17 |

[Function 0 on GPIO11 selects SPI2 D directly][mux]. Switching just that
pad to function 1 before the first write (`PIN_FUNC_SELECT(IO_MUX_GPIO11_REG,
FUNC_GPIO11_GPIO11)` from `soc/io_mux_reg.h`) yielded `1/256` and D0 = 14
even without I²C. Touch setup then selected I²C0 SCL (68). Factory V1.0
reported D0 = 14 at both widths through boot. The diagnostic checks the
unambiguous reports after setup and logs the earlier choice.

For a negative control, change only display D0 in `dist/board/board.json`
to 26 and rerun the same test before and after rebuilding the board.

```sh
node --test --test-name-pattern ESP-IDF tests/firmware/diagnostic.test.ts
npm run build
node --test --test-name-pattern ESP-IDF tests/firmware/diagnostic.test.ts
```

The registered MOSI check fails on 26 despite six correct frames and
passes again on 14. Moving only guest D0 to 26 instead failed the GPIO14
readback check while preserving the frames.
Moving only the declared CS to 26 lost both initial and dial pixels and
the guest reported no TE pair.

Treat mismatches as diagnostic. Rejecting them would discard valid writes
before touch setup. These observations establish neither physical pad
levels nor how the emulator chooses among simultaneous routes.

### D3 and touch setup

In a temporary ESP-IDF diagnostic, extend `report_spi_pins` to GPIO9–18. Leave
the GPIO18 pulse at startup. Move GPIO9 output configuration and its
20 ms low pulse together, waiting 120 ms after release. Try this just
before I²C setup and again after adding the touch device but before
reading its ID. At row 180, use `dot` to write A53C at column 173 before
GPIO9 setup and 5AC3 at 174 after release. Capture after `ready`.

| Quad writes | GPIO9 mux/output | Reported D0–D3 |
| --- | --- | --- |
| Before either setup | 0/256 | 11, 15, 16, 9 |
| GPIO9 only | 1/256 | 11, 15, 16, 17 |
| I²C only | 0/256 | 14, 15, 16, 9 |
| Both | 1/256 | 14, 15, 16, 17 |

GPIO17 stayed at 1/56 ([SPI2 HOLD output][signals]). After I²C setup,
switching just the [GPIO9 mux][hold] (include `soc/io_mux_reg.h`) with
`PIN_FUNC_SELECT(IO_MUX_GPIO9_REG, FUNC_GPIO9_GPIO9)` moved the D3
report to 17 before any GPIO9 pulse. An extra 1234 pixel at (175,180)
gave 1045A5. Both setup orders matched the full expected image,
including A5A6E7 and 5A5918 at the new positions. The guest
read ChipID 181 and answered Q. In a repeat of the [GUITION touch
run](guition.md#display-and-touch), all 1,031 quad writes reported D3
on GPIO9. Both touch points were white again. Transfer counts describe
individual captures.

## Separate resets

After `npm run guests` and `npm run build`, run
`node --test --test-name-pattern "resets isolate" tests/firmware/diagnostic.test.ts`.
Send I on UART0 after the [Rust panel guest](input.md#rust-display-and-touch)
prints `D13 ID 181`. It selects haptic library 6, drives one reset low,
waits 20 ms, reads touch ChipID, attempts a quad write to columns
179–180 of row 180 and reads the library. Capture on each `D13 RESET` report
(pin, decimal ChipID or −1 for NACK, library). It waits 50 ms before
releasing each pin and 120 ms before continuing.

| Pin held low | Touch 0x15, register A7 | Quad data | Display | DRV2605L 0x5A, register 03 |
| --- | --- | --- | --- | --- |
| GPIO9 | NACK | F8 00 00 1F | Blue marker beside red guard | ACK, 6 |
| GPIO18 | ACK, B5 | FF FF FF FF | Black | ACK, 6 |

On Apple Silicon with esp-emu 1.7.0 the trace placed each group of
transactions inside its own low interval. Four white bytes would change
the first pixel in either RGB565 or the RGB666 reset format. After
wake (`D13 RX 49`), the red and blue pixels remained without redrawing.
The test covers the blue marker at (180,180) with a white touch point,
releases it and checks the Q reply (`D13 RX 51`). It compares the entire
square at all five captures.

Swapping the RST assignments in the assembled board still passed the
original Rust polling test. The new check failed with the touch responses
reversed. Accepting window and pixel writes during LCD reset or clearing
RAM on reset each failed the retained image check. Redrawing the initial
green marker on release failed the final image check. All passed after
restoration.

An independent ESP-IDF probe used controller CS, selected RGB565 and
sent just the second pixel during each reset. The same I²C replies
and visible colours arrived. After releasing GPIO18,
[FASTREAD](#register-readback) returned 00 06 00 before wake. Allowing
all writes during reset changed COLMOD to 55. These are [peripheral
resets](../hardware.md#reset-domains), separate from EN and power loss.

## Rust chip select and data direction

The [Rust guest](input.md#rust-display-and-touch) drives GPIO13
as an [active-low GPIO][gpio-cs] around each blocking transfer. With
esp-hal 1.3.0 and esp-emu 1.7.0 this separated two causes of a blank screen.

On sheet `PWR`, SCK and CS run from GPIO12 and GPIO13 through RN4 to
FPC2 pins 8 and 9. D0–D3 follow on pins 10–13. The [BSP display
configuration][panel-config] selects CS on GPIO13 and RGB565 big-endian
pixels. [Sitronix, pp. 68–72][sitronix] assigns D0 to both input and
output. A one-line write and a quad write can draw the same colours,
so the diagnostic checks the opcode and data width as well as the image.

**No requests reached the display with controller CS.** To reproduce,
in a disposable copy of `panel.rs` remove the `cs` field, its initialisation
and both level changes. Add `.with_cs(p.GPIO13)` after `.with_sck(p.GPIO12)`.
Rebuild with `bash tools/esp-hal.sh`. The automated test stops at the
changed pin assertion. Run this capture from the repository root before
and after restoring the source and rebuilding to inspect all three results.

```sh
node --input-type=module <<'JS'
import { test } from "node:test";
import { run, wait, snap } from "./tests/firmware/native.ts";
test("capture initial writes", t => {
  const steps = [wait("D13 PANEL", "2s"), snap("pair")];
  const { stdout, trace, pixels } = run(t, ".local/panel.bin", steps, { console: "uart0" });
  console.log(stdout.match(/^SPI pins .+$/m)?.[0]);
  console.log(trace.filter(e => e.part === "display" && e.msg.BusRequest?.op.Spi).length);
  const offset = (180 * 360 + 179) * 4;
  console.log(pixels("pair").subarray(offset, offset + 8));
});
JS
```

With controller CS, GPIO13 read `1/62` (SPI2 CS0), with zero requests
and two black pixels. Restoring GPIO CS gave `1/256`, seven requests
and the RGBA bytes `ff 00 00 ff 00 ff 00 ff`.

[esp-hal clears MISC][hal-misc] for half-duplex transfers. This enables
all six [controller selects][dis]. [ESP-IDF][select] disables all but
one, which is how [esp-emu identifies the slot][slot]. Changing only
that register write in a local copy of esp-hal gave these results on
the same board with controller CS. Touch and UART worked in all four runs.

| MISC | Enabled | Display requests | Matching frames |
| --- | --- | ---: | ---: |
| `0x3e` | CS0 | 19 | 4/4 |
| `0x3c` | CS0–1 | 0 | 0/4 |
| `0` | CS0–5 | 0 | 0/4 |
| `0x3e` | CS0 | 19 | 4/4 |

**With GPIO CS, all 19 requests arrived but the panel rejected setup.**
[esp-hal sets SIO][hal-sio] for `DataMode::Single`, [sharing the data
pin for both directions][s31-sio]. The model rejected
every transfer marked `three_wire`, even writes with no receive phase.
Switching just the parameter mode to `SingleTwoDataLines` restored the
four frames. Accepting write-only transfers in the model produced the
same result with `Single`. The guest uses the released HAL unchanged.

## Independent checks

The [two-pixel test](../../parts/st77916/src/tests.rs) models a [driver call][draw]
from (179, 180) to the exclusive end (181, 181). Each row below represents
one chip-select interval. The RAMWR header travels on one line and the
pixel data on four.

| Operation | Header | Payload |
| --- | --- | --- |
| CASET | `02 00 2A 00` | `00 B3 00 B4` |
| RASET | `02 00 2B 00` | `00 B4 00 B4` |
| RAMWR | `32 00 2C 00` | `F8 00 07 E0` |

With sleep disabled, the display on and INVON selected, the stock CO5300
model produced cyan and magenta. The F318 test expects red at (179, 180)
and green at (180, 180). This checks coordinates and colour independently
of the factory screenshots.

[ESP-IDF][idf] holds chip select across chunks. GUITION requests a maximum
transfer of 7,200 bytes. In the emulated factory trace, a full frame of
259,200 bytes arrived in seven transfers of 32,767 bytes and one of
29,831 bytes. The full-window test uses that split to check that the
first byte of a pixel survives an odd-length chunk. These sizes describe
emulator traffic. Physical bus timing remains unmeasured.

[panel-config]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_devices.yaml#L37-L72
[sitronix]: https://dl.espressif.com/AE/esp-iot-solution/ST77916_SPEC_V1.0.pdf
[s31-sio]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/spi_reg.h#L345-L352
[gpio-cs]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L578-L588
[slot]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1913-L1918
[hal-misc]: https://github.com/esp-rs/esp-hal/blob/7d67ff719af9d2b1cc31131898a4b76b110c7107/esp-hal/src/spi/master/low_level/v3.rs#L70-L72
[hal-sio]: https://github.com/esp-rs/esp-hal/blob/7d67ff719af9d2b1cc31131898a4b76b110c7107/esp-hal/src/spi/master/low_level/mod.rs#L874-L881
[dis]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/spi_reg.h#L505-L556
[select]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_gpspi/esp32s31/include/hal/spi_ll.h#L742-L753
[pins]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L48-L74
[hold]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/io_mux_reg.h#L191-L193
[mux]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/io_mux_reg.h#L206-L207
[signals]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/include/soc/gpio_sig_map.h#L119-L149
[claim]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L557-L578
[draw]: https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L474-L500
[idf]: https://github.com/espressif/esp-idf/blob/v6.0/components/esp_lcd/spi/esp_lcd_panel_io_spi.c#L338-L401
