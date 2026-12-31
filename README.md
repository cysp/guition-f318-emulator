# Emulating the GUITION JC3636F318 on esp-emu

This repository contains a [board configuration](board.json), [hardware notes](docs/hardware.md) and [reproduction instructions](#reproduce-the-test) for Espressif’s esp-emu.

## Factory firmware test

31 December 2026, Apple Silicon macOS. The [tested board](board.json) ran GUITION's original V1.0 image and displayed its timer. Two stock push buttons emulated the directional contacts. No custom firmware, virtual parts, GUI framework or physical board was involved.

| First B pulse opens timer | Second B pulse | A pulse |
| --- | --- | --- |
| ![25 minutes](docs/evidence/start.png) | ![26 minutes](docs/evidence/increase.png) | ![Back to 25 minutes](docs/evidence/decrease.png) |

These are the top-left 360 × 360 pixels of the emulated panel, with its colour polarity unchanged. The small clock advances independently. In a repeat run the display returned no changed rows over the idle sample between the first two pulses. The second B and the A pulse each refreshed rows 115–344. The timer also stepped up and down in a separate run. This tests GPIO input through firmware to QSPI output. It establishes neither panel colour accuracy nor mechanical behaviour.

## What to reuse

[esp-emu 1.7.0][release] supplies the S31 machine. [Mosaico's board JSON][mos] connects six Rust WebAssembly devices to chip pads. Its [instructions][guide] also specify a NAND image and eFuse revision for its own firmware. Omit those, the fuel gauge, IMU and expansion module on the F318. The examples archive has no Mosaico firmware. I loaded the six parts in S31 ROM download mode and checked a touch at (96,132) through the control socket before testing the F318 image.

| Path | Verified or reusable | Work for a faithful F318 |
| --- | --- | --- |
| Boot and memory | ROM boot, PSRAM test at 16 MiB, application and GUI booted. See [log](docs/evidence/boot-excerpt.txt). | Match flash image and PSRAM to delivered revision. Do not infer installed capacity from a virtual boot. |
| Display | Mosaico CO5300 accepted factory ST77916 writes on CS13, SCK12, data 14–17. Factory enables TE19. The model reports on, TE active, 480 × 480. | Start with a 360-square viewport. For driver testing adapt geometry, command banks, inversion, reset 18 and LEDC backlight 7. See [protocol and pixel test](docs/display.md). |
| Dial | Two [push buttons][btn] pulling GPIO3 (A) and 2 (B) low independently work. | Schedule press/release in virtual time. Use [contact traces](docs/hardware.md#host-replay-of-the-actual-decoders) to test bounce and missed pulses. A KY-040 quadrature sequence exercises a different decoder. |
| Touch | A static register at 0x15 let the factory controller read ID 181. | Reuse [CST9220][cst] input parsing and timing. Replace the two-byte register map with CST816 reads, one-byte index, ID at 0xA7, finger count at 0x02 followed by packed X/Y. See [reference driver][touch]. Provide down, move, up, no-touch, optional active-low INT8 and reset 9. Test polling and interrupt builds separately. |
| Storage | [Built-in SDMMC][cli] mounted 64 MiB FAT16 on slot 0. Slot 1 timed out with this image. | Populate assets separately. The empty card lacked fonts/font.ttf and MJPEG files. No NAND model required. |
| RGB | [WS2812 part][led] decodes GRB edges and exposes pixel state. GPIO61 binding accepted. | Factory requested unmodelled RMT TX channel 3 DMA and the strip returned zero frames. Test GUITION's non-DMA configuration with a known 12-pixel pattern. If that works, unchanged DMA firmware still needs emulator support. A different LED drawing cannot recover missing pulses. |
| Battery | [Potentiometer][adc] on GPIO51 returned 1320 mV at 40% in part state. | Calibrate the divider. This is an ADC voltage source, with no charger, current consumption or runtime model. ADC readings by firmware remain unverified. |
| Haptics | A register stub on 0x5A removed the missing-device log. | Model DRV2605L mode, library, sequence, GO completion and effect log as used. Verify I²C writes and completion against hardware. Physical feel requires the actuator. |
| Audio | 0x10 register stub passed ES8389 startup. The log reports 44.1 kHz, stereo, 16 bit. | Adapt [ES8311][audio] register transport and sample pacing. Replace IDs, gain, mute, routing and clock behaviour. Implement distinct left/right samples and PA49. Test with distinct tones and separate capture from each channel. No sound passed through the stub. |

The [part ABI][abi] carries interleaved I²S slots, but the host WAV input/output interface is mono signed 16-bit. Use distinct synthetic channels inside the part or a separate stereo data path. The ES8311 model repeats the microphone signal and plays one slot. A passing mono loopback would miss swapped or duplicated channels. Pin the [Rust part SDK][sdk] and protocol definitions to the emulator release and build changed devices for wasm32-unknown-unknown. The source checkout provides examples, SDK and host interfaces. This plan requires no emulator core changes except potentially RMT DMA.

## Keep the firmware variants distinct

The [F318 package][pins] is marked hardware unverified. Its [devices][devices] specify SD slot 1 and non-DMA LEDs. The package uses I²C0 for touch and I²C1 for audio, consistent with the successful factory run. GUITION's ZIP demo header reverses the port numbers while keeping the same pads. With stub addresses on the opposite ports, scans saw them but the drivers failed. Register stubs bind to port numbers and bypass pad validation. For real models claim SDA/SCL 10/11 for touch and haptics and 42/43 for audio. The touch YAML lists 0x2A. The successful 7-bit address was 0x15.

The package's 48 kHz audio defaults and MCU DOUT/DIN 47/45 differ from the factory sample rate and the ZIP demo's pins 45/47. The register test resolves no physical routing question. [Check the schematic conflict and R22 before driving audio](docs/hardware.md#audio-wiring). Model the physical wiring independently from the driver to catch mismatches. Keep MCLK disabled.

## Reproduce the test

Use the Apple Silicon binary and examples from [v1.7.0][release]. Both downloads matched the release SHA256SUMS. In a scratch directory place [board.json](board.json) beside the example files mosaico/co5300.wasm, button/pushbutton.wasm, ws2812/ws2812.wasm and analog/potentiometer.wasm, flattening the paths. Use a copy of [GUITION's archive][zip] member ending in `9-Burn/Burn operation instructions/JC3636F318_V1.0.bin` as factory.bin. Its SHA-256 was `06ea060e3bdc13fb0d24d276c26ba07de89e2e52dfe32b8f6859d406bafbfe6f`. Supply a blank 64 MiB FAT16 filesystem image as card.img. No vendor binaries are included.

```sh
esp-emu --chip esp32s31 --firmware factory.bin --cosim-board board.json \
  --net user,restrict=yes --sd card.img,ro,slot=0 \
  --i2c-dev 0:0x15,fill=0,reg=0xa7=0xb5 \
  --i2c-dev 0:0x5a,fill=0,reg=0x00=0xe0 \
  --i2c-dev 1:0x10,fill=0,reg=0xfd=0x83,reg=0xfe=0x89 \
  --control-tcp 127.0.0.1:5556
```

The register values are synthetic fixtures. The emulator also answers at 0x50 by default. The actual test allocated an ephemeral loopback port and imposed an 18-second timeout. Keep control local because it accepts file commands. After GUI boot and the clock appears, use [newline control commands][parts] on one TCP connection. Read each response before the next request.

1. Read `part display state` and `part display render`. Decode the hex after `ok`. The [row format][panel] starts with four little-endian uint16 values for first row, row count, width and height. Replace those full RGBA rows in a retained buffer. A bare `ok` leaves it unchanged.
2. Send `part b input press`, wait 75 ms, send `part b input release`, wait about a second and read render again. The repeat run sampled idle after another 800 ms. Repeat the pulse on b then a. These waits are host time, unsuitable for threshold measurements.
3. Check rendered digits, boot logs and `part ring state` independently. A successful control acknowledgement alone proves little. Stop the emulator with Ctrl-C.

**Implementation order.** First keep this image as a regression fixture. Add a small host viewer and trace replay over the control socket, then a CST816 model for interactive menus. Make the display stricter after checking a colour chart. Test non-DMA LEDs separately, then add haptics and stereo audio as applications require them. Validate latency, acoustics, sleep current, oscillator drift and contact pulse widths on the actual unit.

[release]: https://github.com/espressif/esp-emulator/releases/tag/v1.7.0
[mos]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/boards/mosaico/board.json
[guide]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/boards/mosaico/README.md
[btn]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/pushbutton/src/lib.rs
[cst]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/cst9220/src/lib.rs
[touch]: https://github.com/espressif/esp-bsp/blob/master/components/lcd_touch/esp_lcd_touch_cst816s/esp_lcd_touch_cst816s.c
[cli]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/CLI.md
[led]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/ws2812/README.md
[adc]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/potentiometer/README.md
[audio]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/es8311/src/lib.rs
[abi]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/PART_ABI.md
[sdk]: https://github.com/espressif/esp-emulator/tree/v1.7.0/esp-part
[pins]: https://github.com/Guition-JC/Guition/blob/d23715b686b78299f9a5d0e3278a1c534198ca75/components/board/guition_boards/jc3636f318/board_peripherals.yaml
[devices]: https://github.com/Guition-JC/Guition/blob/d23715b686b78299f9a5d0e3278a1c534198ca75/components/board/guition_boards/jc3636f318/board_devices.yaml
[zip]: https://pan.jczn1688.com/directlink/1/HMI%20display/JC3636F318_knob_EN.zip
[parts]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/PARTS.md
[panel]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/co5300/README.md
