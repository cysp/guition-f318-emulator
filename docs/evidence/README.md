# Factory V1.0 evidence

These captures show the unmodified factory application running in emulation
on Apple Silicon macOS. They predate the custom ST77916 model and serve as
independent references for the [factory tests](../experiments/factory.md#factory-acceptance).
Keep the original PNGs unchanged. Physical validation is pending.

## Original run on 31 December 2026

[esp-emu 1.7.0][release] booted GUITION’s JC3636F318 V1.0 image through
its own bootloader. The [serial excerpt](boot-excerpt.txt) records the PSRAM
test, peripheral initialisation and `BOOT_FINISHED`. This run used the stock
[Mosaico][mos] CO5300 display, two [push buttons][btn] and I²C register
fixtures bound to specific bus numbers.

| B opened the timer | B increased the setting | A decreased the setting |
| --- | --- | --- |
| ![Timer at 25 minutes](start.png) | ![Timer at 26 minutes](increase.png) | ![Timer back at 25 minutes](decrease.png) |

The images preserve the top-left 360 × 360 pixels of the 480 × 480 model,
including its original colour polarity. On a repeat run, one idle read
returned no changed rows. Each subsequent turn refreshed rows 115–344.
The small clock advances independently.

| Observation | What it establishes |
| --- | --- |
| Driving GPIO2 and GPIO3 low separately changed the timer. The firmware enabled display synchronisation on GPIO19. | The contact inputs reached the application and prompted QSPI writes. The 75 ms pauses in the host script give no measure of physical contact duration. |
| `--i2c-dev 0:0x15,fill=0,reg=0xa7=0xb5` supplied touch ID 181. Register fixtures at 0x5A and 0x10 allowed the haptic and codec drivers to start. | These fixtures bypassed pin routing and supplied no touch reports. Swapping ports allowed scans to succeed but broke driver initialisation. |
| The firmware mounted a 64 MiB FAT16 card in [SDMMC][cli] slot 0. Slot 1 timed out. | The blank card had no `fonts/font.ttf` or MJPEG files, so asset loading failed. |
| The [LED part][led] accepted GPIO61 and reported zero frames. | The firmware requested DMA on RMT transmit channel 3, which esp-emu 1.7.0 did not implement. LED output remains unverified. |
| The [ADC source][adc] reported 1,320 mV at 40%. | This value came from the virtual part. The experiment recorded no firmware ADC readings. |

## Later captures

A later run of the same image in the interactive emulator produced
[clock.png](clock.png) at 23:59 and [touch.png](touch.png) after selecting
**1m** at (125, 75) from 25:00. Selecting **1h** at (235, 75) restored the
25-minute reference.

## Source identity

[Setup](../../setup.sh) extracts
`9-Burn/Burn operation instructions/JC3636F318_V1.0.bin` from the
[GUITION archive][zip]. The firmware SHA-256 digest is
`06ea060e3bdc13fb0d24d276c26ba07de89e2e52dfe32b8f6859d406bafbfe6f`.
See the [hardware notes](../hardware.md#reconciling-the-sources) for the
archive digest and discrepancies between sources.

[release]: https://github.com/espressif/esp-emulator/releases/tag/v1.7.0
[mos]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/boards/mosaico/board.json
[btn]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/pushbutton/src/lib.rs
[cli]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/CLI.md
[led]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/ws2812/README.md
[adc]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/potentiometer/README.md
[zip]: https://pan.jczn1688.com/directlink/1/HMI%20display/JC3636F318_knob_EN.zip
