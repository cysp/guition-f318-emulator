# GUITION JC3636F318 hardware reference

The [F318 archive][zip] includes the red model’s instructions, pp. 3–8, and the `6-Schematic diagram` sheets below. Several drawings date from 2025. Confirm the delivered revision before relying on any pin assignment.

| Concern | F318 evidence and consequence |
| --- | --- |
| Package and power | The booklet and drawing agree on **66 × 26 mm**. The booklet estimates 160 g. `P_PWR` shows a TP4055 charger, two-pin 1.25 mm connector and power switch. The [manufacturer][gy] specifies a battery interface. No independent alarm RTC was apparent. |
| Screen | [GUITION][gy] gives a 45.68 mm active diameter, ST77916 display and CST816-family touch. [The 0.3.0 release][changes] uses QSPI and CST816S. The 360 × 360 layout can carry over from the F118, with a new pin map. |
| Audio | `P_ES8389` shows separate MIC1 and MIC2 feeding an ES8389 codec, stereo output at CN3 (PJ-342) and a mono NS4150B amplifier feeding U24. GUITION advertises a fitted speaker. |
| Controls | `CONN` shows a DRV2605L driving an LRA on the touch I²C bus. The manual describes vibration on timer expiry. The [F318 configuration][devices] puts the encoder on GPIO3/2 and 12 WS2812 pixels on GPIO61, shared with BOOT. [Touch SDA/SCL move to 10/11 and backlight to 7][pins]. |
| Memory | The [red listing][rd] specifies 16 MB flash and NRV16. The booklet says 8 MB PSRAM and the `S31` sheet names NRV32. [Espressif lists 16 and 32 MB respectively for NRV16 and NRV32][soc]. Check PSRAM at boot. |

## Supply voltage

The [P_PWR drawing][zip] places R14/R21 (15 kΩ and 10 kΩ) across VCC_OUT. At 3.7 V the ideal divider draws 148 µA and presents 1.48 V to the ADC. USB can supply that switched rail, so model the rail voltage separately from battery charge.

## Dial

The [CONN drawing][zip] shows the [Alps SSCM110100][alps] detector. Direction depends on which contact pulses. A and B are independent contacts.

### Host replay of the actual decoders

I compiled just the C sampling functions with Clang on the Mac. I replaced GPIO reads with input sequences and recorded count changes, leaving each state machine intact. The GUITION F118 and F318 ZIPs contain **byte-identical** `demo/components/knob/iot_knob.c` files. I compared their `knob_handler` with [Espressif knob 1.1.0][kn] and the [GUITION 0.3.0 board test’s independent sampler][kt]. Both versions of `knob_handler` used `DEBOUNCE_TICKS=1`. The shared GUITION source had SHA-256 `ea55891282c10f4da491e19fd6504a8e2ed4e1660b8edc979ada61fb7f069d00`. Initial levels were high/high, direction reversal off. For exact replay, encode the pair as 2A + B. The five traces in table order were `331111333`, `332222333`, `3331333`, `3333111111` and `331111000022223333`.

| Injected sequence, A then B | F118 and F318 ZIP demos | GUITION board test | Stock Espressif knob |
| --- | ---: | ---: | ---: |
| A pulse, 11 → 01 → 11 | −1 | −1 | 0 |
| B pulse, 11 → 10 → 11 | +1 | +1 | 0 |
| A low for one sample, then high | −1 | 0 | 0 |
| A held low at end of trace | 0 | 0 | 0 |
| Quadrature control, 11 → 01 → 00 → 10 → 11 | 0 | 0 | +2 |

The stock decoder responded to the quadrature control. For the directional pulses, installing the stock component without GUITION’s special handling would silently lose turns. The [board test selects its own sampler][kinit] on both models. Its 3 ms timer requires two low samples and emits on release. That filters a short glitch but can miss narrow pulses. The ZIP demos sample every 2 ms with one debounce tick. They accepted the single-sample glitch. Measure the shortest pulse during a fast turn before choosing thresholds. The replay verifies software behaviour only, with no assumption about how often a physical switch bounces.

