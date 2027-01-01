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

On Command2, D0 = 0x91 supplies X bit 8 and Y bits 10–8.
D1 and D2 supply the low bytes. Both 0x68 values give 0x168 (360).
The reset triple 91 68 86 gives 360 × 390. These are source and gate
settings. The address tables still describe 360 × 390 RAM. The model
counts vendor writes without changing the window, memory or preview.
The [factory and GUITION traces](../experiments/display.md#resolution-and-addressing)
leave the mirror origin with 360 gates unresolved. Keep that question
open for [measurement](../measurements.md#display-and-controls).

## Addressing and reset

Sitronix pp. 118–120 and 172–175 give the inclusive memory ranges.
With MADCTL.MV clear, columns run through 359 and rows through 389.
With MV set, columns run through 389 and rows through 359. Exchange
the axes before reflecting X about the 360-column width (MX) or Y
about the 390-row height (MY). Changing these bits affects subsequent
writes. Existing pixels stay at their RAM addresses.

The reset tables distinguish three cases (pp. 153, 173–176, 184, 190).
The table gives the default address window, starting at zero.
Firmware can replace it with CASET and RASET.

| Event | Last column / row | MADCTL | COLMOD |
| --- | --- | --- | --- |
| Power on | 359 / 389 | 0 | 18-bit |
| GPIO18 hardware reset | 359 / 359 | 0 | 18-bit |
| SWRESET | 359 / 389 or 389 / 359 with MV | Retained | Retained |

The part follows the hardware-reset row entry 0x0167 on p. 174 even
though power-on uses 0x0185. Both resets preserve display memory.
The model starts with zeros for reproducibility. Sitronix describes
power-on RAM as random. Reset delays are not enforced.

For writes past a full window, p. 119 describes counter wrap and p. 191
says to ignore excess RAMWRC pixels. The model stops the write and
counts overflow as unsupported. Whether excess RAMWR pixels overwrite
the start of the window remains open.

## Pixel formats

COLMOD (0x3A, p. 190) selects MCU data width with IFPF (bits 2–0).
VIPF (bits 6–4) controls the separate RGB interface. The model accepts
0x05, 0x55 and 0x65 for RGB565 and 0x06, 0x56 and 0x66 for RGB666.
Other values block pixel writes until a supported selection or hardware
reset. Use the last command on the bus, since panel initialisation can
override the driver's initial choice.

For both single (0x02) and quad (0x32) writes, RGB565 takes two bytes,
high byte first. RGB666 takes three bytes, red then green then blue,
with each component in bits 7–2 (pp. 68–72). The quad diagram on p. 72
labels blue B7 B6 B5 B2 B1 B0. The model uses the same six high bits
for all three components and ignores low padding, consistent with the
single-line drawing and the [archive](../hardware.md#reconciling-the-sources)
ES8389 example's `components/esp_lcd_st77916/esp_lcd_st77916_spi.c`
(lines 89–98, 419–424, 444–448 and 497–500).

The model expands each component to eight bits by repeating its most
significant bits on write. This preserves existing RGB565 previews and
all six RGB666 bits across format changes. The [pixel probe](../experiments/display.md#pixel-formats)
checks digital output. The panel's mapping to optical levels, response
to nonzero padding and handling of interrupted pixels remain unmeasured.

## Register reads

Sitronix p. 70 shows FASTREAD as `0B 00 command 00` on one line, eight
dummy clocks, then data on IO1. The pin table on p. 68 instead identifies
D0 as bidirectional and D1 as input only. The model follows the timing
diagram. It accepts a single-line, one-byte receive with eight explicit
dummy clocks and CS release. Send the header as command and address
phases or send it separately with CS held. The dummy parameter in the
parallel register tables adds no further byte here.

| Command | Returned state | Sitronix pages |
| --- | --- | --- |
| RDDMADCTL (0B) | Supported MADCTL bits, including BGR | 157–158, 184 |
| RDDCOLMOD (0C) | Both fields of the supported COLMOD value | 159, 190 |
| RDDIM (0D) | INVON in bit 5, scrolling and undefined bits zero | 147, 160 |

The 0C table shows 66h in the parameter row and 06h in the reset
defaults. The model uses 06h after power-on or pin reset. Both specify
18-bit MCU data. SWRESET retains MADCTL and COLMOD and clears inversion.

Only page zero answers. A nonzero F0 isolates vendor writes and reads
until F0 returns to zero or the reset pin is asserted. This simplifies
the F0–F3 enables and protection keys on pp. 141–145. Their table
doesn't establish which standard commands remain accessible with
incomplete keys. See the [page and read probe](../experiments/display.md#register-readback).
Other registers, three-wire reads, extra bytes and other clock counts
leave the reply undriven. This limits the model to the tested framing.

## From transfer to preview

1. **Decode the write.** The model accepts a four-byte header on one data
   line or separate 8-bit command and 24-bit address phases. It accepts
   single-line or quad data according to the opcode. For full-duplex
   writes it reads MOSI and leaves MISO undriven. It accepts three-wire
   writes without a reply because [one-line data still goes out on D][sio].
2. **Update display memory.** CASET and RASET set inclusive windows in
   360 × 390 memory. RAMWR starts a write and RAMWRC resumes at the next
   pixel. MADCTL supports MX, MY, MV and BGR. The model carries partial
   pixels across chunks while CS stays asserted. Releasing CS discards
   any incomplete pixel and leaves completed pixels intact.
3. **Determine visibility.** The preview goes blank when the panel sleeps,
   the display turns off, reset goes low on GPIO18 or the backlight turns
   off on GPIO7. Display memory survives all four events. The backlight is
   either on or off. A nonzero PWM duty cycle turns it on, as does a
   digital high when PWM is inactive.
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
| `unsupported` | Unsupported operations, including unsupported reads, invalid widths, window overflow and a partial pixel when chip select is released. |
| `vendor` | Writes to nonzero command banks selected by `0xF0`. The model records them without simulating analogue effects. |
| `pad_mismatches` | Nonempty transfers whose [reported transmit pins][lines] differ from the board definition. A valid write still takes effect. |

[sio]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1987-L1989
[guition]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/setup_device.c#L13-L25
[driver]: https://github.com/espressif/esp-iot-solution/blob/c11ca5c4fa016dea344ae7c9d65df53037ca27cf/components/display/lcd/esp_lcd_st77916/esp_lcd_st77916_spi.c#L140-L158
[stock]: https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/examples/parts/co5300/src/lib.rs#L169-L195
[lines]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1978-L1986
