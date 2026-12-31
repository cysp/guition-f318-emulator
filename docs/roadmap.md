# Next experiments

## Before hardware arrives

1. **Isolate the SPI routing discrepancy.** The diagnostic configures
   [D0 on GPIO14](display.md#interpreting-part-state), but the trace reports
   GPIO11. Compare the guest GPIO matrix, the part’s declared pins and the
   reported lines with I²C disabled, then enabled. Change one pin at a time.
   Before rejecting mismatched transfers, show that a known-good setup
   works, a deliberate miswire fails and restoring the wiring restores the
   original result.
2. **Investigate the Rust interrupt failure.** Compare the GPIO interrupt
   latch, handler dispatch and UART responses with the polling and ESP-IDF
   results. Replace the [expected timeout](verification.md#rust-interrupt-control)
   only after observing the handler run and the guest answer the next
   serial challenge.
3. **Test source-level debugging.** Use a merged image built outside this
   repository and its matching ELF file. With upstream tools, stop at a
   breakpoint, inspect a peripheral operation, continue and restart. Record
   what happens to host deadlines during a halt before adding debugger
   controls to the viewer.

Add small, public diagnostic programs as individual drivers need them.

| Peripheral | Evidence to collect |
| --- | --- |
| SDMMC | Read known bytes over the four-bit bus in slot 0, then repeat without a card. Keep the default card blank and read-only. |
| WS2812 | Latch twelve distinct GRB values without DMA. Test the factory firmware’s RMT DMA request separately. |
| DRV2605L | Check mode, library, sequence, GO completion and cancellation over I²C using virtual time. |
| ADC | Compare firmware readings with known input voltages. Distinguish rail voltage from estimates of battery charge. |
| ES8389 | Supply independent microphone and playback signals. Check mute, gain, amplifier control, channel duplication and cancellation. |

## When the board arrives

Record the PCB revision, firmware identity and measurement conditions.
Confirm flash and PSRAM capacities. Apply the same stimuli to the emulator
and the board, state the tolerances and keep physical measurements separate
from the [emulator captures](evidence/README.md).

- **Display** — use an asymmetric colour pattern to check orientation, row
  offset and inversion. Measure backlight and TE timing.
- **Input** — measure contact polarity, pulse width and bounce. Check touch
  coordinates, interrupt timing and release.
- **Audio** — resolve [GPIO45, GPIO47 and R22](hardware.md#audio-wiring)
  before driving the audio interface. Check both microphone openings,
  headphone insertion and the speaker’s mono mix.
- **Power** — measure the switched supply and charger before estimating
  battery life.
