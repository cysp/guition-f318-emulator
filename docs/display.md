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
   writes it reads MOSI and leaves MISO undriven.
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

[esp-emu routes SPI by chip select][claim]. A correct image alone cannot
verify the data pins. On Apple Silicon, factory V1.0 quad transfers reported
`[14, 15, 16, 17]`. The [ESP-IDF diagnostic](../firmware/diagnostic/main/main.c)
configured those same pins, but the trace reported `[11, 15, 16, 17]` for
quad transfers and `[11, 15]` for single-line transfers. Both guests rendered
correctly.

Keep D0 on GPIO14 until the discrepancy is understood. A test that swaps
D2 and D3 in the reported pin list increments `pad_mismatches` while
preserving the red test pixel.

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

[guition]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/setup_device.c#L13-L25
[driver]: https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L140-L158
[stock]: https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L169-L195
[claim]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L557-L578
[lines]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1978-L1986
[draw]: https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L474-L500
[idf]: https://github.com/espressif/esp-idf/blob/v6.0/components/esp_lcd/spi/esp_lcd_panel_io_spi.c#L338-L401
