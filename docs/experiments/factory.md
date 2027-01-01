# Factory V1.0 on the assembled board

## Factory acceptance

Use these local checks to catch regressions across multiple peripherals
with an unmodified guest. A changed screen or serial message is a clue.
Trace the input, bus traffic and output, then isolate any discrepancy
with a [diagnostic guest](../verification.md#esp-idf-observations) before changing the
board. Keep application-specific expectations in the factory tests.

The [native tests](../../tests/firmware/factory.test.ts) and
[Chrome test](../../tests/browser/factory.test.ts) use the [V1.0 captures](../evidence/README.md).
The [reference reader](../../tests/firmware/references.ts) complements RGB
values and compares two rectangles spanning x = 80–279 and y = 45–109 or
145–214. This excludes the moving arc and small clock.

After `BOOT_FINISHED`, the tests compare the clock and timer screens.
The native test requires two 25-minute samples taken 1,050 virtual ms
apart to agree. **B** increases the setting to 26 and **A** returns it to
25. A burst of **B B A A** must produce 26, 27, 26 and 25 in order. Checking
only the last image would miss two lost turns in opposite directions.

The native trace checks all seven pulse requests, the RGB565 frame sequence,
haptic and codec startup traffic, both touch selections and zero-contact
releases. A swipe may skip sampled points but must follow the submitted
path in order and open the menu.

V1.0 selects haptic library 6, reads feedback register `0x1A`, sets
the LRA bit and selects mode 0. With the [TI reset value](../hardware/feedback.md#haptic-driver)
it read `0x36` and wrote `0xB6`. The original zero-filled fixture gave
`0x00` and `0x80`. This checks startup only.

The 27-minute digest came from a visually checked sequence with turns
400 ms apart. The menu digest covers three icon rectangles from a separate
successful swipe. Preserve the original captures. For new references,
record the firmware identity, inputs and independent observations.

### Factory PSRAM

The [S31 default][psram] explains the 16 MB reported in the original
[boot log](../evidence/boot-excerpt.txt). To test the alternatives in the
[board sources](../hardware.md#reconciling-the-sources), use a fresh copy
of the same V1.0 image and the blank read-only card in slot 0 for each
[native run](../verification.md#native-control). Vary only `--psram-size` in the order
`16M`, `8M`, `32M`, `16M`. Capture the clock 1,300 virtual ms after
`BOOT_FINISHED`, send `part dial input b` and capture the timer 500 ms later.

On Apple Silicon with esp-emu 1.7.0, all four boots reported the requested
size and `SPI SRAM memory test OK`. The [reference regions](../../tests/firmware/references.ts)
matched `clock.png` and `start.png` (25 minutes) byte for byte each time.

**Playback and replay.** Run `npm run factory:media` locally with the
same V1.0 image. The [test](../../tests/firmware/media.test.ts) uses a fresh
[WAV card](#factory-music-playback) for each size. After the first **B**
turn and the `Playing` message, wait 3,300 virtual ms. Turn **B** three
more times, waiting 3,300 ms after each. Swipe up, select the clock at
(180, 40) and turn **B** again.

In separate captures in the same 16, 8, 32, 16 MiB order as above, the
first turn played only part of the 98,304-frame track, then the I²S
stream carried zeros. The second turn continued at the next sample.
The third produced a second `Playing` message and restarted at frame
zero. The fourth finished the replay. These are observed active frame
counts, grouped by dial pulse. The test allows the split point to vary.

| PSRAM | Boot cache (KB) | Boot `Used psram` | Turns 1 + 2 | Turns 3 + 4 |
| ---: | ---: | ---: | ---: | ---: |
| 8 MiB | 716 | 7844928 | 60,160 + 38,144 | 59,136 + 39,168 |
| 16 MiB | 3072 | 10257472 | 60,160 + 38,144 | 59,136 + 39,168 |
| 32 MiB | 3072 | 10257472 | 59,136 + 39,168 | 59,136 + 39,168 |

At 16 MiB, waiting 5,800 ms without a second turn still gave only
60,160 active frames. In a separate two-turn comparison, the raw I²S
recorder matched all 749,568 frames of the codec trace, including silence.
Both full 16 MiB runs produced byte-identical mono WAVs.

At every size the two passes matched the source PCM in order and the
[speaker mix](../hardware/audio.md#speaker-and-headphones) matched sample by sample.
Only stereo zeros delimit silence because opposite channels cancel in mono.
Flipping the low bit of the last left sample on the card failed at I²S
frame 98,303 with unchanged expectations. Restoring the card passed.

The returned-menu digest uses the same three icon regions as the clock
swipe. Visual inspection at 16 MiB showed the music selection and an
unselected clock. The side icons matched the original menu. All four
captures agreed and the next turn produced the original 25-minute timer
region. No allocation failure appeared in serial output. The card lacked
the optional font and MJPEG assets. Boot counters cannot establish peak
memory demand, installed capacity or the cause of the playback pauses.

### Factory playback pause

**I²S kept delivering 256-frame buffers at 44.1 kHz during silence.**
Both channels contained zeros. When playback resumed, the first active
frame matched the next source frame. Check timing and content separately.
Run `npm run factory:pause` locally after the [factory setup](#factory-psram).
The [probe](../../tests/firmware/pause.test.ts) boots a fresh 16 MiB session
per case. It uses the [same music selection](#factory-music-playback)
and observes 5,300 virtual ms after the first `Playing` message.
It checks for a partial track, uninterrupted completion or completion
in two bursts as appropriate, allowing the exact split to vary.

**Timing.** Keep the 98,304-frame card fixed. Immediately after the
serial wait, schedule `part dial input b after MS` or omit it. Each
run printed `Playing` once. The first 60,160 frames matched the track.
All continuations started at frame 60,160 with the expected mono mix.

| Second B after `Playing` | I²S at second pulse | Additional active frames |
| --- | --- | ---: |
| None | — | 0 |
| 500 or 1,000 ms | Active | 0 |
| 1,050 ms | Active | 38,144 |
| 2,500 ms | Silent | 38,144 |

Advancing just the 1,050 ms pulse by 50 ms gave only the first burst
of 60,160 frames. Restoring the delay passed. This brackets
the change for these inputs without assuming a universal cutoff.

On Apple Silicon with esp-emu 1.7.0, [`part clock`][pause-clock] read
5,989 ms before B and 7,089 ms after the serial wait in the 1,050 ms
case. The guest log used a different clock (`I (7269)`). The
[GPIO2 waveforms][pause-drive] started at 5,989.912 and 8,139.912 ms,
each requesting 75 ms low. These are scheduled edges. They do not count
guest callbacks. Relative to the first B, the first and last active
buffers ended at +1,109.81 and +2,468.13 ms. Audio resumed at +3,263.39 ms
in the 1,050 ms case and +4,714.59 ms in the 2,500 ms case (first buffer end).

**Length.** Keep one B pulse and change only the number of 1,024-frame
blocks. The 59,392-frame file finished. Files of 60,416, 98,304 and
163,840 frames each yielded the same 60,160-frame prefix. In a separate
8,000 ms window with the longest file, a second B at +2,500 ms after
`Playing` added 59,392 frames. Adding a third at +5,000 ms finished the
remaining 44,288. Moving just the first B 700 ms later on the original
card changed the prefix to 59,136 frames. The split is not a fixed file
offset or a reliable measure of buffer capacity.

**Continuity.** Across the eight main runs the [I²S buffer end times][pause-i2s]
were 5.804–5.806 ms apart for 256 frames, including during silence.
Both media suites allow one frame of timing error per buffer. Shifting
timestamps by 50 ms after the first active buffer passed the old PCM
comparison and failed the timing check. Restoring the timestamps passed.

As a separate control, changing only the WAV sample rate and byte rate
gave 44,800 active frames at 32 kHz and 62,208 at 48 kHz (1.40 and
1.30 seconds). The guest reconfigured I²S. Only the bus comparison
applies here because `--part-wav` warned that it omitted samples after
the rate changed. Use the I²S trace to check continuity across a rate
change.

### Factory player controls

Run `npm run factory:player` locally to check that touch and GPIO inputs
lead to the expected display pixels, SD file selection, stereo I²S data
and mono output in one session. Compare the audio with the generated
PCM even when the screen and serial log agree.

The [test](../../tests/firmware/player.test.ts) uses V1.0, 16 MiB PSRAM
and a fresh read-only card. `HALF.WAV` contains half the amplitude of
each `TEST.WAV` sample. Each file has 98,304 frames at 44.1 kHz.

1. The title was HALF. A centre tap and a single A left it idle.
2. Two B pulses 150 ms apart started HALF after the last pulse. All
   98,304 stereo frames and the corresponding mono samples arrived
   without a break. The [one-file control](#factory-music-playback)
   also finished TEST with the same pair of pulses in a separate run.
3. Swiping from (310, 180) to (50, 180) selected TEST. The same B pair
   played all of TEST. Swiping back selected HALF. With two entries
   either direction can select the other file.

The title digests cover the 100 × 30 RGBA rectangle at (130, 165).
Independent swipe-only captures showed HALF → TEST → HALF without
audio. Each name also matched a separate run with its own serial
`Playing` path and PCM. Swapping only the card payloads preserved the
titles and paths but failed at I²S frame 0 (8000 instead of 4000).
Restoring the payloads passed.

[Separate WAV and MP3 runs](factory-playback.md#factory-repeat-with-wav-and-mp3)
delivered stereo zeros at the expected cadence after the first track.
Every recorded mono sample matched the mix calculated from I²S. These
observations give no reason to change the codec model.

### Factory music playback

Booting to the clock and turning the dial once yielded 82,176 silent
frames in the original recording. For nonzero output, open the music
player with a track on the card.

With the [local V1.0 image](../evidence/README.md#source-identity), run
`node --test --test-name-pattern 'factory WAV' tests/firmware/factory.test.ts`.
The [fixture](../../tests/firmware/music.ts) puts a generated stereo PCM file
in `/MUSIC/TEST.WAV` on a temporary copy of the blank FAT16 card. The
emulator mounts it read-only in slot 0. The installed card stays blank.

GUITION’s [ZIP demo][music-zip] (`demo/main/music/music.c`) looks for WAV
and MP3 files in `/sdcard/music` and starts a random track. In V1.0,
swipe up from the clock, tap the music
note at (278, 80) for 143 ms, wait 1,900 ms after release and turn **B**
once. The screen showed TEST and serial reported `DAC: Playing : /music/TEST.WAV`.
The test waits for that message and records another 500 virtual ms.
It requires at least 400 ms of active samples to allow for buffering.
The in-phase magnitude starts at 4000 and increases by 100 per 1024-frame
block so a skipped or repeated block changes both comparisons.

Separate runs with the original repeating block recorded the I²S trace
and mono WAV until 1,700 ms after the scheduled turn. The no-turn control
used the same observation window.

| Input | Guest observation | Nonzero stereo frames | Nonzero mono samples |
| --- | --- | ---: | ---: |
| Blank card, turn B | Missing /music directory | 0 | 0 |
| Test card, no turn | One file found | 0 | 0 |
| Test card, turn B | Playing TEST.WAV | 26,112 | 19,584 |

The last run began with 287,232 silent frames. All subsequent stereo
frames matched the input file from its first sample. A separate run with
`--i2s-instance 1 --i2s-wav raw.wav` matched all 313,344 frames byte for
byte. Use separate runs because the raw recorder takes the transmitter
away from the codec. The test checks samples independently of boot latency.

**Codec and amplifier.** V1.0 configured 44.1 kHz, 16-bit stereo in both
directions and reported volume 70. Before transmission, it set 0x40 to
0x60 (unmuted) and 0x44 to zero (no mixing). Register 0x43 held 0x50.
Bit 6 makes DAC2 use DAC1’s 0x46 value of 0xA8 even though 0x47 held
0xBF. That is 23 half-dB steps below unity, or −11.5 dB on both channels
([ES8389 registers](../hardware/audio.md#codec-controls), pp. 26–28). GPIO49 went
low then high. Neither the codec settings nor GPIO49 changed during playback.

A [high trace level][gpio-level] can also mean a released pad. In a longer
run, GDB read GPIO_OUT1 = `0x00020c00`, GPIO_ENABLE1 = `0x20037c00` and
GPIO_FUNC49_OUT_SEL_CFG = `0x100` after the playback message. Bit 17 in
both [upper GPIO registers][gpio-bank] and [selector 256][gpio-route]
confirm an enabled high GPIO output in the emulator.

**Speaker.** The [empty-jack model](../hardware/audio.md#speaker-and-headphones)
averages the two attenuated channels. In the first block each pair below
lasts 128 frames and the pattern repeats with polarity reversed.
Ignoring the volume link changed
the first right-only output from −532 to −2000 at frame 128. Restoring
the link passed the same test. These are digital counts before any
physical amplifier gain or filtering.

| Left | Right | Mono |
| ---: | ---: | ---: |
| 8000 | 0 | 1064 |
| 0 | −4000 | −532 |
| 2000 | −2000 | 0 |
| 4000 | 4000 | 1064 |

[psram]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/CLI.md#psram-size
[pause-clock]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/HOST-INTERFACES.md#host-control-channel
[pause-drive]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1437-L1450
[pause-i2s]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1110-L1123
[music-zip]: https://pan.jczn1688.com/directlink/1/HMI%20display/JC3636F318_knob_EN.zip
[gpio-level]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L273-L298
[gpio-bank]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/gpio_reg.h#L83-L248
[gpio-route]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/gpio_reg.h#L18299-L18322
