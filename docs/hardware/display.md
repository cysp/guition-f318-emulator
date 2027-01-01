# ST77916 display profile

[GUITION’s board setup][guition] selects QSPI and supplies the panel
commands. The [ST77916 driver][driver] and the [stock CO5300 model][stock]
use compatible write headers. That let the [first experiment](../evidence/README.md)
produce a readable image. The [F318 model](../../parts/st77916/src/lib.rs)
adds the panel geometry, command handling and timing described below.

## Controller and module

[Sitronix ST77916 V1.0](https://dl.espressif.com/AE/esp-iot-solution/ST77916_SPEC_V1.0.pdf)
describes 360 × 390 × 18-bit memory (pp. 117–120). GUITION supplies
`4-Chip manual/ST77916_T 1.8'' 360x360 initial code_V1.0_20241015.INI`
in the [archive](../hardware.md#reconciling-the-sources). Lines 25–29
select Command2. D0–D2 at lines 103–110 encode 360 × 360. Later writes
to the same addresses follow a GIP selection (pp. 141–145, 253–255).
That distinguishes programmed resolution from capacity. The panel's
mounted orientation and visible origin remain unknown.

The model counts nonzero-page writes without applying resolution.
It accepts only RGB565. Page 190 specifies an 18-bit power-on and
hardware-reset default and retains COLMOD on software reset. The model
currently requires a fresh format selection after either reset.
Compare [SPI routing and pixel probes](../experiments/display.md)
with the [guest transcript](../verification.md#esp-idf-observations)
before inferring a display fault from an image.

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
[separate native session](../verification.md#native-control).

| Counter | What it counts |
| --- | --- |
| `unsupported` | Unsupported operations, including read opcodes, invalid widths, window overflow and a partial pixel when chip select is released. |
| `vendor` | Writes to nonzero command banks selected by `0xF0`. The model records them without simulating analogue effects. |
| `pad_mismatches` | Nonempty transfers whose [reported transmit pins][lines] differ from the board definition. A valid write still takes effect. |

[sio]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1987-L1989
[guition]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/setup_device.c#L13-L25
[driver]: https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L140-L158
[stock]: https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L169-L195
[lines]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1978-L1986
