# F318 hardware and emulation limits

[board.json](../board.json) defines the virtual wiring for all firmware.
The drawings predict connections. [Diagnostic guests](verification.md#esp-idf-observations)
check which signals and data cross the emulated interfaces. The fitted
components, electrical behaviour and physical timing still need
[measurements on the board](roadmap.md#when-the-board-arrives).

## Reconciling the sources

The [GUITION archive][zip] contains the red model’s booklet (pp. 3–8),
drawings under `6-Schematic diagram` and ESP-IDF examples. All four parts of
the download matched the [manifest][manifest]. The assembled ZIP was
157,822,497 bytes with SHA-256 digest
`2e29ad94dea315d70b7489c2d05243254174242f8653eb3ebed7395eeb700209`.

The drawings have different dates and sheet counts. For example, `P_CONN`
is sheet 2 of 3 (2025-10-29) and `P_ES8389` is 5 of 5 (2026-07-08).
The placement drawing `P-TOP` says JC3636F318_P V0.1. These files cannot
establish which links were fitted to a particular production board.
On `S31`, U3 (W25Q128JVPIQ) is separate SPI flash. Its capacity cannot
settle the disagreement about PSRAM in U1.

GUITION’s [peripherals][early] and [devices][early-dev] at `d23715b`
match the [pin map][pins] and [device configuration][devices] in the board
support package (BSP) at `df479fe`. GUITION marks this configuration
as unverified on hardware.
The [unchanged GUITION board test](guition.md) exercises the generated
settings in the emulator.

| Component | Published sources | Emulator behaviour and open questions |
| --- | --- | --- |
| Memory | The [red model listing][rd] specifies 16 MB flash and NRV16. The booklet says 8 MB PSRAM. Sheet `S31` names NRV32. [Espressif][soc] lists 16 MB PSRAM for NRV16 and 32 MB for NRV32. | The default is 16 MiB. The same [integration checks](verification.md#factory-psram) passed with 8, 16 and 32 MiB of emulated PSRAM. Confirm capacity on the delivered board. |
| Display | [GUITION][gy] specifies a 45.68 mm active diameter. [BSP release 0.3.0][changes] pairs a QSPI display with CST816S touch. | The factory firmware uses a 360 × 360 window and the tearing effect (TE) signal on GPIO19. See the [display profile](display.md). |
| I²C | The BSP assigns touch to bus 0 and audio to bus 1. The ZIP demo swaps controller numbers on the same pins. Board Manager converts the touch address [0x2A to 0x15](guition.md#display-and-touch). | Factory scans found 7-bit addresses 0x15 and 0x5A on bus 0 and 0x10 on bus 1. The virtual parts bind to SDA and SCL pins so the guest can choose its controllers. |
| SDMMC | The [BSP][devices] selects slot 1 but lists CLK on GPIO24, CMD on GPIO25 and D0–D3 on GPIO20–23. These match the ZIP demo’s `pinconfig.h` and [ESP-IDF slot 0][sd-pins]. | Factory V1.0 mounted the card in slot 0 and timed out on slot 1. The [diagnostic](verification.md#sdmmc) checks slot 0 with the controller in four-bit mode. |
| LEDs | Sheets `S31`, `P_CONN` and `P_RGB` tie GPIO61 to BOOT and twelve WS2812E-1313 LEDs (LED13 then LED2–LED12). The [BSP][devices] specifies GRB order and 10 MHz RMT without DMA. | The [ring diagnostic](verification.md#ws2812-ring) latches all twelve colours. Factory V1.0 requests RMT DMA, which esp-emu 1.7.0 does not implement. |

### USB-C orientation

GUITION's booklet (p. 3) and Getting Started (p. 2) specify plug
notch down for programming and up for file transfer. On `P_PWR`,
USB3 has separate data pairs. Trace A6/A7 through `ESP_USB_P/N` to
`S31` U1 pins 44/45 (high-speed OTG), and B6/B7 through `USB_DP/DN`
to GPIO34/33 (default USB Serial/JTAG). See the [S31 datasheet][usb]
pp. 27–32. The emulator's console selection cannot establish which
pair a particular plug orientation connects.

[usb]: https://documentation.espressif.com/esp32-s31_datasheet_en.pdf#page=31

### Ring placement

Align the outlines of `P-TOP` and `P-BOT` with USB3 at six o'clock and
the speaker on the right. Keep the mirrored labels as printed on `P-BOT`.
Following the chain on `P_RGB` predicts LED13 at six, LED2 at five,
LED4 at three, LED7 at twelve and LED10 at nine. This gives a reference
for a one-LED chase. Looking from the opposite face reverses the order.

## Dial

Sheet `CONN` identifies the [Alps SSCM110100][alps]. Each direction closes
one independent contact. A quadrature sequence would produce different
counts in GUITION’s decoders.

Trace SW2 through `EC1_A/B` and the R52/R53 pull-ups on `CONN` to
GPIO3/2 on `PWR`. The second switch symbol (SW1 on `CONN`) uses different
nets, `EC2_A/B`, on FPC1 pins 22/20. The drawings give no basis for
treating these as a centre press. SW1 on `P_CONN` is the BOOT button.

The [virtual dial](../parts/sscm110100/src/lib.rs) pulls A (GPIO3) or B
(GPIO2) low for 75 ms. Successive pulses start at least 120 ms apart.
These intervals are simulation defaults. If a pulse would start six or
more periods in the future, the part drops it and increments `dropped`.
The `sent` counter includes pulse requests made before a chip reset.
It cannot tell you how many turns the guest registered.

### Comparing the decoders

The replay used Clang to compile the C decoders and supplied synthetic
GPIO samples in place of hardware reads. The F118 and F318 archives contain
identical `demo/components/knob/iot_knob.c` files with SHA-256 digest
`ea55891282c10f4da491e19fd6504a8e2ed4e1660b8edc979ada61fb7f069d00`.
The GUITION demos and [Espressif knob 1.1.0][kn] used one debounce tick.

Both inputs started high, with direction reversal disabled. Each digit
encodes one sample as `2A + B`. The last three columns show the change in count.

| Stimulus | Samples | GUITION demos | [BSP test][kt] | Espressif knob |
| --- | --- | ---: | ---: | ---: |
| A pulse | 331111333 | −1 | −1 | 0 |
| B pulse | 332222333 | +1 | +1 | 0 |
| One low sample on A | 3331333 | −1 | 0 | 0 |
| A still held | 3333111111 | 0 | 0 | 0 |
| Quadrature control | 331111000022223333 | 0 | 0 | +2 |

The [BSP test][kinit] samples every 3 ms and requires two low samples
before release. The ZIP demos sample every 2 ms. A short pulse can therefore
register in one decoder and disappear in another. The replay cannot establish
contact bounce or minimum physical pulse width.

## Touch

Sheet `PWR` connects FPC2 pins 1–4 to INT, reset, SDA and SCL on GPIO8–11.
The [CST816 part](../parts/cst816/src/lib.rs) uses active-low reset.
It returns `0xB5` at `0xA7`. GUITION’s board test and factory V1.0
[accepted four simulated IDs](touch.md#evidence). The [register
description, pp. 1–2](https://files.waveshare.com/wiki/common/CST816S_register_declaration.pdf)
names ChipID without specifying its value. GUITION’s archived
`esp_lcd_touch_cst816s.c` reads the count from `0x02` followed by X and Y,
each with four high bits then eight low bits.
A read from zero returns the 15-byte report
used by the factory firmware. Continued reads share one sample.

The part samples one contact every 10 ms of virtual time and pulses INT low
for 1 ms when the sample changes. [Short taps](touch.md#short-taps) can
fall between scans or between guest reads. Release
reports zero contacts. Reset clears the reported sample and suppresses reads.
Gesture, pressure and additional contact fields stay at zero. Unsupported
register operations increment `unsupported` and return a NACK.

## Power and haptics

### Switched supply and ADC

The 66 × 26 mm enclosure houses a switched supply.
Sheet `P_PWR` shows a TP4055 charger and two paths to POWER_SYS, from
USB through D2 and from BAT+ through Q1. SW3 switches POWER_SYS to VCC_OUT.
R14 (15 kΩ) and R21 (10 kΩ) divide that rail down to BAT_ADC. At 3.7 V
the ideal divider draws 148 µA and presents 1.48 V. Sheet `P_CONN` labels
VCC_OUT as 5V and routes BAT_ADC to GPIO51. The supply can vary with the
power source and load. A reading alone cannot establish battery charge.

[Espressif’s manual][adc-trm] (table 40.2-1 and §§40.4.2.1–4) calls GPIO51
the positive input of ADC2 pair 0. In single-ended mode selector 1 reads
that pad against ground, matching [ESP-IDF channel 1][adc-pads].
[GUITION’s BSP][adc-bsp] agrees on the channel but specifies 12 dB.
The pinned [S31 implementation][adc-caps] accepts only 0 dB. Changing
just the [diagnostic](verification.md#adc) to 12 dB produced
`ESP_ERR_INVALID_ARG` in [channel setup][adc-init], before conversion.

[adc-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1460
[adc-pads]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/include/soc/adc_channel.h#L27-L32
[adc-bsp]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L91-L99
[adc-caps]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/include/soc/soc_caps.h#L145-L153
[adc-init]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_adc/adc_oneshot.c#L196-L203

### Haptic driver

On `CONN`, U13 is a DRV2605LDGSR with EN tied high, IN/TRIG grounded
and outputs labelled LRA_N and LRA_P. Sheet `PWR` connects it to the
touch bus on GPIO10/11. [TI SLOS854D][ti] gives the pinout (p. 5),
7-bit address 0x5A (p. 26) and register map (pp. 35–39, 46).

The [sequencer](../parts/init_stub/src/drv2605l.rs) supports software
reset, standby and internal triggers. Setting GO in active mode 0 starts
the sequence. A zero entry or the eighth slot ends it. Clearing GO or
entering standby stops it. The [diagnostic](verification.md#drv2605l)
uses TI’s 10 ms wait units. The part counts from the first emulator poll
after GO. If the chip clock rewinds, it preserves the remaining duration.

TI lists effect names (pp. 63–64) without a complete duration table.
The model budgets one nominal 5 ms playback interval per ROM effect in
a nonempty library. This estimate is independent of effect ID. Other
modes, calibration, timing adjustments and actuator motion are unmodelled.

[ti]: https://www.ti.com/lit/ds/symlink/drv2605l.pdf

## Audio wiring

**Resolve GPIO45 and GPIO47 before driving I²S.** The two sources reverse
the data pins. The wrong assignment could make the MCU drive the codec’s
output. Check continuity and leave MCLK disabled until you know whether R22
connects it to a data line.

| Source | MCU DOUT | MCU DIN |
| --- | --- | --- |
| [BSP][pins] | GPIO47 | GPIO45 |
| Sheets `P_CONN` and `P_ES8389`, [ZIP examples][zip] | GPIO45 | GPIO47 |

The relevant examples are `ESP-IDF_6.1.0/demo/main/device/pinconfig.h`
(lines 39–42), `demo/main/music/music.c` (40–41 and 92–93) and
`ES8389/main/mic.c` (95–96). The virtual board follows the sheets and
examples. Factory V1.0 negotiated 44.1 kHz, 16-bit stereo on both data
pads in emulation. The BSP defaults to 48 kHz.

The ES8389 uses SDA/SCL on GPIO42/43 at 7-bit address 0x10. The examples
use GPIO44 for SCLK and GPIO46 for WS. On `P_ES8389`, WS appears at C22
but the wire at U1 pin 10 (LRCK) has no visible label. R22 is drawn as
0 Ω between I2S_DO and MCLK. The ZIP demo explicitly cites R22 when
disabling GPIO48 in `pinconfig.h`. Its ES8389 driver selects SCLK
when `use_mclk` is false (`device/es8389/es8389.c`, lines 600–607).

**Factory V1.0 selects both outputs.** [Guest register reads](verification.md#guest-pad-readback)
show I²S1 data on GPIO45 and MCLK on GPIO48. V1.0 also selects the
external MCLK pad in the codec. If R22 and both 22 Ω series paths on
`P_CONN` are fitted, the two outputs could contend. That path alone
would measure about 44 Ω between GPIO45 and GPIO48, with nearly zero
between ES8389 pins 4 and 9. With power off, check those resistances
and trace pins 4, 9, 10 and 11 to GPIO48, 45, 46 and 47 respectively.
Record the board revision before applying any of these configurations.

The [clock comparison](audio-clocks.md) checks the ZIP microphone
and music projects against both guests. The [emulator][claim] routes
I²S by data pad. The diagnostic passes even when the requested master
clock is missing.

### Speaker and headphones

On `P_ES8389`, LOUTP and ROUTP feed the PJ-342 jack (CN3). The jack switches
feed the mono NS4150B amplifier and speaker U24 through equal 10 kΩ
resistors R55/R56. This predicts that inserting a plug disconnects the
speaker and that equal signals of opposite phase cancel in the mono mix.
The [NS4150B][amp] (v1.1, p. 7, §9.5) shuts down with CTRL low. R32 pulls it low.
The model assumes an empty jack and averages the signed DAC samples
when GPIO49 is high. It omits amplifier gain and the output filters.

For [playback](verification.md#playback-in-32-bit-slots), register 0x40
bits 7–5 select 16 (011), 24 (000) or 32 (100) serial bits per DAC word
([ES8389 Rev 1.0][es89], pp. 26–28). Following [NXP UM11732 Rev 3.0,
p. 4][philips], keep the high bits and zero-fill missing low bits.
[Frame::read][frame-read] already left-aligns the signed container.
The model applies 0x46 and 0x47 gain to the selected words, using
0x46 for both when 0x43 bit 6 is set. It rounds each channel to
the nearest signed 16-bit count (ties away from zero), saturates,
then truncates the mean toward zero. This preserves the existing WAV
convention. Serial width does not establish converter precision or
physical clipping and rounding behaviour.

[frame-read]: https://github.com/espressif/esp-emulator/blob/v1.7.0/esp-part/src/lib.rs#L577-L584

Register 0x44 selects the DAC sources ([Everest, p. 27][es89]).
Bit 5 selects DAC2 for the left output and bit 4 selects DAC1 for
the right. The model selects independently from the two channels
after mute and gain. Setting both swaps the channels, which an equal
mono sum cannot distinguish. The [source selection probe](verification.md#playback-in-32-bit-slots)
uses unity gain and no mute. The ordering relative to these controls
is a modelling choice pending physical measurements. The low four
mixing bits remain unsupported.

To diagnose silence, compare I²S frame timing and both PCM channels
with the DAC controls, GPIO49 and the recorded mono samples. The
[ES8389 diagnostic](verification.md#es8389) produces silence by channel
cancellation and by amplifier shutdown while stereo data continues.
The same mono result can also come from [stereo zeros on the bus](verification.md#factory-playback-pause).

For each 22 µF / 33 Ω series output and an ideal resistive load R, the
estimated gain is R/(R+33) and the corner frequency is
1/(2π × 22 µF × (R+33)), with R in ohms. At 32 Ω the estimates are
−6.2 dB and 111 Hz. At 10 kΩ they are −0.03 dB and 0.72 Hz.

### Microphones

MIC1 and MIC2 feed separate [ES8389][es89] inputs. In the ZIP,
`ES8389/main/mic.c` (lines 24–30 and 198–235) reads two 16 kHz channels
but plots only the higher-energy channel in each 512-frame window.

Check both raw channels independently. The [part ABI][abi] supports
interleaved slots, but the host WAV interface is mono and the
[stock ES8311][audio] repeats one microphone signal. A mono loopback
could hide channel duplication.

The [capture diagnostic](verification.md#capture-in-32-bit-slots) checks
both channels directly in the guest. Three widths matter.

- Register 0x20 bits 7–5 select the ES8389's ADC word length.
  [Everest, p. 22][es89] gives 0x60 for 16-bit, 0x00 for 24-bit and 0x80 for 32-bit
  normal-polarity I²S with both channels unmuted.
- On the S31, RX_TDM_CHAN_BITS sets the clocks per slot. RX_BITS_MOD
  determines storage width with [RX_24_FILL_EN clear](verification.md#packed-24-bit-stereo). With RX_LEFT_ALIGN set,
  a narrower receiver keeps the high bits ([S31 manual, pp. 1122–1123][rx]).
- The [virtual codec](../parts/init_stub/src/es8389.rs) sees the storage
  width in the receive format. For [standard I²S][philips] it aligns the 16-bit
  synthetic tones at the MSB and fills unused low bits with zeros.
  This models the sample layout. It cannot validate WS timing,
  right alignment or electrical levels on unused clocks. Wider words
  do not add precision to the synthetic source.

[rx]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1122
[philips]: https://www.nxp.com/docs/en/user-manual/UM11732.pdf#page=4

### Codec controls

The [model](../parts/init_stub/src/es8389.rs) implements a subset of
[Everest’s ES8389 Rev 1.0][es89] (pp. 9, 16, 22–24, 26–28, 35, 37–38).
It accepts normal-polarity stereo I²S with 16-, 24- or 32-bit words
in either direction. Register 0xF3 releases
isolation. Registers 0x20 and 0x40 select the ADC and DAC formats and
mute channels independently. The ZIP driver’s `es8389_set_mute` writes
0x20, so it affects capture. Digital volume steps are 0.5 dB with unity
at 0xBF. Register 0x23 can copy one ADC channel to the other.
Register 0x25 resets to 0x06. Bits 6 and 5 [invert the audio samples](verification.md#adc-output-polarity)
of ADC1 and ADC2 respectively (p. 23). The model applies inversion to
each output after channel selection and before saturation. The order
with respect to copy and clipping remains unverified on hardware.

Both differential input selectors use code 1, as in the
[Everest driver][mux] and the ZIP’s `es8389_reg.h`. V1.0 wrote 0x10
then 0x18 to both 0x72 and 0x73. The diagnostic injects synthetic signals
at the ADCs. The analogue gain table on p. 35 and driver steps differ.
The model omits analogue gain, clock generation, power sequencing and DSP.

[amp]: https://datasheet.lcsc.com/datasheet/pdf/75c9de26d1ce6a24e56ace3c6df586e7.pdf?productCode=C189961
[claim]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1053-L1085
[mux]: https://github.com/torvalds/linux/blob/v6.18/sound/soc/codecs/es8389.c#L152-L162

[alps]: https://tech.alpsalpine.com/e/products/detail/SSCM110100/
[changes]: https://components.espressif.com/components/guition/guition_boards/changelog?language=zh
[devices]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_devices.yaml#L124-L187
[es89]: https://atta.szlcsc.com/upload/public/pdf/source/20250902/D83DF6C36B2B03B18C523F480A71BD56.pdf
[gy]: https://www.guition.com/esp32s31-display-module-/f3-esp32s31-1-8-inch-knob-grey
[kinit]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_accessories.c#L240-L271
[kn]: https://github.com/espressif/esp-iot-solution/blob/5f9cb98ae4d0e8153c4b4d1accf471214e5b6fe8/components/knob/iot_knob.c#L75-L206
[kt]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_accessories.c#L91-L115
[manifest]: https://pan.jczn1688.com/api/manifest/HMI%20display/JC3636F318_knob_EN.zip
[pins]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L1-L79
[rd]: https://www.guition.com/esp32s31-display-module-/f3-esp32s31-1-8-inch-knob-red
[sd-pins]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_sd/esp32s31/include/soc/sdmmc_pins.h#L9-L23
[soc]: https://documentation.espressif.com/esp32-s31_datasheet_en.pdf#page=16
[zip]: https://pan.jczn1688.com/directlink/1/HMI%20display/JC3636F318_knob_EN.zip
[audio]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/es8311/src/lib.rs
[abi]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/PART_ABI.md
[early]: https://github.com/Guition-JC/Guition/blob/d23715b686b78299f9a5d0e3278a1c534198ca75/components/board/guition_boards/jc3636f318/board_peripherals.yaml
[early-dev]: https://github.com/Guition-JC/Guition/blob/d23715b686b78299f9a5d0e3278a1c534198ca75/components/board/guition_boards/jc3636f318/board_devices.yaml
