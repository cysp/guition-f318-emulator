# F318 hardware and emulation limits

[board.json](../board.json) defines the virtual wiring for all firmware.
The drawings predict connections. [Diagnostic guests](verification.md#esp-idf-observations)
check which signals and data cross the emulated interfaces. The fitted
components, electrical behaviour and physical timing still need
[measurements on the board](measurements.md).

## Reading the evidence

The target is GUITION’s JC3636F318C_I_Y1. No physical unit has been
measured. Use these distinctions when evaluating a claim.

- **Documented** means a particular drawing, component revision or driver
  specifies it. Record the sheet or page and the applicable part.
- **Derived** means the conclusion follows from identified premises,
  such as the resistor values and a stated rail voltage.
- **Observed in emulation** means a guest, bus trace or viewer produced
  the result under the recorded conditions. See the [experiments](verification.md#reproduce-a-result).
- **Modelled** identifies a choice such as the dial pulse duration.
  State what it affects and how to test it.
- **Physically verified** requires a measurement on an identified assembly.
  Keep conflicting evidence and mark what remains **unknown**.

## Board coverage

Read the core sheets `S31`, `PWR` and `CONN` separately from the base
`P_CONN`, `P_PWR` and `P_RGB` and the audio sheet `P_ES8389`. Reference
designators can repeat across assemblies. Use `P-TOP` and `P-BOT` for
placement. The names below refer to the [vendor archive](#reconciling-the-sources).

| Path | Virtual hardware | What remains open |
| --- | --- | --- |
| Core PWR, FPC2 | [ST77916](hardware/display.md) on GPIO12–19 and backlight PWM on GPIO7 | Panel addressing, optical aperture, polarity and timing |
| Core PWR, FPC2 and CONN | [Touch and dial](hardware/inputs.md) on GPIO8–11 and GPIO3/2 | Controller variant, scan behaviour and mechanical contacts. No separate EC2 control |
| Base P_CONN and P_RGB | [Ring](hardware/feedback.md#ring-placement) on GPIO61, stock WS2812 decoder | No BOOT switch part. Strap sampling, chain orientation and release behaviour |
| Core CONN | [DRV2605L](hardware/feedback.md#haptic-driver) on the touch bus | Sequence timing is approximate. No mechanical response |
| S31 and PWR | esp-emu provides MCU, flash, PSRAM and [card attachment](experiments/storage.md) | Fitted capacities, socket detection and dedicated pad routing |
| Base P_PWR and S31 | [USB console selection](#usb-c-orientation) | No physical connector reversal. OTG and Serial/JTAG use distinct pairs |
| Base P_PWR and P_CONN | [Synthetic rail sense](hardware/feedback.md#switched-supply-and-adc) on GPIO51 | No SW3, charger, battery dynamics or supply sequencing |
| Base P_CONN and audio dock | [ES8389 and mono speaker](hardware/audio.md), two synthetic microphone sources | Wiring conflicts, fitted links, clocks, jack switching and analogue response |

### Reset domains

Core PWR routes touch reset (GPIO9), LCD D3 (GPIO17) and LCD reset
(GPIO18) to FPC2 pins 2, 13 and 14 respectively. CONN U13 shares
the touch bus with its enable tied high. In the [separate reset probe](experiments/display.md#separate-resets)
each low reset affected only its intended peripheral. A reported
SPI pad can change without changing these connections.

A chip reset preserves the [emulator process](architecture.md#session-lifetime).
The [diagnostic](../firmware/diagnostic/main/main.c) then drives GPIO18 and
GPIO9 low together, masking what the peripherals retained. A host restart
creates fresh peripherals and restores the saved flash image. Neither
operation establishes what loses power on the board. Compare EN, the
main rail (core PWR U19), backlight switch Q2 and the separate codec
supply (base P_PWR U26) during the [physical campaign](measurements.md).
For the virtual path, observe state before firmware reinitialisation.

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
The [unchanged GUITION board test](experiments/guition.md) exercises the generated
settings in the emulator.

| Component | Published sources | Emulator behaviour and open questions |
| --- | --- | --- |
| Memory | The [red model listing][rd] specifies 16 MB flash and NRV16. The booklet says 8 MB PSRAM. Sheet `S31` names NRV32. [Espressif][soc] lists 16 MB PSRAM for NRV16 and 32 MB for NRV32. | The default is 16 MiB. The same [integration checks](experiments/factory.md#factory-psram) passed with 8, 16 and 32 MiB of emulated PSRAM. Confirm capacity on the delivered board. |
| Display | [GUITION][gy] specifies a 45.68 mm active diameter. [BSP release 0.3.0][changes] pairs a QSPI display with CST816S touch. | The factory firmware uses a 360 × 360 window and the tearing effect (TE) signal on GPIO19. See the [display profile](hardware/display.md). |
| I²C | The BSP assigns touch to bus 0 and audio to bus 1. The ZIP demo swaps controller numbers on the same pins. Board Manager converts the touch address [0x2A to 0x15](experiments/guition.md#display-and-touch). | Factory scans found 7-bit addresses 0x15 and 0x5A on bus 0 and 0x10 on bus 1. The virtual parts bind to SDA and SCL pins so the guest can choose its controllers. |
| SDMMC | The [BSP][devices] selects slot 1 but lists CLK on GPIO24, CMD on GPIO25 and D0–D3 on GPIO20–23. These match the ZIP demo’s `pinconfig.h` and [ESP-IDF slot 0][sd-pins]. | Factory V1.0 mounted the card in slot 0 and timed out on slot 1. The [diagnostic](experiments/storage.md#sdmmc) checks slot 0 with the controller in four-bit mode. |
| LEDs | Sheets `S31`, `P_CONN` and `P_RGB` tie GPIO61 to BOOT and twelve WS2812E-1313 LEDs (LED13 then LED2–LED12). The [BSP][devices] specifies GRB order and 10 MHz RMT without DMA. | The [ring diagnostic](experiments/power-and-feedback.md#ws2812-ring) latches all twelve colours. Factory V1.0 requests RMT DMA, which esp-emu 1.7.0 does not implement. |

### USB-C orientation

GUITION's booklet (p. 3) and Getting Started (p. 2) specify plug
notch down for programming and up for file transfer. On `P_PWR`,
USB3 has separate data pairs. Trace A6/A7 through `ESP_USB_P/N` to
`S31` U1 pins 44/45 (high-speed OTG), and B6/B7 through `USB_DP/DN`
to GPIO34/33 (default USB Serial/JTAG). See the [S31 datasheet][usb]
pp. 27–32. The emulator's console selection cannot establish which
pair a particular plug orientation connects.

[usb]: https://documentation.espressif.com/esp32-s31_datasheet_en.pdf#page=31
[changes]: https://components.espressif.com/components/guition/guition_boards/changelog?language=zh
[devices]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_devices.yaml#L124-L187
[gy]: https://www.guition.com/esp32s31-display-module-/f3-esp32s31-1-8-inch-knob-grey
[manifest]: https://pan.jczn1688.com/api/manifest/HMI%20display/JC3636F318_knob_EN.zip
[pins]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_peripherals.yaml#L1-L79
[rd]: https://www.guition.com/esp32s31-display-module-/f3-esp32s31-1-8-inch-knob-red
[sd-pins]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_sd/esp32s31/include/soc/sdmmc_pins.h#L9-L23
[soc]: https://documentation.espressif.com/esp32-s31_datasheet_en.pdf#page=16
[zip]: https://pan.jczn1688.com/directlink/1/HMI%20display/JC3636F318_knob_EN.zip
[early]: https://github.com/Guition-JC/Guition/blob/d23715b686b78299f9a5d0e3278a1c534198ca75/components/board/guition_boards/jc3636f318/board_peripherals.yaml
[early-dev]: https://github.com/Guition-JC/Guition/blob/d23715b686b78299f9a5d0e3278a1c534198ca75/components/board/guition_boards/jc3636f318/board_devices.yaml
