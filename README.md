# GUITION F318 emulator

Try out firmware for the GUITION F318 rotary touchscreen on your Mac or
Linux PC. Turn the dial with your mouse wheel, tap or swipe the screen,
and watch the serial console alongside the display.

[Espressif’s esp-emu](https://github.com/espressif/esp-emulator/tree/v1.7.0)
runs the same ESP32-S31 firmware you’d flash to the F318 (`JC3636F318C_I_Y1`).
The browser shows the pixels the firmware sends to the display.
[Your own build](#running-your-own-firmware), the diagnostic guests and
GUITION’s factory image all use the same [virtual board](docs/hardware.md).

## Getting started

You’ll need **Node.js 26** and **npm**, plus the tools for your platform.

- **Apple Silicon Mac** — Xcode Command Line Tools
- **x86-64 Linux** — build tools, dosfstools, Git, curl, tar, unzip and `shasum`

From the repository root, run the setup script and start the emulator.

```sh
./setup.sh
npm run dev
```

Open the URL printed in the terminal. Once the clock face appears, click
**B** to open the timer at **25 minutes**. Click **B** again to add a minute
and **A** to go back to 25.
Missing font and video messages are expected with the blank microSD card.

Setup downloads the emulator, build tools and GUITION’s V1.0 firmware.
Already have the [factory ZIP](docs/hardware.md#reconciling-the-sources)?
Use `GUITION_ZIP=/path/to/archive.zip ./setup.sh`. Setup verifies the
archive and the extracted firmware. After that, `npm run dev` works offline.

Press **Ctrl+C** in the terminal to stop.

## Using the viewer

| Action | Controls |
| --- | --- |
| Turn the dial | Scroll over the device, click **A** or **B**, or focus the display and press an arrow key. |
| Tap or swipe | Click or drag on the circular screen. |
| Check a pixel | Choose **Inspect pixels** and hover over the image. Switch back to **Device** or **Panel only** to send input again. |
| Read the logs | Open **Console** for firmware output or **Emulator** for diagnostics. **Pause view** freezes the text while the firmware keeps running. |
| Trace an input | **Inputs** shows what you sent. **Board** shows the state of the virtual peripherals. |
| Switch tabs | The first tab controls the device. **Pass control** cycles through the tabs in the order they connected. |

**Reset chip** reboots the ESP32-S31 and keeps the virtual peripherals
and [flash writes](docs/experiments/storage.md#flash-isolation).
**Restart** discards those writes, resets the peripherals and boots the
image loaded when the session started. Try **Restart** if the connection
goes stale. Reload a disconnected tab.

If you turn the dial as soon as you see **Running**, the firmware may
still be setting up its inputs. Give it a moment to finish booting.

## Running your own firmware

Build a merged flash image containing the bootloader, partition table
and application. If you’re starting here, run `./setup.sh --no-factory`
once to skip the factory download.

```sh
FIRMWARE=/path/to/merged.bin npm run dev
```

Prefer the terminal? You can send serial input through stdin and read
firmware output on stdout. Emulator diagnostics go to stderr.

```sh
FIRMWARE=/path/to/merged.bin node dist/host/main.ts --headless
```

Start a new session to load a different build. Use trusted firmware and
keep the native control port on loopback.

## Current limitations

We’ve tested the 360 × 360 display, dial and single-touch gestures in
emulation. We haven’t checked the wiring, colours or timing against a
physical F318 yet.

- The supplied read-only microSD card is blank and attached to
  [SDMMC slot 0](docs/experiments/storage.md#sdmmc). A successful read in
  emulation cannot confirm the physical pin routing.
- The [ES8389 diagnostic](docs/experiments/audio.md#es8389) uses two synthetic
  microphone inputs and records the mono speaker mix to WAV. The model
  supports [16-, 24- and 32-bit stereo capture](docs/experiments/audio.md#capture-in-32-bit-slots)
  with 16-bit synthetic signals. The [playback probe](docs/experiments/audio.md#playback-in-32-bit-slots)
  checks the same widths against the 16-bit mono export.
  The viewer has no live audio.
- The [haptic sequencer](docs/hardware/feedback.md#haptic-driver) supports
  internal triggers and cancellation without physical vibration.
  The [ADC source](docs/experiments/power-and-feedback.md#adc)
  simulates the divider output. Its position does not indicate battery charge.
- The [LED ring](docs/experiments/power-and-feedback.md#ws2812-ring) receives all twelve
  colours using non-DMA RMT. esp-emu 1.7.0 lacks RMT transmit DMA support.
- [Rust GPIO interrupts](docs/experiments/input.md#rust-interrupt-control)
  and [SPI pin reporting](docs/experiments/display.md#spi-routing) also have known issues.
- The [Rust display and touch guest](docs/experiments/input.md#rust-display-and-touch)
  drives chip select as a GPIO. With [esp-hal 1.3.0 controller CS](docs/experiments/display.md#rust-chip-select-and-data-direction),
  the emulator delivered no SPI writes to the panel.

## Development

- [Build the ESP-IDF and Rust examples, run tests or script the emulator](docs/verification.md)
- [Debug a merged image with its matching ELF and GDB](docs/debugging.md)
- [How the emulator works](docs/architecture.md)
- [Board wiring](docs/hardware.md) and [display commands](docs/hardware/display.md)
- [Factory screenshots and boot log](docs/evidence/README.md)
- [Reproduce hardware experiments](docs/verification.md#reproduce-a-result)
- [Hardware backlog](docs/roadmap.md) and [physical measurement plan](docs/measurements.md)
