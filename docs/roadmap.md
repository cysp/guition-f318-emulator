# F318 hardware fidelity roadmap

The goal is one virtual F318 that runs unmodified ESP32-S31 firmware
across frameworks. Prioritise discrepancies that can change what a guest
reads from a peripheral or what the board does with a guest's output.

Start with [board coverage and uncertainties](hardware.md), then
[predict and test a difference](verification.md#reproduce-a-result).
Keep one board for every framework. A firmware decision belongs in the
guest. Promote a dependency if it blocks a higher priority or breaks
ordinary unmodified firmware.

## Ready now

### Display and input

Start with touch configuration. The [separate reset probe](experiments/display.md#separate-resets)
provides a control for touch recovery, shared bus access and retained
display pixels.

1. **Touch.** Compare [register descriptions](hardware/inputs.md#touch).
   Vary 0xED, 0xEE and 0xFA independently. Check ACK, readback, pulse
   width, coherent split reads and [short taps](experiments/touch.md#short-taps)
   with polling and IRQs. Identify variant-specific sleep and gesture
   controls before assigning semantics.
2. **Physical controls.** Trace EC1, EC2, BOOT and SW3 across assemblies.
   Sweep contact widths, spacing, reversals and overlaps in virtual time.
   Compare GPIO edges and [decoder counts](experiments/input.md#comparing-the-decoders)
   separately from [interactive scheduling](architecture.md#timing-and-ownership).
3. **Timing and visibility.** Compare TE modes and scanline settings,
   sleep delays, blanking and PWM handover. Log requested pulses,
   guest edge timestamps and retained pixels. Separate polling jitter
   from the controller's programmed period.
4. **More display commands.** Start with vertical scrolling (33h and
   37h). Use fixed bands and a wrapped row marker with areas totalling
   390 lines (Sitronix pp. 178, 185–186). Compare RDDIM and the visible
   rows while retaining RAM. Then test RAMRD and RAMRDC against known
   [mixed-format pixels](experiments/display.md#pixel-formats) and the
   [read transport](experiments/display.md#register-readback). Defer
   partial display until its controls are established. Page 164 calls
   12h NOROFF and describes idle settings. Check the controller variant
   before assigning it a partial area. Promote other reads or page keys
   if a guest depends on them.

### Board dependencies and lower priorities

1. **Reset and wake.** Capture the first state before [guest reinitialisation](hardware.md#reset-domains).
   Compare chip reset, software restart, timer and GPIO wake. Check
   wake mask, release and UART. Keep process restart as a separate control.
   As soon as the isolated controls and wake probe are available, run
   [combined interaction](#needs-prior-investigation) before continuing
   down this list.
2. **Routing.** Compare SPI, GPIO and I²C registration with [pad readback](verification.md#guest-pad-readback)
   and negative wiring controls. Localise missing edges or transactions
   before changing a part.
3. **BOOT, ring and haptics.** Probe GPIO61 wake and release with DIN idle.
   Keep strapping separate. Compare twelve and thirteen GRB triples with
   a valid reset gap, then [release the RMT channel](experiments/power-and-feedback.md#ws2812-ring).
   Check exported state and visible LEDs. Compare haptic GO cancellation
   with touch traffic on the shared bus.
4. **Memory and connectors.** Compare [flash isolation](experiments/storage.md#flash-isolation)
   and [PSRAM variants](experiments/factory.md#factory-psram) under load.
   Separate card presence, slot selection and clock ownership. Identify
   which USB controller a guest uses before interpreting console failure.
5. **Power.** Compare [rail sense](hardware/feedback.md#switched-supply-and-adc)
   across SDK changes with known inputs and saturation recovery.
   Keep charger state separate from voltage.
6. **Audio.** Isolate packed RX alignment across format changes before
   ADC OSR volume. On Apple Silicon with esp-emu 1.7.0, sending
   [A](experiments/audio.md#capture-in-32-bit-slots) after the temporary
   [late GPIO9 setup](experiments/display.md#d3-and-touch-setup) gave
   CRC32 `29e303c9` in all three 24/24 reads. This matches a four-byte
   offset before the expected tone cycle, outside whole stereo frames.
   The original guest gave `004f601b`. Compare part packets with guest
   bytes across the 16-to-24 transition before attributing the shift.

With [ADC polarity verified in emulation](experiments/audio.md#adc-output-polarity),
check the shared ADC OSR volume at 0x26 ([Everest Rev 1.0][codec], p. 23).
The [model](../parts/init_stub/src/es8389.rs) applies only 0x27 and
0x28. The ZIP ES8389 driver writes 0xBF at startup and selects values
including 0xB7 from its clock table. Trace V1.0 and the ZIP microphone
example, then vary 0x26 alone at fixed clocks and with independent
channel gains. Distinguish level changes from compensation for the
oversampling ratio before applying another gain to synthetic inputs.

[codec]: https://atta.szlcsc.com/upload/public/pdf/source/20250902/D83DF6C36B2B03B18C523F480A71BD56.pdf#page=23

## Needs prior investigation

- **Combined interaction.** After the isolated input, display and wake
  controls, replay redraws during held touch and dial bursts across reset
  and sleep. Compare ordered reports, pixels, release and the next reply.
- **Reference insertion.** [Duplex alignment](experiments/audio-clocks.md#adc-reference-and-tdm-slots)
  requires a way to align DAC data with already queued input and evidence
  of the applicable slot layout.

## Needs upstream capability

Retest in this order when the relevant emulator or HAL changes.

**Retest [Rust controller chip select](experiments/display.md#rust-chip-select-and-data-direction)
when esp-hal or esp-emu changes.** Compare the stock controller CS0
configuration with GPIO-driven CS. Require the same transfers and pixels.

**Retest Rust GPIO dispatch when upstream changes.** Check the
[S31 interrupt matrix](experiments/input.md#rust-interrupt-control) with
unmodified firmware. Keep the timeout control until the handler runs
and the guest answers the next UART challenge without intervention.

**Retest [RMT transmit DMA](experiments/power-and-feedback.md#ws2812-ring) when esp-emu
supports it.** Send the same twelve distinct GRB values with and without
DMA. Compare the decoded frame count, LED order and every colour.

**Retest [TDM receive masks](experiments/audio.md#tdm-receive-masks).**
Compare packed selected pairs with zero-filled frames.

## Needs physical hardware

Follow the [measurement plan](measurements.md) in order. Establish board
identity and safe wiring first, then resolve display orientation and
optics, input mechanics, controller variants and combined timing before
the remaining peripheral checks.

## Closing an investigation

Record the conclusion in the hardware topic and the reproducible result
in the experiment record. Remove completed work from this list. A result
may confirm existing behaviour, verify a correction, justify retaining a
model assumption or identify missing evidence. For blocked work record
the smallest reproducer and what would allow a decision.
