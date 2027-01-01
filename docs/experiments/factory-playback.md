# Factory V1.0 playback observations

These local emulator runs supplement the [two-WAV integration test](factory.md#factory-player-controls).
They record how one [firmware image](../evidence/README.md#source-identity) responded
to particular inputs. Use the [ES8389 diagnostic](audio.md#es8389)
to check the codec independently of file decoding and player controls.

In these runs **B** means a 75 ms low pulse on GPIO2 and **A** the
same pulse on GPIO3. The [physical dial](../hardware/inputs.md#dial) still
needs measurement.

GUITION’s [F318 booklet][music-zip] (`1-Instructions`, pp. 5–6, §2)
describes rotation to start and left/right swipes to change songs. It
doesn't specify how many contact closures make a rotation. The
[product listing][music-rd] also advertises knob track changes without
identifying the player mode or firmware version. The archive’s ESP-IDF
`demo` and `msc_demo` disable `MUSIC_DEMO` by default. Their
`main/music/music.c` plays one random file when enabled. GUITION’s
[board test][music-bsp] plays a tone or recording. Neither example
defines the V1.0 player controls.

## Dial timing and duration

Repeat the [pause experiment](factory.md#factory-playback-pause)
with the two-file card, starting with one B and timing a second A or B
from `Playing : /music/HALF.WAV`. Across six fresh runs the title
remained HALF at each capture and only one file start was logged.
All began with 60,160 matching frames. A at 500, 1,050 or 2,500 ms
and B at 500 ms gave no further audio within 5.3 seconds. B at 1,050
or 2,500 ms added exactly the remaining 38,144 frames of HALF from
frame 60,160, as in the one-file timing test. The matching samples
distinguish a resumed track from a dial click or a restart.

**Playback duration.** Each row below used the same two 163,840-frame
files and the same input timing except for the number of
[75 ms B pulses](../hardware/inputs.md#dial), 150 ms apart. A single burst of
nonzero stereo frames followed each group.

| B pulses | Consecutive frames from HALF | Track finished |
| ---: | ---: | --- |
| 1 | 60,160 | No |
| 2 | 157,440 | No |
| 3 | 163,840 | Yes |

With a longer generated melody (884,736 frames of quarter-second tones),
three, six and ten pulses produced 254,720, 549,632 and 884,736 matching
frames respectively. Ten played the entire 20.06 seconds without a
gap in the I²S output. These runs do not establish a fixed duration per pulse.
Six A pulses alone gave silence. So did three B followed immediately
by three A.
A centre tap and a 1.5 s centre press while idle gave no audio. A centre
tap or a left swipe during playback in separate runs left the current
track playing.

## Factory repeat with WAV and MP3

**I²S continued at 44.1 kHz through silence.** The guest played HALF
once and sent stereo zeros until the end of the observation window.
With a swipe and two more B pulses, TEST played in both formats. All
256-frame buffers met the [timing check](factory.md#factory-playback-pause)
and every recorded mono sample matched the [calculated mix](factory.md#factory-music-playback).

| Two-file card | First track | Trailing stereo zero frames | After manual selection |
| --- | --- | ---: | --- |
| WAV | `/music/HALF.WAV` | 508,792 (11.54 s) | `/music/TEST.WAV`, 882 Hz |
| MP3 | `/music/HALF.MP3` | 506,740 (11.49 s) | `/music/TEST.MP3`, 882 Hz |

The comparison used esp-emu 1.7.0 on Apple Silicon, 16 MiB PSRAM and
fresh V1.0 sessions with list repeat highlighted by default.

1. Generate two-second 44.1 kHz stereo WAVs with the same signed 16-bit
   sine wave in both channels, peak 10,000. Use 441 Hz for HALF and
   882 Hz for TEST. Encode copies with LAME 4.1 using
   `-t --noreplaygain -m s -b 128`. Adapt a disposable copy of the
   [FAT16 writer](../../tests/firmware/music.ts) to omit its shared WAV
   header and PCM length assertion. Copy each complete file verbatim
   with its own extension and byte length. Mount the card read-only in
   slot 0. Check each file alone, then put TEST followed by HALF in
   MUSIC, one format per card.
2. After [opening the player](../../tests/firmware/factory.ts), schedule
   ten B pulses starting at 10 ms, 150 ms apart. End at 16,000 ms from
   scheduling. Each two-file run contained 944,128 stereo frames including
   startup. Count zeros after the last nonzero stereo frame.
3. In separate runs continue at 16,000 ms with a left swipe, wait
   1,200 ms, schedule B at 10 and 160 ms and run another 5,200 ms.
   The title changed to TEST after the swipe. The serial path and
   882 Hz tone followed the pulses. Each track matched its
   single-file stereo capture byte for byte across the active interval.
   Adding ID3v2.3 titles removed the MP3 parser warnings and left the
   entire stereo stream unchanged.

Earlier two-WAV runs gave 10.3 seconds of zeros after HALF in single
repeat, list repeat and random modes. A further pair of B pulses 7.5 s
after the first group began restarted HALF at frame zero in each mode.
A separate default run stayed silent for 27.3 seconds after HALF ended.

The [GUITION ZIP demo](audio-clocks.md#reproduce) repeated the last
4,800 frames in a loop. V1.0 sent zeros instead. Neither result verifies
physical audio clocks or predicts how other firmware handles end of file.

[music-rd]: https://www.guition.com/esp32s31-display-module-/f3-esp32s31-1-8-inch-knob-red
[music-bsp]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_audio.c#L343-L459
[music-zip]: https://pan.jczn1688.com/directlink/1/HMI%20display/JC3636F318_knob_EN.zip
