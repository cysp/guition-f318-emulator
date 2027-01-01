# Next experiments

## Before hardware arrives

1. **Test source-level debugging.** Use a merged image built outside this
   repository and its matching ELF file. With upstream tools, stop at a
   breakpoint, inspect a peripheral operation, continue and restart. Record
   what happens to host deadlines during a halt before adding debugger
   controls to the viewer.
2. **Retest Rust GPIO dispatch when upstream changes.** Check the
   [S31 interrupt matrix](verification.md#rust-interrupt-control) with
   unmodified firmware. Keep the timeout control until the handler runs
   and the guest answers the next UART challenge without intervention.

Add small, public diagnostic programs as individual drivers need them.

| Peripheral | Evidence to collect |
| --- | --- |
| WS2812 | Latch twelve distinct GRB values without DMA. Test the factory firmware’s RMT DMA request separately. |
| DRV2605L | Check mode, library, sequence, GO completion and cancellation over I²C using virtual time. |
| ADC | Compare firmware readings with known input voltages. Distinguish rail voltage from estimates of battery charge. |
| ES8389 | Supply independent microphone and playback signals. Check mute, gain, amplifier control, channel duplication and cancellation. |

## When the board arrives

Record the PCB revision, firmware identity and measurement conditions.
Confirm flash and PSRAM capacities. Apply the same stimuli to the emulator
and the board, state the tolerances and keep physical measurements separate
from the [emulator captures](evidence/README.md).

- **Display** — check [SPI2 D on GPIO11 and GPIO14](display.md#spi-routing)
  before and after touch bus setup with a hardware-safe guest. Use an
  asymmetric colour pattern to check orientation, row
  offset and inversion. Measure backlight and TE timing.
- **SDMMC** — confirm [slot 0 wiring](hardware.md#reconciling-the-sources)
  and observe activity on all four data lines during a known read.
- **Input** — measure contact polarity, pulse width and bounce. Check touch
  coordinates, interrupt timing and release.
- **Audio** — resolve [GPIO45, GPIO47 and R22](hardware.md#audio-wiring)
  before driving the audio interface. Check both microphone openings,
  headphone insertion and the speaker’s mono mix.
- **Power** — measure the switched supply and charger before estimating
  battery life.
