# Next experiments

## Before hardware arrives

### Next experiment — drive the display and read touch from Rust

The [Rust polling guest](../firmware/esp-hal/src/bin/poll.rs) exercises
GPIO and UART. Only the ESP-IDF guest currently exercises the display
and touch in public tests. Start with blocking esp-hal transfers so the
experiment can run without a [GPIO interrupt handler](verification.md#rust-interrupt-control).

1. Write the [red and green pixel pair](display.md#independent-checks)
   over SPI2 with a single-line header and quad data. Compare command
   phases, the guest’s pad configuration and exact pixels. Move only CS
   off GPIO13, require the pixels to disappear, then restore it. A D0
   report alone is [ambiguous](display.md#spi-routing).
2. Poll the touch ID and a press, move and release over I²C. Compare
   the reports with submitted coordinates, draw a marker at the position
   the guest read and answer a fresh UART challenge. Move only SDA for
   the negative control. Keep the SPI check runnable if I²C fails.

Use the same assembled board throughout. Keep the public test small
enough for [hosted verification](verification.md#hosted-ci).

### Follow-up experiments in priority order

1. **Run GUITION’s [board test][board-test] unchanged.** Record the first
   build, startup or peripheral failure with the published F318 settings.
   Compare generated settings and bus traffic with the [source discrepancies](hardware.md#reconciling-the-sources).
   Check touch address representation, SD slot, audio data direction
   and ADC attenuation separately. Change one setting per comparison in
   a disposable build. Keep the original as the control and the board fixed.
2. **Check flash isolation across resets.** Run ESP-IDF’s [NVS blob example][nvs]
   in two [sessions](architecture.md#session-lifetime). It appends an array
   entry on boot. Look for one entry initially, two after chip reset and
   one after restart. Verify the other session and original image are
   unchanged. The existing ring counters only establish peripheral lifetime.
3. **Test card replacement and recovery.** Extend the [slot 0 read](verification.md#sdmmc)
   to run again on command. [Eject][sd] the card, check for an error and
   a serial reply, then insert a different read-only image. Reinitialise
   and require the second image’s CRC at the same sectors. This detects
   stale reads that a reboot with the same card would hide.
4. **Check light sleep and wake.** Start with the [ESP-IDF example][sleep]
   and a timer. Add GPIO2 low as a wake source, compare dial B with dial A
   and require the wake cause, release and a subsequent UART0 response.
   [S31 wake support][wake] varies by source. Compare virtual sleep
   durations and leave current measurements for hardware.
5. **Check factory media playback at different memory sizes.** Repeat the
   [factory playback](verification.md#factory-music-playback) at the
   [three PSRAM sizes](verification.md#factory-psram) through track end,
   replay and return to the menu. Check sample continuity, allocation
   errors and the next input. Keep factory assets and captures local.

### Revisit when prerequisites change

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

[board-test]: https://github.com/Guition-JC/Guition/tree/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test
[nvs]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/examples/storage/nvs/nvs_rw_blob/main/nvs_blob_example_main.c#L83-L130
[sd]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/HOST-INTERFACES.md#host-control-channel
[sleep]: https://github.com/espressif/esp-idf/tree/fff9895c82d744c7237be8847347bdd1b07c6643/examples/system/light_sleep
[wake]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/FEATURES.md#L132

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
  analogue gain steps. Replay the [factory WAV test](verification.md#factory-music-playback)
  at volume 70. Check GPIO49 shutdown at U11 CTRL, verify CN3 switching
  and compare the two headphone channels with the speaker mix. Measure
  attenuation and cancellation before drawing conclusions about loudness.
- **Power** — confirm [R14/R21 and GPIO51](hardware.md#switched-supply-and-adc).
  With battery power and then USB, measure BAT+, VCC_OUT and BAT_ADC
  under known loads. Compare simultaneous [ADC readings](verification.md#adc)
  with the meter to establish offset, gain, noise and clipping. Recheck
  attenuation and calibration support for the installed SDK. Characterise
  charging and current draw separately before estimating battery life.
