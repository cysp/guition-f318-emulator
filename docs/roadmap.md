# Next experiments

## Before hardware arrives

Use a [separate native session](debugging.md) for source-level debugging.
Before adding viewer controls, define how to pause command submission,
handle outstanding input and recover control after a halt. A timed-out
turn can still reach the guest on resume.

**Retest Rust GPIO dispatch when upstream changes.** Check the
[S31 interrupt matrix](verification.md#rust-interrupt-control) with
unmodified firmware. Keep the timeout control until the handler runs
and the guest answers the next UART challenge without intervention.

**Find a reproducible factory audio stimulus.** Boot and a dial turn
produced [silent stereo samples](verification.md#factory-acceptance).
Compare nonzero V1.0 playback with codec writes, GPIO49 and the mono
recording. Keep vendor media local.

## When the board arrives

Record the PCB revision, firmware identity and measurement conditions.
Confirm flash and PSRAM capacities. Apply the same stimuli to the emulator
and the board, state the tolerances and keep physical measurements separate
from the [emulator captures](evidence/README.md).

- **Display** — check [SPI2 D on GPIO11 and GPIO14](display.md#spi-routing)
  before and after touch bus setup with a hardware-safe guest. Use an
  asymmetric colour pattern to check orientation, row
  offset and inversion. Measure backlight and TE timing.
- **SDMMC** — resolve the [slot 0 vs slot 1 discrepancy](verification.md#can-the-same-pins-select-either-slot).
  Check continuity from CARD1 to GPIO20–25 before driving the bus.
  With a known card, record CLK, CMD and D0–D3 during a four-bit read,
  compare the sector CRC and repeat without the card. A timeout alone
  cannot distinguish a missing card from the wrong slot.
- **Input** — measure dial direction, contact polarity, pulse width and
  bounce. Compare GPIO2 polling and interrupt dispatch with ESP-IDF and
  [esp-hal](verification.md#rust-interrupt-control), including a UART
  response after the interrupt. Confirm the touch controller's 7-bit
  address and ID, coordinates, interrupt timing and release.
- **WS2812** — confirm LED13 orientation and [ring order and colour](verification.md#ws2812-ring).
  Measure data pulses and reset low time on GPIO61 with non-DMA RMT and
  factory V1.0 separately. Check the shared BOOT line across reset.
- **DRV2605L** — confirm U13, actuator type and feedback register at power-up.
  Capture [GO on I²C](verification.md#drv2605l) for waits, individual LRA
  effects, cancellation and retrigger. Compare GO timing with actual motion
  before replacing the model’s nominal effect duration.
- **Audio** — check [GPIO45, GPIO47, R22 and LRCK continuity](hardware.md#audio-wiring)
  before driving I²S. Measure clocks and data directions. Stimulate each
  microphone opening separately to check channel mapping, polarity and
  analogue gain steps. Check GPIO49 shutdown, CN3 switching and stereo
  headphone output. Compare equal and opposite phase signals at the
  speaker with the [predicted mono mix](verification.md#es8389).
- **Power** — confirm [R14/R21 and GPIO51](hardware.md#switched-supply-and-adc).
  With battery power and then USB, measure BAT+, VCC_OUT and BAT_ADC
  under known loads. Compare simultaneous [ADC readings](verification.md#adc)
  with the meter to establish offset, gain, noise and clipping. Recheck
  attenuation and calibration support for the installed SDK. Characterise
  charging and current draw separately before estimating battery life.
