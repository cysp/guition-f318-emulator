# F318 audio clock comparison

**Keep GPIO48 undriven in a hardware probe until the R22 path is known.**
The [drawings](../hardware/audio.md#audio-wiring) and GUITION's ZIP examples
show why the codec’s data and MCLK pins might be linked. Factory V1.0
selects separate MCU outputs on both sides of the drawn link. Successful
virtual playback cannot tell us whether R22 is fitted.

## What the guests selected

Read the [pad selectors and acknowledged codec writes](../verification.md#guest-pad-readback)
on Apple Silicon with esp-emu 1.7.0. All four guests selected BCLK on
GPIO44, WS on GPIO46 and enabled GPIO49 high at the snapshot. Rates
below are the active rates. DIN and DOUT are from the MCU's perspective.

| Guest | I²S | DOUT / DIN GPIO | GPIO48 | ES8389 0x02 | Rate | Data / slot bits |
| --- | --- | --- | --- | --- | ---: | --- |
| Factory V1.0 playing TEST | 1 | 45 / 47 | MCLK | 0x00 | 44,100 Hz | 16 / 16 |
| ZIP ES8389 microphone | 0 | 45 / 47 | disabled | 0x40 | 16,000 Hz | 16 / 16 |
| ZIP demo music | 0 | 45 / unused | disabled | 0x40 | 44,100 Hz | 16 / 16 |
| GUITION BSP speaker | 0 | 47 / unused | disabled | 0x40 | 48,000 Hz | 16 / 32 |

[Everest Rev 1.0][codec] pp. 16–17 give 0x00 for MCLK from the pad
and 0x40 for SCLK. Two slots per frame and BCLK divisors of 8, 8, 8
and 4 imply an internal master clock of 256 times the sample rate.
Only V1.0 selected an external MCLK output (nominally 11.2896 MHz).
These are programmed ratios. No waveform was measured.

V1.0 also enabled [ADC reference insertion](#adc-reference-and-tdm-slots).
The other three left 0x23 and 0xF0 at 0x00 and 0x12 respectively.

### Why a zero-ohm link is plausible

The [ESP32-S31-Korvo-1 V1.1 schematic][korvo] offers an independent
example. PDF pp. 3–4 show R31 joining ES8389 pins 4 and 9. Espressif's
[guide][guide] describes pin 4's TDMIN function, and its [BSP][pins]
leaves MCLK unassigned while driving data on GPIO5. GUITION's ZIP
`demo/main/device/pinconfig.h` explicitly cites R22 when disabling MCLK.
A deliberate link is consistent with both designs. The Korvo drawing
cannot establish the F318 population. The codec input function cannot
prevent two enabled MCU outputs from contending on a shared net.

## ADC reference and TDM slots

**Keep stereo capture for V1.0.** The controller has room for two
16-bit words per frame. The four-word layout below needs twice as
many clocks. The [codec model](../../parts/init_stub/src/es8389.rs)
does not insert a DAC reference or supply four-slot input. Neither
the physical contents of a short frame nor the reference delay is known.

### Factory and driver evidence

Repeat the [guest pad readback](../verification.md#guest-pad-readback)
during TEST. Set both [tones](audio.md#es8389) before waiting
for BOOT_FINISHED. Include `I2sIn` in the trace. On Apple Silicon with esp-emu
1.7.0, I²S1 RX/TX CONF read `00e8b40c`/`40e8f214`. Both CONF1 read
`787bc00f` and both TDM_CTRL read `00010003`. The [registers][regs]
give two enabled slots, 16 clocks each, WS width 16 and BCLK divisor 8.
Both formats reported stereo 16-bit at 44.1 kHz.

V1.0 logged `Set internal reference signal`. Address 0x10 acknowledged
0x23 = 0x80 and 0xF0 = 0x1A before either format. ADC and DAC words
were both 16 bits (0x20 and 0x40 = 0x60). With and without GDB, the
display showed TEST and all 60,160 active stereo frames and the mono
recording matched the [music control](factory.md#factory-music-playback).
The part supplied stereo input. A trace of supplied samples cannot show
what the application read.

- [Everest Rev 1.0][codec], pp. 22 and 36, separates serial TDM (0x23
  bit 7) from appending DAC serial input to ADC output (0xF0 bit 3).
  Figure 2e on p. 11 puts channels 1 and 3 under low LRCK, then 2 and 4
  under high LRCK. Parallel TDM has its own enable and slot selector
  (0x23 bit 6 and 0x2A, p. 24).
- The [ZIP](../hardware.md#reconciling-the-sources) ES8389 example's
  `components/esp_codec_dev/device/es8389/es8389.c` computes four word
  times with reference enabled (line 458) but comments “ADCL + DACR”
  (617). The [newer Espressif driver][ref-enable] names two ADCs then
  two DACs, and its [Philips TDM map][order] gives 1, 3, 2, 4.
  This predicts ADC left, DAC left, ADC right, DAC right for four
  words. It does not establish which words survive at 32 clocks.
- The [GUITION record example](guition.md#recording) with the full
  channel mask used two 32-bit containers with both controls off.
  Four halfwords in memory alone cannot identify four serial slots.

### Duplex comparison

In a disposable [diagnostic](../../firmware/diagnostic/main/audio.c)
keep the two tones, GPIO49 high, unity gain, 16-bit codec words and
64-frame descriptors at 16 kHz.
Allocate both channels together. Initialise standard TX then TDM RX,
sharing BCLK and WS. Enable in the same order.
Use Philips timing, left alignment, MCLK 256 × Fs and half-frame WS.
For each row write (0x23, 0xF0) in order (00,12), (80,12), (80,1A),
(00,1A) in hex. Per setting alternate 24 writes and reads of one
descriptor each. Send (n, −2n) for n = 1000…2535. In 32-bit containers
put these in the high halves and 1234/4321 hex in the low halves.
Wait 24 ms after each block of 24 before changing controls or stopping.
Compare the last read, [trace and speaker](audio.md#es8389).

| TX data / slot | RX slots × data / slot | RX_CONF1 | RX_TDM_CTRL | Last read with stock part |
| --- | --- | --- | --- | --- |
| 16 / 16 | 2 × 16 / 16 | 787bc00f | 00010003 | Both tones |
| 16 / 32 | 2 × 16 / 32 | f8fbc01f | 00010003 | Both tones |
| 32 / 32 | 2 × 32 / 32 | f8ffc01f | 00010003 | Both tones, low halves zero |
| 16 / 32 | 4 × 16 / 16 | 78fbc01f | 0003000f | 512 zero bytes |
| 16 / 32 | Same, masks 5, A, 3, C | 78fbc01f | 00030000 + mask | 256 zero bytes |

Both directions reported 16 kHz. RX reported two channels for the
first three rows and four for every mask thereafter. Only the third
row reported 32 bits. All four control combinations gave the same
layouts. The 64-frame stereo reads with both bits set gave CRC32
`85faa5d3`, `2ac4dffb` and `c50ba656` respectively in this run.
Starting phase can vary.

The part declined four slots, so no four-channel `I2sIn` reached the
emulator. In a disposable part accept four-slot RX and fill each
frame with the four markers from the
[mask probe](audio.md#tdm-receive-masks), using the sent frame
count as the index. All five masks across four settings matched the probe’s
observed layout by CRC32. In both runs all 768 active TX packets matched
the stimulus at 4 ms intervals within each burst. Every mono sample matched the
truncated mean, including silence, and the guest answered Q.

**Timing limit.** The [ABI][timing] reports TX at the end of each
packet. RX is already queued. At the four-slot format change the
marker part sent 512 + 288 frames immediately. By the first active
TX packet (15.994 ms later), it had supplied 1,048 frames for about
256 elapsed frames. Copying TX into the next input would bake roughly 50 ms
of emulator buffering into the reference. A mono speaker tap would
also discard channel identity and apply gain and PA gating. Neither
models the specified serial input. Measure the source, level and delay
before adding a feedback path.

[ref-enable]: https://github.com/espressif/esp-audio-dev/blob/2126e67cf015cfadab426ee817e4a0b92c1e3769/esp_codec_dev/device/es8389/es8389.c#L825-L832
[order]: https://github.com/espressif/esp-audio-dev/blob/2126e67cf015cfadab426ee817e4a0b92c1e3769/esp_codec_dev/device/es8389/es8389.c#L172-L180
[timing]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/PART_ABI.md#L478-L511

## Reproduce

Use the [verified ZIP](../hardware.md#reconciling-the-sources), ESP-IDF 6.1
and fresh copies of the projects under `2-Program Example/ESP-IDF_6.1.0`.
Keep the supplied sdkconfig. Build each with `idf.py --preview merge-bin`
and use disposable copies of `build/merged-binary.bin`. Use the [native
launcher](guition.md#reproduce) with UART0, 16 MiB PSRAM and the same
[one-file card](guition.md#sd-card). Keep the raw I²S recorder and
codec WAV in separate runs. Compare the raw stereo WAV payload with
the codec run's `I2sOut.pcm` bytes concatenated in trace order.
Check the mono WAV separately against the expected gain and mix.
See [recording](../../tests/firmware/native.ts) for the two codec outputs.

In addition to the [GDB reads](../verification.md#guest-pad-readback),
read four words at base + 0x20 and two at base + 0x50 on the active
controller (I²S0 at `0x20387000`, I²S1 at `0x20388000`). For TX use
[registers][regs] 0x24 bits 26–21 for BCLK divisor, 0x2C bits 18–14
and 31–27 for sample and slot width, and 0x54 bits 19–16 for slot
count. Add one to each [encoded value][hal]. TX_CONF1 was `0x787bc00f`
except on the BSP (`0xf8fbc01f`). Compare the rate with I2sFormat or
the raw WAV and guest log.

- **Microphone.** Run `ES8389` unchanged. Start silent, then at 1.9 s
  set [mic 1](audio.md#es8389) to 1 kHz. At 3.5 s disable it
  and set mic 2 to 2 kHz. At 5.1 s restore mic 1. Capture at 6.5 s.
  Stop 900 ms later. Include I2sIn in the log. Each channel had 62,400 nonzero samples
  at ±10,000, with 7,800 and 15,600 sign changes respectively.
  The guest reported RMS 0, then 10,000 on channel 0, channel 1 and
  channel 0 again. Ties select channel 0. The level bars grew, although
  the rendered UI was upside down and clipped. The guest also logged
  redundant channel disable/enable errors. TX stayed silent.
- **Music.** In `demo/main/main.c` set `LV_DEMO_WIDGETS=0` and
  `MUSIC_DEMO=1`. Enable the IDF component manager (resolved
  esp-audio-player 1.1.0 and esp-libhelix-mp3 1.0.3). The first boot
  raised a stack protection fault at `music_task`, line 230. Its local
  track array alone needs 20 × 256 bytes. After reboot it played TEST.
  Changing just the task stack from 4096 to 8192 bytes in
  `main/music/music.c` avoided the fault. Restoring 4096 restored it.
- **Playback controls.** With 8192 bytes, capture 400 ms after
  `Track format`, then run another 4.4 s. Raw I²S0 and codec input
  matched across all 211,680 frames. After 4,800 silent frames came
  all 98,304 source frames, then 108,576 frames cycling the last 4,800
  even after `Playback finished`. Setting only `chan_cfg.auto_clear = true`
  before `i2s_new_channel` silenced the tail. Restoring the default
  reproduced it byte for byte. The configured ten 480-frame buffers
  explain the repeat length. Every mono sample matched the
  [speaker model](../hardware/audio.md#speaker-and-headphones) with both DACs
  at 0xBA (−2.5 dB).
- **Recorder control.** On the rebooting image the WAV writer kept its
  initial 16 kHz rate and omitted 44.1 kHz audio with a warning.
  With the larger stack and default DMA settings, change only the
  fixture WAV rate and byte rate to 16,000 and 64,000. Run 8.25 s
  after the capture. All 138,240
  frames matched between raw and codec runs, including 35,136 repeated
  frames. The mono samples matched at the same gain.
- **Factory control.** The V1.0 screen showed TEST. All 597,760 frames
  matched raw I²S1 and all mono samples matched at −11.5 dB. Its single
  turn produced 60,160 exact source frames followed by silence. The
  [factory pause](factory.md#factory-playback-pause) is distinct
  from the ZIP demo's repeating tail.

## What the emulator can detect

In a disposable [diagnostic](../../firmware/diagnostic/main/audio.c), test
the default, add `put(codec, 0x02, 0x40)` after reset, then change
`.mclk` to 48, remove the extra write and finally restore the default.
Rebuild each and run the [same ES8389 assertions](audio.md#es8389).
In separate runs take the register snapshot 100 ms after sending A.
GPIO48 switched between selector 256 with output disabled and I²S0 MCLK
selector 26 with output enabled. All four combinations passed both tone
checks and the five 64-frame playback patterns. Idle spacing varied by
one buffer. Moving only DOUT from 45 to 48 instead failed on the missing
TX format. Restoring 45 passed.

Keep the [board](../../board.json) unchanged. The [upstream interface][abi]
routes data by pad and supplies the format without requiring clocks.
It cannot establish clock presence, physical contention, or analogue output.

[codec]: https://atta.szlcsc.com/upload/public/pdf/source/20250902/D83DF6C36B2B03B18C523F480A71BD56.pdf
[korvo]: https://dl.espressif.com/schematics/esp32-s31-korvo-1-schematics.pdf#page=4
[guide]: https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s31/esp32-s31-korvo-1/user_guide.html
[pins]: https://github.com/espressif/esp-bsp/blob/850ee485e9b03c32bc2a2bbc433dbfe98c132a6d/bsp/esp32_s31_korvo_1/include/bsp/esp32_s31_korvo_1.h#L83-L88
[regs]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/i2s_reg.h
[hal]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_i2s/esp32s31/include/hal/i2s_ll.h
[abi]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1053-L1085
