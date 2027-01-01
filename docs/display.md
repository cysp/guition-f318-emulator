# ST77916 display profile

[GUITION’s board setup][guition] selects QSPI and supplies the panel
commands. The [ST77916 driver][driver] and the [stock CO5300 model][stock]
use compatible write headers. That let the [first experiment](evidence/README.md)
produce a readable image. The [F318 model](../parts/st77916/src/lib.rs)
adds the panel geometry, command handling and timing described below.

## From transfer to preview

1. **Decode the write.** The model accepts a four-byte header on one data
   line or separate 8-bit command and 24-bit address phases. It accepts
   single-line or quad data according to the opcode. For full-duplex
   writes it reads MOSI and leaves MISO undriven. It accepts three-wire
   writes without a reply because [one-line data still goes out on D][sio].
2. **Update display memory.** CASET and RASET set inclusive windows in
   360 × 390 RGB565 memory. RAMWR starts a write and RAMWRC continues it.
   MADCTL supports MX, MY, MV and BGR. If a transfer ends halfway through
   a pixel, the model keeps the first byte while chip select remains
   asserted. An aborted write leaves completed pixels intact.
3. **Determine visibility.** The preview goes blank when the panel sleeps,
   the display turns off, reset goes low on GPIO18 or the backlight turns
   off on GPIO7. Display memory survives all four events. Reset restores
   command defaults. The backlight is either on or off. A nonzero PWM duty
   cycle turns it on, as does a digital high when PWM is inactive.
4. **Render rows 0–359.** INVON shows source colours and INVOFF complements
   them. The row offset and colour polarity are provisional. The viewer
   clips the square image to a circle.
5. **Signal frame timing.** When awake with vertical tearing effect (TE)
   signalling enabled, the model requests 1 ms high pulses on GPIO19 at
   a nominal 60 Hz. Polling can introduce jitter. Disabling TE lets an
   active pulse finish.

The first render and changes in visibility return the entire square.
Subsequent reads return the span from the first changed row to the last,
then clear the pending rows. Each packet starts with four little-endian
16-bit fields (first row, row count, width and height), followed by RGBA
bytes. A full packet occupies 518,408 bytes. With no pending rows, the
response is empty.

## Interpreting part state

Inspect the **Board** tab or send `part display state` in a
[separate native session](verification.md#native-control).

| Counter | What it counts |
| --- | --- |
| `unsupported` | Unsupported operations, including read opcodes, invalid widths, window overflow and a partial pixel when chip select is released. |
| `vendor` | Writes to nonzero command banks selected by `0xF0`. The model records them without simulating analogue effects. |
| `pad_mismatches` | Nonempty transfers whose [reported transmit pins][lines] differ from the board definition. A valid write still takes effect. |

### SPI routing

Keep D0 on GPIO14. The [vendor archive](hardware.md#reconciling-the-sources)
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
[guest](../firmware/diagnostic/main/main.c) prints each GPIO as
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

### Rust chip select and data direction

The [Rust guest](verification.md#rust-display-and-touch) drives GPIO13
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

[panel-config]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_devices.yaml#L37-L72
[sitronix]: https://dl.espressif.com/AE/esp-iot-solution/ST77916_SPEC_V1.0.pdf
[s31-sio]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/spi_reg.h#L345-L352
[gpio-cs]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L578-L588
[slot]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1913-L1918
[sio]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1987-L1989
[hal-misc]: https://github.com/esp-rs/esp-hal/blob/7d67ff719af9d2b1cc31131898a4b76b110c7107/esp-hal/src/spi/master/low_level/v3.rs#L70-L72
[hal-sio]: https://github.com/esp-rs/esp-hal/blob/7d67ff719af9d2b1cc31131898a4b76b110c7107/esp-hal/src/spi/master/low_level/mod.rs#L874-L881
[dis]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/spi_reg.h#L505-L556
[select]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_gpspi/esp32s31/include/hal/spi_ll.h#L742-L753

## Independent checks

The [two-pixel test](../parts/st77916/src/tests.rs) models a [driver call][draw]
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

[pins]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L48-L74
[mux]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/io_mux_reg.h#L206-L207
[signals]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/include/soc/gpio_sig_map.h#L119-L149
[guition]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/setup_device.c#L13-L25
[driver]: https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L140-L158
[stock]: https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L169-L195
[claim]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L557-L578
[lines]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1978-L1986
[draw]: https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L474-L500
[idf]: https://github.com/espressif/esp-idf/blob/v6.0/components/esp_lcd/spi/esp_lcd_panel_io_spi.c#L338-L401
