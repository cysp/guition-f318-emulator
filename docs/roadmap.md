# Next experiments

## Before hardware arrives

### Priority order

1. **Check the [audio clock configurations](hardware.md#audio-wiring)
   in GUITION's ZIP examples.** Run the standalone ES8389 example
   before enabling the demo player. Compare GPIO44–49, codec 0x02,
   sample rate and slot width with [factory and BSP readback](verification.md#guest-pad-readback).
   Use distinct input tones and compare raw I²S with codec output.
   In a disposable diagnostic vary only the codec clock source, then
   only MCLK routing. Identify which impossible clock combinations
   still pass before proposing any validation. Keep these runs virtual.
2. **Check what [touch](hardware.md#touch) firmware actually requires.**
   Compare GUITION's CST816 driver and V1.0 with the same press, move
   and release. Change only the simulated chip ID, then separately vary
   INT duration and scan phase. Check I²C reads and resulting pixels.
   Distinguish a rejected ID from a missed interrupt or a polling path.
3. **Check [SD pin ownership](verification.md#does-the-card-require-a-routed-clock)
   across teardown.** Inspect the ESP-IDF release path. Read the dedicated
   selector and GPIO24 configuration before init, after deinit and after
   reclaiming CLK as GPIO. Compare slot 0, slot 1 and no card. A CRC can
   pass with CLK disconnected. Require a separate GPIO observation before
   claiming that the pad is available for another peripheral.
4. **Check whether [factory repeat mode](verification.md#factory-player-controls)
   depends on the audio format.** Keep list repeat and the same dial
   sequence. Compare two short generated MP3s with the WAV control.
   Verify each file alone before testing for a transition. Require
   the second path and its distinct audio without further input.

### Revisit when prerequisites change

**Retest [Rust controller chip select](display.md#rust-chip-select-and-data-direction)
when esp-hal or esp-emu changes.** Compare the stock controller CS0
configuration with GPIO-driven CS. Require the same transfers and pixels.

**Retest [GUITION recording](guition.md#recording) when the codec
configuration changes.** Verify slot packing and the selected microphone
with distinct tones before extending the 16-bit stereo model. Require
five seconds of the expected input and a matching replay.

**Retest Rust GPIO dispatch when upstream changes.** Check the
[S31 interrupt matrix](verification.md#rust-interrupt-control) with
unmodified firmware. Keep the timeout control until the handler runs
and the guest answers the next UART challenge without intervention.

**Retest [factory LED DMA](verification.md#ws2812-ring) when supported.**
Keep the non-DMA guest as a control. Require decoded frames and compare
the colour order with a known DMA payload before claiming ring support.

Use a [separate native session](debugging.md) for source-level debugging.
Before adding viewer controls, define how to pause command submission,
handle outstanding input and recover control after a halt. A timed-out
turn can still reach the guest on resume.

## When the board arrives

Record the PCB revision, firmware identity and measurement conditions.
Confirm flash and PSRAM capacities. Apply the same stimuli to the emulator
and the board, state the tolerances and keep physical measurements separate
from the [emulator captures](evidence/README.md).

- **USB** — verify [both data pairs](hardware.md#usb-c-orientation)
  by continuity. Record plug orientation, HID setting and enumeration
  with the same data cable both ways. Check serial replies with a
  hardware-safe USB Serial/JTAG echo guest. Only after resolving the
  [audio wiring](hardware.md#audio-wiring), compare file transfer
  enumeration in the factory application.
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
  Check continuity from CARD1 to GPIO20–25 before driving the bus.
  Record CTYPE, the dedicated selector and both groups' mux settings.
  With a known card, record CLK, CMD and D0–D3 during a four-bit read,
  compare the sector CRC and repeat without the card. A timeout alone
  cannot distinguish a missing card from the wrong slot. Check whether
  CARD1 pin 9 is unconnected and [replace the idle card](verification.md#replace-a-card-between-reads)
  with one carrying different data. Measure recovery time and verify
  the new CRC and a subsequent serial reply without rebooting.
- **Input** — measure dial direction, contact polarity, pulse width and
  bounce. Compare GPIO2 polling and interrupt dispatch with ESP-IDF and
  [esp-hal](verification.md#rust-interrupt-control), including a UART
  response after the interrupt. Confirm the touch controller's 7-bit
  address and ID, coordinates, interrupt timing and release.
- **Light sleep** — compare [timer and GPIO2 wake](verification.md#light-sleep)
  with the actual dial pulse widths. Measure sleep current, wake latency
  and contact bounce. Record the wake mask, release and next UART reply.
- **WS2812** — compare [predicted LED positions](hardware.md#ring-placement)
  with a one-LED chase, then check [ring order and colour](verification.md#ws2812-ring).
  Measure data pulses and reset low time on GPIO61 with non-DMA RMT and
  factory V1.0 separately. Check the shared BOOT line across reset.
- **DRV2605L** — confirm U13, actuator type and feedback register at power-up.
  Capture [GO on I²C](verification.md#drv2605l) for waits, individual LRA
  effects, cancellation and retrigger. Compare GO timing with actual motion
  before replacing the model’s nominal effect duration.
- **Audio** — check [GPIO45, GPIO47, GPIO48, R22 and LRCK continuity](hardware.md#audio-wiring)
  before booting an image that drives I²S, including V1.0. Measure clocks
  and data directions on a confirmed configuration. Stimulate each
  microphone opening separately to check channel mapping, polarity and
  analogue gain steps. Check BCLK, WS and the active recording slots
  against the [GUITION format request](guition.md#recording).
  Replay the [factory WAV test](verification.md#factory-music-playback)
  at volume 70. Record dial edges and I²S through the
  [pause and replay sequence](verification.md#factory-psram). Compare
  one turn with [closely spaced B pulses](verification.md#factory-player-controls),
  a [second turn during audio](verification.md#factory-playback-pause)
  and another after silence. Record the physical direction, contact
  count per revolution and last active sample in each case. Check
  horizontal swipes and list repeat on the same two-file card.
  Check GPIO49 shutdown at U11 CTRL, verify CN3 switching
  and compare the two headphone channels with the speaker mix. Measure
  attenuation and cancellation before drawing conclusions about loudness.
- **Power** — confirm [R14/R21 and GPIO51](hardware.md#switched-supply-and-adc).
  With battery power and then USB, measure BAT+, VCC_OUT and BAT_ADC
  under known loads. Compare simultaneous [ADC readings](verification.md#adc)
  with the meter to establish offset, gain, noise and clipping. Recheck
  attenuation and calibration support for the installed SDK. Characterise
  charging and current draw separately before estimating battery life.
