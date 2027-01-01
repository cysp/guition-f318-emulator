# Audio paths and codec controls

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

**Factory V1.0 selects both outputs.** [Guest register reads](../verification.md#guest-pad-readback)
show I²S1 data on GPIO45 and MCLK on GPIO48. V1.0 also selects the
external MCLK pad in the codec. If R22 and both 22 Ω series paths on
`P_CONN` are fitted, the two outputs could contend. That path alone
would measure about 44 Ω between GPIO45 and GPIO48, with nearly zero
between ES8389 pins 4 and 9. With power off, check those resistances
and trace pins 4, 9, 10 and 11 to GPIO48, 45, 46 and 47 respectively.
Record the board revision before applying any of these configurations.

The [clock comparison](../experiments/audio-clocks.md) checks the ZIP microphone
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

For [playback](../experiments/audio.md#playback-in-32-bit-slots), register 0x40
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

Register 0x44 selects the DAC sources ([Everest, p. 27][es89]).
Bit 5 selects DAC2 for the left output and bit 4 selects DAC1 for
the right. The model selects independently from the two channels
after mute and gain. Setting both swaps the channels, which an equal
mono sum cannot distinguish. The [source selection probe](../experiments/audio.md#playback-in-32-bit-slots)
uses unity gain and no mute. The ordering relative to these controls
is a modelling choice pending physical measurements. The low four
mixing bits remain unsupported.

To diagnose silence, compare I²S frame timing and both PCM channels
with the DAC controls, GPIO49 and the recorded mono samples. The
[ES8389 diagnostic](../experiments/audio.md#es8389) produces silence by channel
cancellation and by amplifier shutdown while stereo data continues.
The same mono result can also come from [stereo zeros on the bus](../experiments/factory.md#factory-playback-pause).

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

The [capture diagnostic](../experiments/audio.md#capture-in-32-bit-slots) checks
both channels directly in the guest. Three widths matter.

- Register 0x20 bits 7–5 select the ES8389's ADC word length.
  [Everest, p. 22][es89] gives 0x60 for 16-bit, 0x00 for 24-bit and 0x80 for 32-bit
  normal-polarity I²S with both channels unmuted.
- On the S31, RX_TDM_CHAN_BITS sets the clocks per slot. RX_BITS_MOD
  determines storage width with [RX_24_FILL_EN clear](../experiments/audio.md#packed-24-bit-stereo). With RX_LEFT_ALIGN set,
  a narrower receiver keeps the high bits ([S31 manual, pp. 1122–1123][rx]).
- The [virtual codec](../../parts/init_stub/src/es8389.rs) sees the storage
  width in the receive format. For [standard I²S][philips] it aligns the 16-bit
  synthetic tones at the MSB and fills unused low bits with zeros.
  This models the sample layout. It cannot validate WS timing,
  right alignment or electrical levels on unused clocks. Wider words
  do not add precision to the synthetic source.

### Codec controls

The [model](../../parts/init_stub/src/es8389.rs) implements a subset of
[Everest’s ES8389 Rev 1.0][es89] (pp. 9, 16, 22–24, 26–28, 35, 37–38).
It accepts normal-polarity stereo I²S with 16-, 24- or 32-bit words
in either direction. Register 0xF3 releases
isolation. Registers 0x20 and 0x40 select the ADC and DAC formats and
mute channels independently. The ZIP driver’s `es8389_set_mute` writes
0x20, so it affects capture. Digital volume steps are 0.5 dB with unity
at 0xBF. Register 0x23 can copy one ADC channel to the other.
Register 0x25 resets to 0x06. Bits 6 and 5 [invert the audio samples](../experiments/audio.md#adc-output-polarity)
of ADC1 and ADC2 respectively (p. 23). The model applies inversion to
each output after channel selection and before saturation. The order
with respect to copy and clipping remains unverified on hardware.

Both differential input selectors use code 1, as in the
[Everest driver][mux] and the ZIP’s `es8389_reg.h`. V1.0 wrote 0x10
then 0x18 to both 0x72 and 0x73. The diagnostic injects synthetic signals
at the ADCs. The analogue gain table on p. 35 and driver steps differ.
The model omits analogue gain, clock generation, power sequencing and DSP.

[frame-read]: https://github.com/espressif/esp-emulator/blob/v1.7.0/esp-part/src/lib.rs#L577-L584
[rx]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1122
[philips]: https://www.nxp.com/docs/en/user-manual/UM11732.pdf#page=4
[amp]: https://datasheet.lcsc.com/datasheet/pdf/75c9de26d1ce6a24e56ace3c6df586e7.pdf?productCode=C189961
[claim]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1053-L1085
[mux]: https://github.com/torvalds/linux/blob/v6.18/sound/soc/codecs/es8389.c#L152-L162
[es89]: https://atta.szlcsc.com/upload/public/pdf/source/20250902/D83DF6C36B2B03B18C523F480A71BD56.pdf
[pins]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L1-L79
[zip]: https://pan.jczn1688.com/directlink/1/HMI%20display/JC3636F318_knob_EN.zip
[audio]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/es8311/src/lib.rs
[abi]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/PART_ABI.md
