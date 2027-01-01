# F318 hardware fidelity roadmap

The goal is one virtual F318 that runs unmodified ESP32-S31 firmware
across frameworks. Prioritise discrepancies that can change what a guest
reads from a peripheral or what the board does with a guest's output.

Use the [schematics and component documentation](hardware.md) to predict
the signal, then exercise it with a small guest and an independent check.
Factory firmware and vendor examples exercise several peripherals together.
When an application behaves unexpectedly, ask which register, transfer,
waveform or output could distinguish a peripheral fault from a guest
decision. If the signals agree with the prediction, leave the application
behaviour to the guest.

## Before hardware arrives

### Next experiment — I²S microphone capture in 32-bit slots

The [ES8389 diagnostic](verification.md#es8389) receives distinct tones
in two 16-bit slots. The [codec model](../parts/init_stub/src/es8389.rs)
accepts only two 16-bit sample containers. A [modified GUITION probe](guition.md#recording)
requested two 32-bit slots and produced a silent replay. The original
example failed before capture. Neither result tells us how the S31
emulator packs samples into the guest's DMA buffer.

1. Keep the diagnostic's 16 kHz rate and independent 1 and 2 kHz inputs.
   Compare 16-bit samples in 16- and 32-bit slots, then 32-bit samples
   in 32-bit slots. Keep [DAC reference insertion](audio-clocks.md#what-the-guests-selected)
   off so it cannot change the channel layout.
2. Compare the programmed receive registers, esp-emu's `I2sFormat`, the
   codec's `I2sIn` messages and the raw guest buffer before any playback.
   Record sample width, channel order, alignment and sign at each step.
3. Supply a known stereo pattern directly through `I2sIn` in a separate
   run. Check the exact words the guest receives. Use the first mismatch
   to decide whether the codec, transport or guest needs attention.
   Recheck the original 16-bit case after each change.

### Revisit when prerequisites change

**Retest [Rust controller chip select](display.md#rust-chip-select-and-data-direction)
when esp-hal or esp-emu changes.** Compare the stock controller CS0
configuration with GPIO-driven CS. Require the same transfers and pixels.

**Retest Rust GPIO dispatch when upstream changes.** Check the
[S31 interrupt matrix](verification.md#rust-interrupt-control) with
unmodified firmware. Keep the timeout control until the handler runs
and the guest answers the next UART challenge without intervention.

**Retest [RMT transmit DMA](verification.md#ws2812-ring) when esp-emu
supports it.** Send the same twelve distinct GRB values with and without
DMA. Compare the decoded frame count, LED order and every colour.

## When the board arrives

**Start with power off.** Record the PCB revision and check
[GPIO45, GPIO47, GPIO48, R22 and LRCK continuity](hardware.md#audio-wiring)
before booting firmware that drives I²S, including V1.0. Check USB and
SD continuity before exercising those interfaces.

Confirm flash and PSRAM capacities. Record the firmware identity and
measurement conditions. Apply the same stimuli to the emulator and the
board, state the tolerances and keep physical measurements separate from
the [emulator captures](evidence/README.md).

- **USB** — verify [both data pairs](hardware.md#usb-c-orientation)
  by continuity. With the same data cable both ways, record plug
  orientation and which controller enumerates. Check serial replies
  with a USB Serial/JTAG echo guest and exercise OTG separately.
- **Display** — check [SPI2 D on GPIO11 and GPIO14](display.md#spi-routing)
  before and after touch bus setup with a hardware-safe guest. Compare
  [D3 on GPIO17 with touch reset on GPIO9](guition.md#display-and-touch)
  during quad writes, before and after configuring reset. Probe
  GPIO13 and SCK with controller CS0 alone and with all CS outputs
  enabled internally, routing only CS0 to a pad. Compare the waveforms
  with GPIO-driven CS and verify whether the panel updates. Use an
  asymmetric colour pattern to check orientation, row
  offset and inversion. Measure backlight and TE timing.
- **SDMMC** — resolve the [slot 0 vs slot 1 discrepancy](verification.md#can-the-same-pins-select-either-slot).
  Check continuity from CARD1 to GPIO20–25. Check both GPIO20–25 and
  GPIO35–40 for other drivers before driving either slot.
  Record CTYPE, the dedicated selector and both groups' mux settings.
  With a known card, record CLK, CMD and D0–D3 during a four-bit read,
  compare the sector CRC and repeat without the card. A timeout alone
  cannot distinguish a missing card from the wrong slot. Check whether
  CARD1 pin 9 is unconnected and [replace the idle card](verification.md#replace-a-card-between-reads)
  with one carrying different data. Measure recovery time and verify
  the new CRC and a subsequent serial reply without rebooting.
  With the card removed,
  [test CLK reuse after teardown](verification.md#who-controls-clk-after-teardown).
  Compare GPIO24 at CARD1 pin 5 after slot 0 and slot 1 probes, first
  with the selector left as found and then on the generic path. Record
  the actual waveform and verify a later SD read after reinitialisation.
- **Input** — measure dial direction, contact closures per revolution,
  polarity, pulse width and bounce. Compare GPIO2 polling and interrupt
  dispatch with ESP-IDF and [esp-hal](verification.md#rust-interrupt-control),
  including a UART response after the interrupt.
- **Touch** — identify the fitted controller and firmware revision.
  Record its 7-bit address and ChipID at 0xA7. Capture GPIO8 alongside
  SDA and SCL during press, move, hold and release. Measure polarity,
  pulse width and repetition. Compare the coordinates and report timing
  with [polling and interrupt-driven reads](touch.md), including short
  taps at different phases. Check whether release generates an interrupt.
- **Light sleep** — compare [timer and GPIO2 wake](verification.md#light-sleep)
  with the actual dial pulse widths. Measure sleep current, wake latency
  and contact bounce. Record the wake mask, release and next UART reply.
- **WS2812** — compare [predicted LED positions](hardware.md#ring-placement)
  with a one-LED chase, then check [ring order and colour](verification.md#ws2812-ring).
  Send the same RMT payload with and without DMA. Measure data pulses
  and reset low time on GPIO61. Check the shared BOOT line across reset.
- **DRV2605L** — confirm U13, actuator type and feedback register at power-up.
  Capture [GO on I²C](verification.md#drv2605l) for waits, individual LRA
  effects, cancellation and retrigger. Compare GO timing with actual motion
  before replacing the model’s nominal effect duration.
- **Audio clocks and capture** — on confirmed wiring, compare data
  directions, MCLK, BCLK and WS with the [programmed rates](audio-clocks.md#what-the-guests-selected).
  Compare the active slots on the wire with the raw receive buffer for
  both 16- and 32-bit slots. Stimulate each microphone opening separately
  to check channel mapping, polarity and analogue gain steps. With the
  microphones quiet, play a distinct signal and compare ADC slots with
  DAC reference insertion disabled and enabled.
- **Audio output** — use a stereo pattern with left-only, right-only,
  in-phase and opposite-phase samples. Record I²S, check each headphone
  channel against its source and compare the speaker output with the
  [expected mono mix](hardware.md#speaker-and-headphones).
  Check GPIO49 shutdown at U11 CTRL and verify CN3 switching. Measure
  attenuation and cancellation before drawing conclusions about loudness.
- **Power** — confirm [R14/R21 and GPIO51](hardware.md#switched-supply-and-adc).
  With battery power and then USB, measure BAT+, VCC_OUT and BAT_ADC
  under known loads. Compare simultaneous [ADC readings](verification.md#adc)
  with the meter to establish offset, gain, noise and clipping. Recheck
  attenuation and calibration support for the installed SDK. Characterise
  charging and current draw separately before estimating battery life.
