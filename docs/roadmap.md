# Next experiments

## Before hardware arrives

### Next experiment

**Check how microphone samples reach the guest in 32-bit I²S slots.**
The [ES8389 diagnostic](verification.md#es8389) receives distinct tones
in two 16-bit slots. The [GUITION recording probe](guition.md#recording)
requested two 32-bit slots and received silence. The [codec model](../parts/init_stub/src/es8389.rs)
currently accepts only two 16-bit containers.

In emulation, keep the 16 kHz diagnostic and its two tones as a control.
Vary slot width separately from sample width. Compare the receive
registers, esp-emu's `I2sFormat`, the part's `I2sIn` messages and the
guest's DMA buffer. In a separate run supply a known stereo pattern
directly through `I2sIn` to isolate channel order and alignment from
codec behaviour. Keep [DAC reference insertion](audio-clocks.md#what-the-guests-selected)
off. Establish which formats reach the guest intact before changing
the model.

### Revisit when prerequisites change

**Keep factory playback as an integration check.** In the
[WAV and MP3 comparison](verification.md#factory-repeat-with-wav-and-mp3),
both tracks played on request. Neither playlist advanced automatically
during the observation window. I²S kept its cadence through silence.
Investigate a playback failure further if a peripheral shows a discrepancy,
such as an SD read error, a gap in I²S frames or a mismatch between
the stereo samples and the expected mono mix. Reproduce that discrepancy
with a focused diagnostic before changing the board model.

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
  Measure data pulses and reset low time on GPIO61 with non-DMA RMT and
  factory V1.0 separately. Check the shared BOOT line across reset.
- **DRV2605L** — confirm U13, actuator type and feedback register at power-up.
  Capture [GO on I²C](verification.md#drv2605l) for waits, individual LRA
  effects, cancellation and retrigger. Compare GO timing with actual motion
  before replacing the model’s nominal effect duration.
- **Audio** — check [GPIO45, GPIO47, GPIO48, R22 and LRCK continuity](hardware.md#audio-wiring)
  before booting an image that drives I²S, including V1.0. Measure clocks
  and data directions on a confirmed configuration. Compare with the
  [programmed rates](audio-clocks.md#what-the-guests-selected). Check
  whether the V1.0 ADC stream includes a DAC reference by playing a
  distinct signal with the microphones quiet. Stimulate each
  microphone opening separately to check channel mapping, polarity and
  analogue gain steps. Check BCLK, WS and the active recording slots
  against the [GUITION format request](guition.md#recording).
  Use a known stereo pattern with left-only, right-only, in-phase and
  opposite-phase samples. Record I²S and compare both headphone channels
  with the [expected mono mix](hardware.md#speaker-and-headphones).
  Check GPIO49 shutdown at U11 CTRL and verify CN3 switching. Measure
  attenuation and cancellation before drawing conclusions about loudness.
- **Power** — confirm [R14/R21 and GPIO51](hardware.md#switched-supply-and-adc).
  With battery power and then USB, measure BAT+, VCC_OUT and BAT_ADC
  under known loads. Compare simultaneous [ADC readings](verification.md#adc)
  with the meter to establish offset, gain, noise and clipping. Recheck
  attenuation and calibration support for the installed SDK. Characterise
  charging and current draw separately before estimating battery life.
