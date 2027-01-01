# ES8389 experiments

## ES8389

After rebuilding, run `node --test --test-name-pattern ES8389 tests/firmware/diagnostic.test.ts`.
For a [native session](../verification.md#native-control), add `--console usb-jtag` and
`--part-wav codec=.local/speaker.wav` to the launch command. After
`ready`, send these commands on the control connection.

```text
part codec input set:mic1-hz=1000
part codec input set:mic2-hz=2000
```

Type `A` and press Return in the emulator terminal.
The [guest](../../firmware/diagnostic/main/audio.c)
reads `ES8389 id=8389` over I²C, then captures 16 kHz stereo. Both square
waves default to silence. Set a frequency to zero to disable it. The guest
drains the [50 ms input queue][pcm] before each measurement and counts
sign changes over a circular 256-frame window.

| Capture | ADC1 peak / edges | ADC2 peak / edges |
| --- | --- | --- |
| Separate inputs | 10000 / 32 | 10000 / 64 |
| Copy ADC1 to ADC2 | 10000 / 32 | 10000 / 32 |
| Restore routing, mute ADC1 and attenuate ADC2 by 20 dB | 0 / 0 | 1000 / 64 |

Playback uses independent 64-frame bursts. The test checks every signed
16-bit stereo frame in the trace and every mono sample in the WAV.
Left only, right only, opposite phase and equal phase yield 4000, −2000,
0 and 4000, followed by the inverted pattern. The guest repeats the burst
with DAC1 muted, DAC2 attenuated by 20 dB, the amplifier off and then
normal operation restored. The stereo signal continues during shutdown.
After playback the guest checks [capture in 32-bit slots](#capture-in-32-bit-slots).
Expect `@F1 1 sync 65 0 0` after those reads. Type `Q` and press Return to
check for `sync 81 0 0`. Each newline adds a `sync 10` record that the
scripted test omits. Press Ctrl-C to finalise the WAV.

Moving one [board](../../board.json) pin at a time to GPIO50 and rebuilding
lost the capture tones (ASDOUT), lost the transmit format (DSDIN) or
left the speaker active during shutdown (PA). Restoring the pins passed
the same test. See [audio wiring](../hardware/audio.md#audio-wiring) before using
physical hardware.

### ADC output polarity

V1.0 wrote 0x04 then 0x0A to [0x25](../hardware/audio.md#microphones), leaving
both inversion bits clear. To exercise them, use a temporary variant
of `duplex` in the [audio diagnostic](../../firmware/diagnostic/main/audio.c).
Immediately after enabling RX, loop over the settings below. For each,
call `put(codec, 0x25, setting)`, then `read_settled` into 256 stereo
`int16_t` frames. Print the first 16 pairs and the full 1,024-byte
`esp_rom_crc32_le` with seed zero. Rebuild and repeat [A](#es8389)
with **both** tones at 1 kHz and channel copy off during the loop.
Add `--cosim-log trace.jsonl --cosim-log-filter BusRequest,BusReply,I2sFormat,I2sIn`
to compare signed little-endian pairs against the latest acknowledged
write. Restore and rebuild the stock guest afterwards.

| 0x25 | First guest pair | CRC32 |
| --- | --- | --- |
| 0x0A | +10000, +10000 | 9fc45841 |
| 0x4A | −10000, +10000 | e3ba0a19 |
| 0x6A | −10000, −10000 | 3924b63a |
| 0x2A | +10000, −10000 | 455ae462 |
| 0x0A | +10000, +10000 | 9fc45841 |

On esp-emu 1.7.0 each pair repeated eight times then reversed sign
for eight frames. All five CRCs matched 16 repeats of that cycle.
From the RX format until the first copy command, all 10,017 `I2sIn`
frames matched the continuous tone phase and acknowledged writes,
including the initial 800-frame lead. Both A and Q answered.
The [part test](../../parts/init_stub/src/lib.rs) checks absolute signs
at half-cycle intervals because shifting by eight frames can hide a
double inversion. Swapping the bits failed that test at 0x4A and
exchanged the two single-channel CRCs. Restoring them passed both checks.

### Packed 24-bit stereo

The same five configurations run in each direction. Use separate boots
for `T` (TX) and `A` (duplex control then RX), followed by `Q`. For raw
traces add `--cosim-log trace.jsonl --cosim-log-filter BusRequest,BusReply,GpioLevel,I2sFormat,I2sOut,I2sIn`.
The diagnostic uses the [board data directions](../hardware/audio.md#audio-wiring)
and leaves MCLK off the pads. These are emulated readings.

**Storage and clocks.** [S31 TRM v0.3][tx-trm] tables 30.5-1/2
(pp. 1112–1114) and [30.5-8/9][rx-trm] (pp. 1122–1123) distinguish
GDMA/FIFO packing from serial alignment. In both directions BITS_MOD=23
with 24_FILL_EN clear means three bytes. At 32 clocks per slot TX
left alignment adds low zeros and RX left alignment retains the high
24 bits. Neither operation adds a fourth byte to memory.
ESP-IDF 6.1 [sizes DMA][dma] by valid bytes per active channel.
Use 96 frames ([a multiple of three][frames]) and [384 × Fs][clock]
for 24-bit data. At 16 kHz this gives nominal 6.144 MHz MCLK and BCLK
divisors 8 and 6. The [driver][clock] checks that the MCLK multiple is
divisible by three for a 24-clock slot even though its error names
the data width.

**Transport.** Both directions reported 24 bits and stereo at 16 kHz
in both slot configurations. Changing just the slot produced no new
[format][layout]. [Frame][frame] reads and writes the high three bytes
of a signed, left-aligned 32-bit value. The [codec](../hardware/audio.md#codec-controls)
decodes each serial word length independently. No converter resolution
or physical clock accuracy follows from this.

**Duplex control.** In a disposable guest open both channels together
at 24/32, set 0x20 and 0x40 to zero and GPIO49 high. As in `duplex`,
initialise RX first so ESP-IDF assigns TX the slave role (CONF bit 3).
Enable TX then RX. Alternate a burst and a settled read twice.
HP_SYS_CLKRST I2S0 TX/RX CTRL0 read
`00000031`/`00000831`, DIV_CTRL0 both `08bc0401`. Both writes,
all 3,360 mono samples, both reads (CRC `004f601b`) and sync 81 matched.
Then set bit 16 of both CONF registers after initialisation, before
[enabling][ll]. TX/RX CONF changed from `40a8f21c`/`00a8b404` to
`40a9f21c`/`00a9b404`. The tables specify 32 bits with fill enabled,
but esp-emu 1.7.0 still reported 24 and passed the same packed bytes.
This deliberately leaves the driver buffers unchanged to isolate the
flags. A part cannot recover the distinction. Only fill-clear is tested
in CI.

**48 kHz boundary.** In separate TX and RX boots keep only 24/32.
Request 681 then 684 DMA frames, size the stimulus and write to the
requested count, wait 70 ms per burst and drain sixteen 256-frame
buffers per ADC setting. The driver capped 684 at 682. A 4,104-byte
write continued after 4,092 bytes in the next descriptor. Repeating TX
with the [raw recorder](#playback-in-32-bit-slots) gave identical stereo
bytes (10,215 and 10,912 total frames). Every mono sample matched.
RX sent 4,092 bytes three times then 2,124 to establish its 50 ms lead.
Every packet contained whole frames and all six read CRCs matched the
tones. The 4,096-byte TX protocol bound is also our RX packet budget.

### Playback in 32-bit slots

Send `T` instead of `A` in a fresh session, then `Q`. Expect 23 TX
lines, sync 84 and sync 81. The [test](../../tests/firmware/diagnostic.test.ts)
compares the guest CRC and write length with an independent buffer, then
checks every stereo byte in trace order and every mono WAV sample.
The following readings are from ESP-IDF 6.1 and esp-emu 1.7.0 on Apple Silicon,
I²S0 stereo at 16 kHz, GPIO45 DOUT, GPIO44 BCLK and GPIO46 WS.

| Data / slot | TX_CONF | TX_CONF1 | BCLK divisor | TX format bits | Bytes / burst | CRC32 |
| --- | --- | --- | ---: | ---: | ---: | --- |
| 16 / 16 | 00e8f214 | 787bc00f | 8 | 16 | 256 | 872f9f03 |
| 16 / 32 | 0068f214 | f8fbc01f | 4 | 16 | 256 | 872f9f03 |
| 24 / 24 | 00e8f214 | b8bdc017 | 8 | 24 | 576 | 5af66b85 |
| 24 / 32 | 00a8f214 | f8fdc01f | 6 | 24 | 576 | 5af66b85 |
| 32 / 32 | 0068f214 | f8ffc01f | 4 | 32 | 512 | e7984c02 |

The [driver][tx-driver] sizes DMA from data bits. The [HAL][tx-hal]
sets both widths. Decode TX_CONF1 bits 18–14, 31–27 and 8–0 plus one
for valid bits, slot clocks and WS width. TX_CONF has MSB shift and
left alignment set. Its BCK divider field plus one gives the divisors
above. With [packed data](#packed-24-bit-stereo)
the cadence was 96 frames about every 6 ms. The controls retained 64
frames every 4 ms. Allow gaps at channel restart.

For each row address 0x10 acknowledged DAC register 0x40 = 0x60,
0x00 then 0x80. The first left word arrived as `34 12`, `cd 34 12`
or `ef cd 34 12`. With that word in both channels the
[speaker](../hardware/audio.md#speaker-and-headphones) gave 4661 when both
data and DAC had at least 24 bits. Otherwise it gave 4660. Restoring the
old part silenced burst 2. Dropping the low byte at the 24-bit DAC
gave −4515 instead of −4514 on burst 8. Keeping all 32 bits for
`0xfffe8001` gave −1 instead of −2 in the part test. Restoring the
mask passed both checks.

Bursts 16–20 keep 32/32 and test DAC1 +20 dB, linked gain,
DAC2 mute, unity with GPIO49 low and restoration high. For example,
0x1c000 and 0x2c000 at linked gain give (18 + 28) / 2 = 23.
PA shutdown leaves the stereo bytes unchanged.

**DAC source selection.** Bursts 21–23 keep the same stereo bytes
and unity gain. The codec acknowledged 0x44 writes of 0x20, 0x10 and
0x00. For the first two frames (left only, then right only), the
speaker gave (0, −9029), (4661, 0) and (2330, −4514) respectively.
Ignoring bit 5 gave 2330 instead of 0 on the first copy. Ignoring bit 4
gave 2330 instead of 4661 on the second copy. Both passed after restoration.
The [GUITION speaker test](guition.md#speaker) and V1.0 music player
both wrote zero to 0x44, so neither exercises the copy settings.

**Separate recorder controls.** At 48 kHz, repeat just the 32/32 pair
(16- and 32-bit DAC settings, enlarge the burst buffer first)
with three DMA descriptors, 70 ms settling and 511 then 512 frames
per write and requested descriptor. ESP-IDF limited descriptors to
511 frames (4088 bytes). The 4096-byte write continued in the next
descriptor. In local runs the separate `--i2s-instance 0 --i2s-wav raw.wav`
PCM matched the trace byte for byte (7154 and 7665 total frames).
All mono samples matched, including 1022 and 1024 stimulus frames.
The raw recorder took TX away from the codec. Changing rate from 16
to 48 kHz in another run changed the trace format but `--part-wav`
warned and omitted the new rate. Keep sample comparisons at one rate.

### Capture in 32-bit slots

**The emulated S31 stores 16-bit samples in two bytes even when each
slot lasts 32 clocks.** With 32-bit receive data it stores four bytes per sample.
In esp-emu 1.7.0 the codec sees the storage width in [`I2sFormat.bits`][layout].
The message carries no separate slot width or alignment flag.

The `A` command reopens I²S0 for receive only. For each row below
set the [ADC word length](../hardware/audio.md#microphones) to 16, 24 then 32.
The fifteen `RX` lines give RX_CONF and RX_CONF1, byte count and CRC32
of the sixth 256-frame buffer. Decode the fields as for TX. The
[test](../../tests/firmware/diagnostic.test.ts) generates the expected
interleaved bytes independently, allowing any starting phase of the
16-frame cycle. This cannot establish absolute polarity. Shifting by
eight frames inverts the 1 kHz tone and leaves the 2 kHz tone unchanged.
The test checks the acknowledged ADC writes in order and the next
serial reply. The tones fit every ADC width, so their CRCs alone cannot
identify which setting was active during a read.

**Isolation runs.** On Apple Silicon, use a disposable copy of the
[diagnostic](../../firmware/diagnostic/main/audio.c). In separate boots,
start RX after the initial codec writes. Keep GPIO47 as DIN, omit TX,
set `slot_bit_width` and `ws_width` together and use the default Philips
left alignment. Record `I2sFormat,I2sIn` with `--cosim-log-filter` and
print the first 16 frames as hex alongside the CRC. Leave ADC channel
copy, TDM and DAC reference insertion off.

| Data / slot bits | I²S0 RX_CONF1 | Bytes per stereo frame | CRC32 at phase zero |
| --- | --- | ---: | --- |
| 16 / 16 | `787bc00f` | 4 | `28b0ea0e` |
| 16 / 32 | `f8fbc01f` | 4 | `28b0ea0e` |
| 24 / 24 | `b8bdc017` | 6 | `004f601b` |
| 24 / 32 | `f8fdc01f` | 6 | `004f601b` |
| 32 / 32 | `f8ffc01f` | 8 | `af2dcaae` |

At 24/24 and 24/32 RX_CONF read `00e8b404` and `00a8b404`.
±10,000 arrived as `00 10 27` and `00 f0 d8` at all three ADC settings.
Before the fix no packed input was sent (1,536 zeros, CRC `6c1ce17e`).
Selecting the 24-bit ADC with 16-bit storage sent explicit zeros instead.

**Low-byte control.** Replace packed tone generation after the normal
pacing calculation with a little-endian counter starting at `123456`
hex and its 24-bit complement. Increment per frame across polls from
each RX format. In the full matrix with the first 24 bytes also printed,
all six windows matched contiguous frames in the 10,032-frame trace.
The first started at `123956` (CRC `159e75b7`). After reopening at
24/32 the first started at `124e7a` (`78e3eca5`). Compare within each
read. The queue can discard frames at restart.

With a 16-bit ADC word, widening only the slots preserved both tones.
For example, +10,000 and −10,000 arrived as `2710` and `d8f0` in
16-bit storage and `27100000` and `d8f00000` in 32-bit storage.
Before 32-bit capture support the part rejected four-byte containers and sent no `I2sIn`.
The guest read 2,048 zero bytes (`f1e8ba9e`). With two-byte containers
and a 32-bit ADC word the part sent explicit zeros (`efb5af2e` for
1,024 bytes). These were separate format checks in the codec.

To isolate transport, use a disposable part that accepts both widths.
Keep the [input pacing][pcm] and replace tone generation with repeated
little-endian pairs `1234 abcd` or `12345678 abcdef01` in hex. The
guest's first 16 frames and full buffer CRCs matched (`2f7c0886` and
`46becaa0` respectively). Clearing RX_LEFT_ALIGN in the 16/32 case
left the delivered bytes unchanged. The part cannot test which half
of a physical 32-bit slot the receiver would retain.

Restoring that version failed the original four-case test on the 32-bit
ADC setting. Moving the tones into the low half of the 32-bit samples
also failed (`76ac22c4`). Restoring MSB alignment passed.

**Packet size.** At 48 kHz the 50 ms lead requires 2,400 stereo frames.
An initial 1,024-frame packet of 32-bit samples filled the 8,192-byte
part buffer before encoding. The [part test](../../parts/init_stub/src/lib.rs)
failed with an 8,201-byte message. Capping PCM at 4,096 bytes per
message delivered all 2,400 frames over successive polls at the same
virtual time. The test checks every sample from a known starting phase.
Inverting ADC1 failed at the first sample. Sending one frame per poll
delivered only 256 frames within the [host's poll limit][pcm].
Restoring the part passed the same checks.

### TDM receive masks

**esp-emu 1.7.0 left zeros in disabled slots.** The [S31 TRM v0.3,
p. 1121][tdm-rx] says disabled channels do not enter the RX FIFO.
ESP-IDF 6.1 [sizes DMA][tdm-driver] by enabled channels but [sets the
frame length][tdm-hal] from total slots. The [part format][layout]
carries total slots and no mask. With four 16-bit slots and two enabled,
a 256-byte read should contain 64 selected pairs. In emulation it held
32 groups of four words. This also happened with direct WAV input,
isolating the discrepancy from [codec behaviour](audio-clocks.md#duplex-comparison).

**Reproduce without a custom part.** In a disposable copy of
[the diagnostic](../../firmware/diagnostic/main/audio.c) add
`#include "driver/i2s_tdm.h"`. In `probe_audio` replace the section from
`i2s_std_config_t std =` up to but excluding the bus device removal
with the following. Keep three descriptors of 64 frames.

```c
  put(codec, 0x23, 0x80);
  put(codec, 0xf0, 0x1a);
  const unsigned masks[] = {15, 5, 10, 3, 12};
  for (int i = 0; i < 5; i++) {
    i2s_tdm_config_t tdm = {
        .clk_cfg = I2S_TDM_CLK_DEFAULT_CONFIG(16000),
        .slot_cfg = I2S_TDM_PHILIPS_SLOT_DEFAULT_CONFIG(
            I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO, masks[i]),
        .gpio_cfg = {.mclk = -1, .bclk = 44, .ws = 46, .dout = -1, .din = 47}};
    tdm.slot_cfg.total_slot = 4;
    tdm.slot_cfg.left_align = true;
    i2s_chan_handle_t rx;
    ESP_ERROR_CHECK(i2s_new_channel(&chan, NULL, &rx));
    ESP_ERROR_CHECK(i2s_channel_init_tdm_mode(rx, &tdm));
    ESP_ERROR_CHECK(i2s_channel_enable(rx));
    uint16_t pcm[256];
    size_t bytes = 64 * __builtin_popcount(masks[i]) * 2;
    read_settled(rx, pcm, bytes);
    printf("mask=%x bytes=%u crc=%08" PRIx32, masks[i], (unsigned)bytes,
           esp_rom_crc32_le(0, (uint8_t *)pcm, bytes));
    for (int j = 0; j < 8; j++)
      printf(" %04x", pcm[j]);
    printf("\n");
    ESP_ERROR_CHECK(i2s_channel_disable(rx));
    ESP_ERROR_CHECK(i2s_del_channel(rx));
  }
```

Rebuild with `npm run guests`. Generate a 16 kHz WAV with one counter per slot.
Add `--console usb-jtag --i2s-instance 0 --i2s-wav-in .local/slots.wav`
to the [native command](../verification.md#native-control). The WAV takes over RX. After
`ready`, send `A`, wait for sync 65, then send `Q` and check sync 81.

```sh
python3 - <<'PY'
import struct, wave
with wave.open('.local/slots.wav', 'w') as w:
    w.setparams((4, 2, 16000, 0, 'NONE', ''))
    w.writeframes(b''.join(struct.pack('<4H', *(4096*j + i%4096 for j in range(1, 5)))
                           for i in range(80000)))
PY
```

For the sixth buffer, use the first nonzero word's low 12 bits as the
starting index. Increment once per input frame, wrapping at 4096.
For the manual's prediction concatenate only enabled words in slot
order. For comparison replace disabled words with zero and stop at
the same byte count. CRC32 covers the entire little-endian read.

| Mask | First four words observed (hex) | Read CRC32 | Predicted compact CRC32 at that index |
| --- | --- | --- | --- |
| F | 1140 2140 3140 4140 | 77dbc0aa | 77dbc0aa |
| 5 | 11a0 0000 31a0 0000 | 39733ffe | d8eba359 |
| A | 0000 21a0 0000 41a0 | 9e75b95a | d2a47ece |
| 3 | 11a0 21a0 0000 0000 | f660fb3c | 6f75d005 |
| C | 0000 0000 31a0 41a0 | 51667d98 | 0da6fb8e |

Swapping the middle WAV channels failed the full-mask comparison
(`3cc77033`). Restoring them passed. Treat the partial-mask results
as observations to revisit on upgrade. Rebuild the unmodified guest
before running the public suite.

[pcm]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/PART_ABI.md#L478-L511
[dma]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/i2s_common.c#L624-L662
[frames]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/include/driver/i2s_common.h
[clock]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/i2s_std.c#L30-L89
[ll]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_i2s/esp32s31/include/hal/i2s_ll.h#L694-L716
[frame]: https://github.com/espressif/esp-emulator/blob/v1.7.0/esp-part/src/lib.rs#L554-L596
[rx-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1122
[tx-driver]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/i2s_std.c#L139-L153
[tx-hal]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_i2s/i2s_hal.c#L153-L173
[tx-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1112
[layout]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1098-L1138
[tdm-rx]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1121
[tdm-driver]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/i2s_tdm.c#L133-L167
[tdm-hal]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_i2s/i2s_hal.c#L364-L394
