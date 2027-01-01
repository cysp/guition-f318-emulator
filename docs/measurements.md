# Physical measurement plan

## Identify the assembly

Before comparing [virtual behaviour](hardware.md) with a board, record
product markings, photos and revision of the core, base and audio assembly
separately. Match each connector, fitted link and switch to a named sheet.
Record controller and flash markings where visible. Unknown population
stays open even when the firmware boots.

## Unpowered inspection

**Start with power off.** Record the PCB revision and check
[GPIO45, GPIO47, GPIO48, R22 and LRCK continuity](hardware/audio.md#audio-wiring)
before booting firmware that drives I²S, including V1.0. Check USB and
SD continuity before exercising those interfaces.

Check FPC2, the dial pull-ups and possible alternate drivers on the
display, touch, BOOT and card nets. Trace both switch commons and identify
which contacts the mechanism operates. Establish where to observe each
signal and what can safely drive it. Defer any unresolved path.

## Power and boot

Distinguish SW3, EN and a guest restart. Observe VCC_OUT, main and codec
supplies and GPIO7 relative to reset. Record the boot mode, strap readback
and reset reason with BOOT released before investigating a held button.
Keep the LED output inactive during button tests.

Confirm flash and PSRAM capacities. Record the firmware identity and
measurement conditions. Apply the same stimuli to the emulator and the
board, state the tolerances and keep physical measurements separate from
the [emulator captures](evidence/README.md).

Use a hardware-safe build with the intended power and panel sequence.
The emulator diagnostics omit steps. For each trial retain the stimulus,
pin or bus trace, guest log and corresponding output with a shared time
reference. Record measurement resolution and uncertainty. Where a signal
cannot be observed, record the gap rather than inferring it from a pixel.

## Display and controls

- **Display** — check [SPI2 D on GPIO11 and GPIO14](experiments/display.md#spi-routing)
  before and after touch bus setup with a hardware-safe guest. Compare
  [D3 on GPIO17 with touch reset on GPIO9](experiments/guition.md#display-and-touch)
  during quad writes, before and after configuring reset. Probe
  GPIO13 and SCK with controller CS0 alone and with all CS outputs
  enabled internally, routing only CS0 to a pad. Compare the waveforms
  with GPIO-driven CS and verify whether the panel updates. Use an
  asymmetric colour pattern to check orientation, row
  offset and inversion. After the GUITION resolution sequence, write
  distinct horizontal marks near the centre column at rows 0, 29, 30,
  359, 360 and 389. Compare MY clear and set, rewriting the marks after
  each change. Use the [RAM predictions](experiments/display.md#asymmetric-window-probe)
  and account for masking by the circular aperture. Measure backlight
  and TE timing. For a two-pixel window send three distinct colours in
  one RAMWR, then repeat with the third in RAMWRC. Check whether the
  first pixel changes in each case. Repeat the [format probe](experiments/display.md#pixel-formats)
  with enlarged patches, varying blue bit 2 and padding independently.
  Check the next pixel after each CS interruption. For [FASTREAD](hardware/display.md#register-reads)
  observe both D0 and D1 during turnaround with the host releasing
  the lines. Check dummy clocks, reset COLMOD and standard register
  visibility through the documented vendor page sequence.

- **Touch** — identify the fitted controller and firmware revision.
  Record its 7-bit address and ChipID at 0xA7. Capture GPIO8 alongside
  SDA and SCL during press, move, hold and release. Measure polarity,
  pulse width and repetition. Compare the coordinates and report timing
  with [polling and interrupt-driven reads](experiments/touch.md), including short
  taps at different phases. Check whether release generates an interrupt.

- **Input** — measure dial direction, contact closures per revolution,
  polarity, pulse width and bounce. Compare GPIO2 polling and interrupt
  dispatch with ESP-IDF and [esp-hal](experiments/input.md#rust-interrupt-control),
  including a UART response after the interrupt.

## Combined operation and recovery

Hold a contact during repeated quad redraws. Record GPIO8–11, TE and
the first report while resetting the panel and touch separately. Compare
pixels, contact release and a fresh press before and after sleep and EN.
Repeat with dial activity and haptics. Require the guest to answer again.

- **Light sleep** — compare [timer and GPIO2 wake](experiments/power-and-feedback.md#light-sleep)
  with the actual dial pulse widths. Measure sleep current, wake latency
  and contact bounce. Record the wake mask, release and next UART reply.

## Other peripherals

- **WS2812** — compare [predicted LED positions](hardware/feedback.md#ring-placement)
  with a one-LED chase, then check [ring order and colour](experiments/power-and-feedback.md#ws2812-ring).
  Send the same RMT payload with and without DMA. Measure data pulses
  and reset low time on GPIO61. Check the shared BOOT line across reset.
- **DRV2605L** — confirm U13, actuator type and feedback register at power-up.
  Capture [GO on I²C](experiments/power-and-feedback.md#drv2605l) for waits, individual LRA
  effects, cancellation and retrigger. Compare GO timing with actual motion
  before replacing the model’s nominal effect duration.

- **USB** — verify [both data pairs](hardware.md#usb-c-orientation)
  by continuity. With the same data cable both ways, record plug
  orientation and which controller enumerates. Check serial replies
  with a USB Serial/JTAG echo guest and exercise OTG separately.

- **SDMMC** — resolve the [slot 0 vs slot 1 discrepancy](experiments/storage.md#can-the-same-pins-select-either-slot).
  Check continuity from CARD1 to GPIO20–25. Check both GPIO20–25 and
  GPIO35–40 for other drivers before driving either slot.
  Record CTYPE, the dedicated selector and both groups' mux settings.
  With a known card, record CLK, CMD and D0–D3 during a four-bit read,
  compare the sector CRC and repeat without the card. A timeout alone
  cannot distinguish a missing card from the wrong slot. Check whether
  CARD1 pin 9 is unconnected and [replace the idle card](experiments/storage.md#replace-a-card-between-reads)
  with one carrying different data. Measure recovery time and verify
  the new CRC and a subsequent serial reply without rebooting.
  With the card removed,
  [test CLK reuse after teardown](experiments/storage.md#who-controls-clk-after-teardown).
  Compare GPIO24 at CARD1 pin 5 after slot 0 and slot 1 probes, first
  with the selector left as found and then on the generic path. Record
  the actual waveform and verify a later SD read after reinitialisation.

- **Power** — confirm [R14/R21 and GPIO51](hardware/feedback.md#switched-supply-and-adc).
  With battery power and then USB, measure BAT+, VCC_OUT and BAT_ADC
  under known loads. Compare simultaneous [ADC readings](experiments/power-and-feedback.md#adc)
  with the meter to establish offset, gain, noise and clipping. Recheck
  attenuation and calibration support for the installed SDK. Characterise
  charging and current draw separately before estimating battery life.

- **Audio clocks and capture** — on confirmed wiring, compare data
  directions, MCLK, BCLK and WS with the [programmed rates](experiments/audio-clocks.md#what-the-guests-selected).
  Compare the active slots on the wire with the raw receive buffer for
  16-, 24- and 32-bit slots. With a known input word, check which bits
  survive 16-bit capture in 32-bit slots with RX_LEFT_ALIGN set and
  cleared. Stimulate each microphone opening separately
  to check channel mapping, polarity and analogue gain steps. With quiet
  microphones repeat the [duplex comparison](experiments/audio-clocks.md#duplex-comparison)
  at 32 and 64 clocks per frame. Capture both data lines against LRCK,
  vary DAC gain and mute and measure reference position and delay.
- **Audio output** — use a stereo pattern with left-only, right-only,
  in-phase and opposite-phase samples. Record I²S, check each headphone
  channel against its source and compare the speaker output with the
  [expected mono mix](hardware/audio.md#speaker-and-headphones).
  Repeat the [TX width matrix](experiments/audio.md#playback-in-32-bit-slots)
  and compare low-bit changes at fixed gain. Check GPIO49 shutdown at U11 CTRL and verify CN3 switching. Measure
  attenuation and cancellation before drawing conclusions about loudness.
  With separate headphone channels, test [DAC source selection](hardware/audio.md#speaker-and-headphones)
  with unequal digital gains and one input muted to locate the routing
  relative to those controls.