## Audio wiring

**Verify the audio wiring before enabling I²S.** [GUITION’s 0.3.0 configuration][pins] sets MCU output/input to **47/45** and is marked hardware-unverified. Both `P_CONN` and `P_ES8389` together trace **45/47**. The [ZIP][zip] agrees with the drawings in `ESP-IDF_6.1.0/demo/main/device/pinconfig.h` lines 39–42, `demo/main/music/music.c` lines 40–41 and 92–93, and `ES8389/main/mic.c` lines 95–96. A reversal could drive the codec’s output. Check continuity first and leave MCLK disabled because the drawing shows R22 linking it to I²S data.

### F318 jack and speaker

The [Everest ES8389][es89] supports stereo recording and playback. Follow **`JC3636F318_P_ES8389.pdf`** in [GUITION’s archive][zip] to see what reaches the enclosure.

- **One shared programme.** LOUTP and ROUTP feed the PJ-342 socket CN3. Its switched contacts feed equal 10 kΩ resistors R55/R56, summing left and right into the mono NS4150B. Expect inserting a plug to disconnect the speaker signal. Equal, opposite-polarity content will cancel in the sum. Test with left-only, right-only and inverted-channel clips before depending on the switching. There is no independent speaker feed here for prompts over separate jack music.
- **Load matters.** Each channel has 22 µF and 33 Ω in series (C13/C15, R11/R13). For an ideal voltage source and resistive load `R`, midband gain is `R/(R+33)` and the high-pass corner is `1/(2π × 22 µF × (R+33))`. A 32 Ω load gives **−6.2 dB and 111 Hz** versus **−0.03 dB and 0.72 Hz** at 10 kΩ. These are circuit estimates. Use a high-impedance input for music even though the codec advertises headphone drive.

### Microphone capture

MIC1 and MIC2 feed separate ES8389 inputs. The [archive’s][zip] `ESP-IDF_6.1.0/ES8389/main/mic.c` lines 24–30 and 198–235 read two 16 kHz channels but draw the waveform from whichever has higher energy in each 512-frame window. Record the raw channels separately and excite each opening in turn. Check for silent or duplicated channels, then repeat with the speaker, haptics and encoder active. A moving waveform cannot establish channel separation, beamforming or echo cancellation.

**Source fingerprint.** All four parts of `JC3636F318_knob_EN.zip` matched [GUITION’s manifest][manifest]. The assembled file was 157,822,497 bytes, SHA-256 `2e29ad94dea315d70b7489c2d05243254174242f8653eb3ebed7395eeb700209`.

[alps]: https://tech.alpsalpine.com/e/products/detail/SSCM110100/
[changes]: https://components.espressif.com/components/guition/guition_boards/changelog?language=zh
[devices]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_devices.yaml#L150-L187
[es89]: https://atta.szlcsc.com/upload/public/pdf/source/20250902/D83DF6C36B2B03B18C523F480A71BD56.pdf
[gy]: https://www.guition.com/esp32s31-display-module-/f3-esp32s31-1-8-inch-knob-grey
[kinit]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_accessories.c#L240-L271
[kn]: https://github.com/espressif/esp-iot-solution/blob/5f9cb98ae4d0e8153c4b4d1accf471214e5b6fe8/components/knob/iot_knob.c#L75-L206
[kt]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_accessories.c#L91-L115
[manifest]: https://pan.jczn1688.com/api/manifest/HMI%20display/JC3636F318_knob_EN.zip
[pins]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L1-L79
[rd]: https://www.guition.com/esp32s31-display-module-/f3-esp32s31-1-8-inch-knob-red
[soc]: https://documentation.espressif.com/esp32-s31_datasheet_en.pdf#page=16
[zip]: https://pan.jczn1688.com/directlink/1/HMI%20display/JC3636F318_knob_EN.zip
