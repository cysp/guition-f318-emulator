# Verifying a change

Run commands from the repository root. **Tests use existing build outputs.**
Even `npm test` loads the board from `dist/`. A test of the source host can
pass while the installed host still runs old code.

## Full public verification

In addition to the [host prerequisites](../README.md#getting-started),
install Google Chrome, Python 3.13 with venv, CMake, Ninja, shfmt and
clang-format. To install the two formatters, use
`brew install shfmt clang-format` on macOS or `sudo apt install shfmt clang-format`
on Ubuntu. The script can also use Xcode’s clang-format.

```sh
./setup.sh --no-factory
npm run guests
npm run verify
```

Setup builds the board and viewer. The guest build downloads several
gigabytes of tools on first use. Verification requires no vendor image,
credentials or hardware.

## Choose the checks

For a narrower change, combine the applicable rows. Run `npm run check`
for types, lint and formatting. If assembly fails, rebuild before testing
because the build replaces `dist/`.

| Change | Prepare | Verify |
| --- | --- | --- |
| Documentation | Check links and follow the revised instructions | Confirm the result a reader should see |
| Setup, assembly or dependencies | Repeat setup in a clean checkout and build the guests | Run `npm run verify`, including the relocation test |
| Board or Wasm part | `npm run build` | `npm test` and `npm run diagnostic`. Add `npm run browser` for visible changes |
| Host or shared protocol | `npm run build` | `npm test` and `npm run diagnostic`. Add `npm run installed` for process or packaging changes and `npm run browser` for viewer traffic |
| Web client | `npm run build` | `npm run browser` |
| Diagnostic firmware or toolchain | `npm run guests` | `npm run diagnostic` and each suite that uses the changed image |
| Changes affecting factory integration or reference data | Set up V1.0 and rebuild any changed runtime | `npm run factory` with Chrome. For music also run [factory:media](#factory-psram), [factory:pause](#factory-playback-pause) and [factory:player](#factory-player-controls) |

For a regression, reproduce the failure, apply the fix and rerun the same
test with unchanged expectations. Distinguish the input the host submitted,
the response the guest produced and the pixels the viewer displayed.

## Check types and format source

`npm run check` runs TypeScript, type-aware Oxlint and the formatters.
TypeScript checks array and dictionary lookups for missing values. Oxlint
rejects unsafe casts, non-null assertions, unhandled promises and incomplete
switches over unions. The complexity limit applies to each function. When a
function exceeds it, look for duplicated decisions or states that cannot
occur together before splitting the function.

Run `npm run format` to apply formatting. Separate functions, test cases and
distinct phases of a long operation with a single blank line. Keep related
statements together. Oxfmt groups imports, Oxlint checks the blank line
after imports and clang-format separates C definitions. Both Rust projects
use the pinned rustfmt. Choose breaks within functions by meaning.

## What the public checks cover

- **Quick tests** exercise the S31 ROM, Rust parts, framebuffer reconstruction
  and control cancellation. Synthetic peers simulate stalled native replies.
- **Diagnostic tests** run ESP-IDF and Rust guests through native scripts.
  They also use the source host to check concurrent sessions, pixels,
  reset and restart.
- **Browser tests** drive the ESP-IDF guest in Chrome through the installed
  host. They check canvas bytes and screenshots. Separate WebSocket tests
  use the source host to check gesture ordering and reset recovery.
- **Installation tests** relocate the assembled tree, run the ESP-IDF guest
  with an isolated home directory and check serial exchange and shutdown
  with closed or stalled readers.

`npm run integration` runs the diagnostic, browser and installation suites
together. Node runs at most two test files at a time. Each file runs in a
separate process. When adding a test file, include it in both the focused
command and the integration command in [package.json](../package.json).

## Hosted CI

The [Ubuntu workflow](../.github/workflows/test.yml) runs the same public
checks as `npm run verify`. It builds ESP-IDF firmware alongside board setup,
quick tests and the Rust guest build. Integration tests start only after
both builds succeed. Factory acceptance stays local.

CI caches the installed ESP-IDF tools to avoid unpacking the toolchain on
every run. It also reuses compiler outputs and Rust dependencies. Both
guest builds still run from source. The compiler statistics count only the
current run. A cache hit never skips a test.

Pull requests that change only the documentation files listed in the
workflow skip CI. A documentation commit on a mixed pull request still
triggers the checks because GitHub evaluates the entire diff.

[ESP-IDF setup](../tools/idf.sh) checks the pinned revision and regenerates
`diagnostic.sdkconfig` in each build directory from project defaults. It
leaves a local `sdkconfig` alone. Python package versions can vary within ESP-IDF’s
constraints. [Rust guest setup](../tools/esp-hal.sh) verifies espflash and
uses a separate lockfile from the Wasm parts.

## Native control

After building the public guests, launch a separate emulator for scripted
observations. A second display reader on the viewer’s session can consume
pending rows. Use a disposable image for experiments that write to flash.

```sh
RUST_LOG=info ESP_EMU_DISABLE_AUTOUPDATES=1 dist/esp-emu --chip esp32s31 \
  --firmware firmware/diagnostic/build/merged-binary.bin \
  --cosim-board dist/board/board.json --sd dist/resources/card.img,ro,slot=0 \
  --net user,restrict=yes --log-color never --control-tcp 127.0.0.1:0
```

In another terminal, run `nc 127.0.0.1 PORT` with the port number printed
on stderr. Wait for `@F1 0 ready 181 1 0` in the emulator terminal. Send
one command at a time, waiting for the guest response between commands.

```text
part dial input b
part touch input down:261,151
part touch input move:152,267
part touch input up
part display state
```

The guest should report both dial edges, both touch coordinates and a
release with zero contacts. The final command returns panel state on the
control connection. For automation, the [test launcher](../tests/firmware/native.ts)
runs [native scripts](https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/HOST-INTERFACES.md#run-scripts)
and collects serial output, PNGs and a bus trace in a temporary directory.

## Flash isolation

Run `npm run build`, `npm run guests` and then
`node --test --test-name-pattern NVS tests/host/guest.test.ts`. The
[host test](../tests/host/guest.test.ts) opens two sessions on the same
`.local/nvs-build/merged-binary.bin`. This is ESP-IDF 6.1’s unmodified
[nvs_rw_blob example][nvs] with its default 2 MiB flash header. Each boot
appends the elapsed milliseconds as a 32-bit value to
`storage:array_data` and commits it.
The values can repeat. Check the indices and retained values on UART0.

| Action | Session A entries | Session B entries |
| --- | ---: | ---: |
| Boot A, then reset its chip | 1 → 2 | — |
| Boot B | 2 | 1 |
| Software reset A, then chip reset B | 3 | 2 |
| Restart A, then chip reset B | 1 | 3 |

The test waits for the current boot’s completion line, checks for one
new entry with all previous values intact and compares the source
image byte for byte after shutdown.
[esp-emu keeps flash in memory across resets][flash]. Restart creates
a new process from the session’s saved input. Neither action writes
back to the source file.

For an independent check, use the [native launch command](#native-control)
with `--firmware .local/nvs-build/merged-binary.bin --console uart0`.
On UART0 wait for `Blob operations completed.` in place of `@F1`. Then
send `read-region 0x9000 0x6000 .local/boot1.nvs` from the control client
with the emulator running in the repository root. Use a new filename
after each `reset` or `reset --soft`. Run ESP-IDF’s parser in the
activated ESP-IDF environment.

```sh
python .local/idf/components/nvs_flash/nvs_partition_tool/nvs_tool.py -d blobs .local/boot1.nvs
```

On Apple Silicon the parser reported 4, 8 and 12 bytes over three boots,
then 4 after restart. The other session’s 24 KiB NVS partition stayed
byte-identical across operations on its peer. Erasing the virtual NVS
partition before reset lost the second entry. Copying A’s three-entry
partition to B before its reset produced four entries instead of two.
Starting a new process with A’s three entries preserved gave four
instead of one. Flipping one bit of the first saved value before
appending preserved the count but changed 0 to 1. All four controls
failed the test and it passed after restoration.

The example’s [unrelated float log][floats] reads two elements past
the end of a two-element array. Ignore that line. A disposable build
removing just the two extra arguments and format specifiers produced
identical NVS bytes in six comparisons.

[nvs]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/examples/storage/nvs/nvs_rw_blob/main/nvs_blob_example_main.c#L83-L133
[floats]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/examples/storage/nvs/nvs_rw_blob/main/nvs_blob_example_main.c#L149-L155
[flash]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/HOST-INTERFACES.md#L145-L149

## Light sleep

Run `npm run build`, `npm run guests` and
`node --test --test-name-pattern 'light sleep' tests/firmware/diagnostic.test.ts`.
The [standalone guest](../firmware/light-sleep/main/main.c) uses UART0
and the same F318 board as the other guests. Its merged image is
`.local/light-sleep-build/merged-binary.bin`.

For a baseline, build ESP-IDF 6.1’s [unchanged light_sleep example][sleep]
for ESP32-S31 and use its merged image with `--console uart0` in the
[native launcher](#native-control). On Apple Silicon it passed the
GPIO61 idle check, announced GPIO, timer and UART readiness, reported
two timer wakes after 1,997 and 1,998 ms and entered sleep again. GPIO61
shares [BOOT and the LED ring](hardware.md#reconciling-the-sources).
The example prints one reason with timer taking priority. Its UART
setup succeeds even though [esp-emu 1.7.0][wake] lacks S31 UART wake.

The diagnostic checks the sleep result and full [wake mask][mask].
Only the 150 ms timer is armed for the first two cycles. The guest then
also enables GPIO2 low. After each selected `SLEEP` marker the script
schedules [dial](hardware.md#dial) A or B 100 ms later in virtual time.
The 75 ms pulse overlaps the timer deadline so a low pad confirms
delivery even when the timer wakes the guest.

| Cycle | Input | Wake mask | Low pad on return | Guest sleep (ms) | UART0 reply |
| --- | --- | --- | --- | ---: | --- |
| 0 | None | Timer 0x10 | Neither | 147.789 | Q → 81 |
| 1 | B | Timer 0x10 | GPIO2 | 148.106 | R → 82 |
| 2 | None | Timer 0x10 | Neither | 148.105 | S → 83 |
| 3 | A | Timer 0x10 | GPIO3 | 148.164 | T → 84 |
| 4 | B | GPIO 0x80 | GPIO2 | 111.651 | U → 85 |
| 5 | None | Timer 0x10 | Neither | 148.105 | V → 86 |

All six calls returned `ESP_OK`. Each challenge followed `READY` with
both pins high. The test allows 140–160 ms for timer wakes and 90–130 ms
for GPIO wake. Moving only cycle 4’s pulse from 85 to 115 ms shifted
the native trace by 30 ms and guest sleep from 99.152 to 127.275 ms.
These are virtual timings.

Changing only cycle 4’s input to A failed the unchanged assertion with
mask 0x10 and GPIO3 low. Restoring B passed. Holding B low before entry
also produced `ESP_OK` and 0x80, but returned in 327 µs. The test checks
both pins before sleep and rejects such immediate wakes.

[sleep]: https://github.com/espressif/esp-idf/tree/fff9895c82d744c7237be8847347bdd1b07c6643/examples/system/light_sleep
[wake]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/FEATURES.md#L132
[mask]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hw_support/include/esp_sleep.h#L111-L122

## WS2812 ring

After rebuilding, run `npm run diagnostic`. The [ESP-IDF guest](../firmware/diagnostic/main/main.c)
sends twelve distinct GRB triples on GPIO61, most significant bit first,
using RMT without DMA. At 10 MHz the nominal high/low times are 300/1000 ns
for zero and 800/700 ns for one. [Worldsemi, pp. 4–5][worldsemi] specifies
at least 1.25 µs per bit and more than 280 µs low for reset. The guest
leaves the output low. The [stock decoder][strip] needs only 50 µs low,
so a decoded frame alone cannot establish timing compliance.

In a [native session](#native-control), send
`part ring state` after `ready`. Expect `frames=1 pixels=12` and indexed
RGB values starting with red, green and blue and ending with `11=#123456`.

The [host test](../tests/host/guest.test.ts) checks every colour after
boot, chip reset (two frames) and process restart (one frame). The guest
disables RMT after transmission but reserves the channel until reset to
hold DIN low. Deleting it [disables GPIO output][destroy]. In esp-emu
1.7.0 this raised GPIO61, and the decoder counted an extra leading bit
on the next boot. Pixel 0 changed from `#ff0000` to `#7f0080`.

Run `npm run factory` separately with the [local V1.0 image](#factory-acceptance).
The native test checks esp-emu’s report of a DMA request on RMT TX
channel 3. In a separate run 100 virtual ms after `BOOT_FINISHED`, the
ring reported `frames=0 pixels=0`. The test checks the request without
requiring the emulator to keep producing zero frames.

[worldsemi]: https://www.world-semi.com/downloads/datasheets/en/ws2812e-1313-2.1.pdf#page=4
[strip]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/ws2812/README.md
[destroy]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_rmt/src/rmt_tx.c#L213-L218

## ESP-IDF observations

To inspect the diagnostic in the browser, run
`FIRMWARE=firmware/diagnostic/build/merged-binary.bin npm run dev`.
The [guest](../firmware/diagnostic/main/main.c) defines pins independently
of the board file. It omits physical power and panel initialisation steps.
Use it in emulation only.

USB Serial/JTAG emits newline-terminated records in the form
`@F1 sequence kind a b c`. The sequence starts at zero.

| Kind | a | b | c |
| --- | --- | --- | --- |
| `ready` | Touch controller ID | 1 if the guest saw at least two TE edges, otherwise 0 | Reserved (0) |
| `dial` | GPIO number | 1 for pressed, 0 for released | Signed dial count |
| `loss` | Dial GPIO number | Current edge count | Previously observed edge count |
| `touch` | Contact count | X | Y |
| `sync` | Received byte | Dial count | Touch state |

[The test](../tests/firmware/diagnostic.test.ts) checks the exact transcript,
including a final 100 ms of virtual time to catch extra events. Six full
images check a red guard pixel, a green marker that turns blue when the
count is nonzero, white touch points and the unchanged background. Keep
touch probes clear of the fixed markers.

The bus trace checks reset, backlight PWM, pulses, I²C requests and replies,
and SPI phases. Compare the guest’s `SPI pins` readback with the display
claim and [line reports before and after I²C setup](display.md#spi-routing).
Misrouting TE must change the second `ready` value to zero.
Moving touch SDA to GPIO26 must cause `ESP_ERR_INVALID_RESPONSE` without
a request reaching the touch part.

### Guest pad readback

Use disposable flash copies, esp-emu 1.7.0, 16 MiB PSRAM and the
[one-file card](guition.md#sd-card). Add `--gdb 1234` to each native
run. Take a screenshot 250 ms after the [factory player](#factory-playback-pause)
reports `Playing`, or 900 ms after releasing the [GUITION test](guition.md#reproduce)
button (speaker or SD). Allow another 6.8 seconds of guest time. For
the GUITION SD run only, attach the card to slot 1. For the [GUITION
speaker test](guition.md#speaker) collect raw I²S0 in this run.
When the screenshot appears, attach the
[debugger](debugging.md) without an ELF and read the registers.

```gdb
set architecture riscv:rv32
target remote 127.0.0.1:1234
# GPIO44–49 outputs, I²S0/1 data inputs, pad mux and GPIO_ENABLE1
x/6wx 0x20583ba4
x/wx 0x20583364
x/wx 0x2058337c
x/6wx 0x205820b0
x/wx 0x20583040
# GPIO8–17 mux and output selectors
x/10wx 0x20582020
x/10wx 0x20583b14
# CTYPE, CNNT control and GPIO20–25 / GPIO35–40 mux
x/wx 0x20342018
x/wx 0x205883f4
x/6wx 0x20582050
x/6wx 0x2058208c
detach
```

Decode with the [factory IDF signal
map][factory-signals] (revision from the boot log), [IDF 6.1][idf-signals]
and the [S31 manual][matrix-trm]. Repeat the audio runs without GDB
using `--part-wav codec=speaker.wav` and logging
`BusRequest,BusReply,I2sFormat,I2sOut`. Omit the raw recorder, which
takes the transmitter away from the codec. Count the frames delivered
to the codec and match acknowledged writes to 0x10 by correlation
ID. [Everest Rev 1.0, pp. 16–17][clock-reg] defines register 0x02.

| Guest | GPIO44–49 output selectors (decimal) | Data input selectors 28 / 34 | Codec 0x02 during playback |
| --- | --- | --- | --- |
| Factory V1.0 | 31, 34, 33, 256, 32, 256 | 0x80 / 0x22f | 0x00, external MCLK |
| GUITION speaker | 25, 256, 27, 28, 256, 256 | 0x80 / 0x80 | 0x40, SCLK |

Both selected BCLK on 44 and WS on 46. Factory selected I²S1 TX on
45, RX from 47 (input bit 9 set, pad 0x2f) and MCLK on 48. GPIO48 read
mux 1 with ENABLE1 bit 16 set. The [R22 conflict](hardware.md#audio-wiring)
therefore matters even for stock firmware. Two factory runs delivered
the same 60,160 matching active frames. GUITION logged DIN 45 but only
configured TX on 47 during the speaker test. Raw I²S0 contained
255,360 frames and the codec saw none.

Both guests selected SPI2 D on
14 and HOLD on 17 (55 and 56). GPIO9 read mux 1 in factory and 0
in GUITION, consistent with the [alternate D3 report](guition.md#display-and-touch).
See the [clock experiment](#does-the-card-require-a-routed-clock)
for the SD pad groups.

[factory-signals]: https://github.com/espressif/esp-idf/blob/0e6b480f858c69862ffb6001d96e9eef74599a6e/components/soc/esp32s31/include/soc/gpio_sig_map.h
[idf-signals]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/include/soc/gpio_sig_map.h#L64-L128
[matrix-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=355
[clock-reg]: https://atta.szlcsc.com/upload/public/pdf/source/20250902/D83DF6C36B2B03B18C523F480A71BD56.pdf#page=16

### ES8389

After rebuilding, run `node --test --test-name-pattern ES8389 tests/firmware/diagnostic.test.ts`.
For a [native session](#native-control), add `--console usb-jtag` and
`--part-wav codec=.local/speaker.wav` to the launch command. After
`ready`, send these commands on the control connection.

```text
part codec input set:mic1-hz=1000
part codec input set:mic2-hz=2000
```

Type `A` and press Return in the emulator terminal.
The [guest](../firmware/diagnostic/main/audio.c)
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

Moving one [board](../board.json) pin at a time to GPIO50 and rebuilding
lost the capture tones (ASDOUT), lost the transmit format (DSDIN) or
left the speaker active during shutdown (PA). Restoring the pins passed
the same test. See [audio wiring](hardware.md#audio-wiring) before using
physical hardware.

[pcm]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/PART_ABI.md#L478-L511

#### ADC output polarity

V1.0 wrote 0x04 then 0x0A to [0x25](hardware.md#microphones), leaving
both inversion bits clear. To exercise them, use a temporary variant
of `duplex` in the [audio diagnostic](../firmware/diagnostic/main/audio.c).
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
The [part test](../parts/init_stub/src/lib.rs) checks absolute signs
at half-cycle intervals because shifting by eight frames can hide a
double inversion. Swapping the bits failed that test at 0x4A and
exchanged the two single-channel CRCs. Restoring them passed both checks.

#### Packed 24-bit stereo

The same five configurations run in each direction. Use separate boots
for `T` (TX) and `A` (duplex control then RX), followed by `Q`. For raw
traces add `--cosim-log trace.jsonl --cosim-log-filter BusRequest,BusReply,GpioLevel,I2sFormat,I2sOut,I2sIn`.
The diagnostic uses the [board data directions](hardware.md#audio-wiring)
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
of a signed, left-aligned 32-bit value. The [codec](hardware.md#codec-controls)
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

[dma]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/i2s_common.c#L624-L662
[frames]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/include/driver/i2s_common.h
[clock]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/i2s_std.c#L30-L89
[ll]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_i2s/esp32s31/include/hal/i2s_ll.h#L694-L716
[frame]: https://github.com/espressif/esp-emulator/blob/v1.7.0/esp-part/src/lib.rs#L554-L596
[rx-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1122

#### Playback in 32-bit slots

Send `T` instead of `A` in a fresh session, then `Q`. Expect 23 TX
lines, sync 84 and sync 81. The [test](../tests/firmware/diagnostic.test.ts)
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
[speaker](hardware.md#speaker-and-headphones) gave 4661 when both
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

[tx-driver]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/i2s_std.c#L139-L153
[tx-hal]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_i2s/i2s_hal.c#L153-L173
[tx-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1112

#### Capture in 32-bit slots

**The emulated S31 stores 16-bit samples in two bytes even when each
slot lasts 32 clocks.** With 32-bit receive data it stores four bytes per sample.
In esp-emu 1.7.0 the codec sees the storage width in [`I2sFormat.bits`][layout].
The message carries no separate slot width or alignment flag.

The `A` command reopens I²S0 for receive only. For each row below
set the [ADC word length](hardware.md#microphones) to 16, 24 then 32.
The fifteen `RX` lines give RX_CONF and RX_CONF1, byte count and CRC32
of the sixth 256-frame buffer. Decode the fields as for TX. The
[test](../tests/firmware/diagnostic.test.ts) generates the expected
interleaved bytes independently, allowing any starting phase of the
16-frame cycle. This cannot establish absolute polarity. Shifting by
eight frames inverts the 1 kHz tone and leaves the 2 kHz tone unchanged.
The test checks the acknowledged ADC writes in order and the next
serial reply. The tones fit every ADC width, so their CRCs alone cannot
identify which setting was active during a read.

**Isolation runs.** On Apple Silicon, use a disposable copy of the
[diagnostic](../firmware/diagnostic/main/audio.c). In separate boots,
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
part buffer before encoding. The [part test](../parts/init_stub/src/lib.rs)
failed with an 8,201-byte message. Capping PCM at 4,096 bytes per
message delivered all 2,400 frames over successive polls at the same
virtual time. The test checks every sample from a known starting phase.
Inverting ADC1 failed at the first sample. Sending one frame per poll
delivered only 256 frames within the [host's poll limit][pcm].
Restoring the part passed the same checks.

[layout]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1098-L1138

#### TDM receive masks

**esp-emu 1.7.0 left zeros in disabled slots.** The [S31 TRM v0.3,
p. 1121][tdm-rx] says disabled channels do not enter the RX FIFO.
ESP-IDF 6.1 [sizes DMA][tdm-driver] by enabled channels but [sets the
frame length][tdm-hal] from total slots. The [part format][layout]
carries total slots and no mask. With four 16-bit slots and two enabled,
a 256-byte read should contain 64 selected pairs. In emulation it held
32 groups of four words. This also happened with direct WAV input,
isolating the discrepancy from [codec behaviour](audio-clocks.md#duplex-comparison).

**Reproduce without a custom part.** In a disposable copy of
[the diagnostic](../firmware/diagnostic/main/audio.c) add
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
to the [native command](#native-control). The WAV takes over RX. After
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

[tdm-rx]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=1121
[tdm-driver]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_i2s/i2s_tdm.c#L133-L167
[tdm-hal]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_i2s/i2s_hal.c#L364-L394

### ADC

After rebuilding, run `node --test --test-name-pattern ADC2 tests/firmware/diagnostic.test.ts`.
In a [native session](#native-control), send `part battery input set:position=40`
on the control connection, then type `V` in the emulator terminal. Each V
requests one conversion before the usual `sync 86` response. Expect
`ADC gpio=51 unit=2 channel=1 raw=3646`.

The [potentiometer][adc-source] drives GPIO51 directly in 33 mV steps.
The test checks both the drive trace and the guest output. Equivalent
rail values assume the [ideal divider](hardware.md#switched-supply-and-adc).
Zero and overrange are emulation-only controls.

| Position (%) | Equivalent VCC_OUT (mV) | GPIO51 (mV) | Guest raw code |
| ---: | ---: | ---: | ---: |
| 0 | 0 | 0 | 2197 |
| 40 | 3300 | 1320 | 3646 |
| 45 | 3712.5 | 1485 | 3827 |
| 51 | 4207.5 | 1683 | 4045 |
| 60 | 4950 | 1980 | 4371 |
| 61 | 5032.5 | 2013 | 4393 |

Returning to 40% restored 3646. Moving only the wiper to GPIO50 left
every GPIO51 reading at 2197. The expected codes use the [emulator’s
±2000 mV range][adc-span] and [ESP-IDF’s S31 high code][adc-high] of
4393 with linear interpolation, rounding and saturation. A separate
sweep of all 101 positions matched this model on esp-emu 1.7.0. The pinned
[ESP-IDF 6.1 target][adc-cali] returned `ESP_ERR_NOT_SUPPORTED` from
`adc_cali_check_scheme`. Treat these as emulator codes. Physical gain,
offset and clipping remain unverified.

[adc-source]: https://github.com/espressif/esp-emulator/blob/v1.7.0/examples/parts/potentiometer/README.md
[adc-span]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/PARTS.md#L369-L376
[adc-high]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_adc/test_apps/adc/main/test_common_adc.h#L122-L128
[adc-cali]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_adc/esp32s31/include/adc_cali_schemes.h

### DRV2605L

After rebuilding the part and guest, run `npm run diagnostic`. Before
`ready` the guest reads back the internal trigger mode, LRA library and
sequence on the shared touch bus. Expect this line on USB Serial/JTAG.

```text
DRV2605L mode=0 library=6 sequence=82,84,00 go=1,0 cancel=1,0
```

Two [wait entries](hardware.md#haptic-driver) total 60 ms. The
guest samples GO after roughly 35 and 75 virtual ms. It then starts
effect 1, a 100 ms wait and effect 1 again, reads GO high, cancels and
reads it low. The native test also checks the requests and replies at
0x5A. `npm test` checks the exact virtual deadlines, sequence limits,
retrigger, clock rewind, standby and reset.

### SDMMC

At boot the ESP-IDF guest probes [slot 0](hardware.md#reconciling-the-sources)
before starting the display. After rebuilding the board and guests, run
`node --test --test-name-pattern SDMMC tests/firmware/diagnostic.test.ts`.

- With a temporary 512 KiB raw image, the guest reads sectors 7 and 8 in
  one request. Node computes CRC32 over the two distinct sectors independently
  of the guest’s ROM routine. Expect `SDMMC slot=0 width=4 ctype=1 ssr=2 crc=644103cf`.
- Without `--sd`, expect `SDMMC init ESP_ERR_TIMEOUT`, normal readiness and
  a USB Serial/JTAG reply to Q. A timeout alone cannot identify a missing
  card. Moving the image to slot 1 produced the same timeout.

The [launcher](../tests/firmware/native.ts) attaches images read-only.
Other runs keep the blank 64 MiB FAT16 card. The probe reads raw blocks
without mounting or formatting a filesystem.

On esp-emu 1.7.0, changing only the slot width to one bit preserved the
CRC and the card’s SD Status width field (`ssr=2`). ESP-IDF’s selected
width fell to 1 and the [controller’s CTYPE register][ctype] changed from
1 to 0. The test checks both settings. This verifies the guest’s four-bit
configuration and data delivery. Individual data lines remain unverified.

#### Replace a card between reads

Send `S` over USB Serial/JTAG to run the boot probe again. Each probe
initialises the host, slot and card, then [releases the slot][sd-release]
even if card initialisation times out. On sheet `PWR`, CARD1 pin 2
(`CD/DAT3`) carries D3. The separate `SWITCH` pin 9 is marked unconnected.
The [BSP][sd-bsp] also disables card detect. The guest discovers an
empty slot when it probes.

ESP-IDF 6.1 [drives D3 high][sd-d3] during setup. [Slot removal][sd-remove]
disables that output but leaves its GPIO reservation. Both reprobes
warned of a GPIO23 conflict until the diagnostic called
[`gpio_reset_pin`][sd-reset] after teardown. Reset the [fixed D3 pad][sd-pads]
for the selected slot. Using the caller’s GPIO23 in the slot 1 comparison
left GPIO38 reserved. Both CRCs stayed the same after cleanup.

The SDMMC test uses one running guest. Only sectors 7 and 8 differ
between images A and B. Wait for each reply before the next step.

| Action | Guest output |
| --- | --- |
| Boot with A on slot 0 | Four-bit read, CRC `644103cf`, then `ready` |
| [Eject][sd-control] with `sd eject slot`, send `S` | `SDMMC init ESP_ERR_TIMEOUT`, then `sync 83` |
| Send `Q` while empty | `sync 81` |
| Run `sd insert replacement.img,ro,slot=0`, send `S` | Four-bit read, CRC `2491fd42`, then `sync 83` |
| Send `Z` | `sync 90` |

The test checks the reports in order with sequence numbers 0–4.
Changing only the insert command to use `card.img` again returned
`644103cf` and failed the second CRC check. Restoring B passed.
This covers idle replacement on esp-emu 1.7.0. Removal during a transfer,
filesystem recovery and physical contact timing remain untested.

#### Can the same pins select either slot?

Sheets `PWR` (CARD1) and `S31` route the socket to GPIO20–25. The ZIP
demo's `device/sd_card.c` uses [ESP-IDF's S31 default, slot 0][default-slot].
The [BSP][sd-bsp] explicitly selects slot 1. [Board Manager 0.7.3~1][bm]
copies that value into the host configuration. On S31 [neither slot
supports GPIO matrix routing][sd-ll]. The [driver][sd-host] uses the
[slot's fixed pads][sd-pads] even when the caller supplies pin numbers.

To compare, change only `host.slot` in `probe_sdmmc`, rebuild the guest
and boot each image with the same test card attached first with
`--sd card.img,ro,slot=0` and then with `slot=1`. On esp-emu 1.7.0,
`gpio_get_io_config` after `sdmmc_host_init_slot` showed the following
groups changing from their initial mux settings.

| Guest slot | Pads configured | Card on 0 | Card on 1 |
| --- | --- | --- | --- |
| 0 | GPIO20–25 | CTYPE 1, CRC 644103cf | timeout |
| 1 | GPIO35–40 | timeout | CTYPE 2, CRC 644103cf |

Changing only the slot 0 guest’s CLK field to GPIO39 also left the pad group
and CRC unchanged. Matching the virtual card to a slot 1 guest can hide a board
wiring error. Keep slot 0 for the F318. Confirm the delivered revision
and probe CLK, CMD and D0–D3 during a read before claiming physical support.

#### Does the card require a routed clock?

**esp-emu 1.7.0 delivered data with CLK disconnected in the guest.**
The [register snapshots](#guest-pad-readback) showed CTYPE 1 and mux 4
on GPIO20–25 for factory playback, CTYPE 2 and mux 4 on GPIO35–40 for
GUITION’s SD test. The other group read mux 0 in each run. Both set bit 0 of CNNT_IO_MUX_CTRL.

The [pin header][sd-pads] names function 0 for slot 0 and 4 for slot 1.
The [driver][sd-func] writes [function 4][sd-ll] for both slots and
[enables the dedicated path][sd-ded] at controller setup.
[Espressif TRM v0.3 §7.7][sd-trm]
describes this bit as switching **all** GPIO20–25 away from the generic
mux. Thus a mux value alone cannot establish which pads carry the clock.
The manual still lists its SDHOST chapter as pending.

To reproduce in emulation, use a disposable copy of `probe_sdmmc`.
After card initialisation repeat the two-sector read five times, clearing
the destination first. Read back both words before and after each read.
Change only GPIO24's mux (bits 14–12 at `0x20582060`), then the dedicated
selector (bit 0 at `0x205883f4`), then restore them in reverse order.

| Dedicated bit | GPIO24 mux word | First sector | Card A CRC | Card B CRC |
| ---: | --- | ---: | --- | --- |
| 1 | 0x4e02 | 7 | 644103cf | 2491fd42 |
| 1 | 0x1e02 | 9 | f345d8c4 | 055a3507 |
| 0 | 0x1e02 | 11 | 02cef782 | 288e229e |
| 1 | 0x1e02 | 13 | 78f42add | ab24a8b2 |
| 1 | 0x4e02 | 15 | 493ba64f | c0540bc9 |

Extend the [test pattern](../tests/firmware/diagnostic.test.ts) from
sector 7 through 16 without restarting the byte index. Boot once per
card. All ten CRCs matched Node's CRC32. In the middle row GPIO24
selected ordinary GPIO (GPIO_FUNC24_OUT_SEL_CFG at `0x20583b54` read
256, GPIO_ENABLE at `0x20583034` had bit 24 clear).
Both runs still reported four-bit mode and replied to Q. Reading
sectors 7–8 every time also preserved both original CRCs. The slot
comparison tests controller and card selection. It cannot detect this
disconnected clock configuration.

#### Who controls CLK after teardown?

**ESP-IDF 6.1 left the dedicated selector set. The virtual GPIO still
worked.** On Apple Silicon, esp-emu 1.7.0 delivered GPIO24 pulses to a
passive part with the selector both set and clear. The [S31 manual,
§7.7.1][sd-trm] assigns GPIO20–25 as a group to the dedicated path
when set. A successful virtual toggle cannot establish that a physical
peripheral can reclaim GPIO24. Keep the board on slot 0. On GUITION’s
`S31` and `PWR` sheets, U1 pin 32 (SDIO_CLK) connects to CARD1 pin 5
via SDMMC_SCK. GPIO39 goes to FPC1 pin 14 on `CONN`, pin 18 on `P_CONN`.

The [host setup][sd-ded] selects that group before slot initialisation.
[Removing the slot][sd-remove] calls
[`gpio_output_disable`][sd-oe] on CLK. This selects GPIO function 1
and software output enable. [Deleting the controller after the last slot][sd-delete]
[gates the bus clock][sd-gate] and [powers down memory][sd-hal].
None clears the dedicated selector. Even a slot 1 probe therefore
leaves a setting that affects the slot 0 group according to the manual.

Both guests reproduced the [slot comparison](#can-the-same-pins-select-either-slot)
and timed out with no card. All six cases followed the same sequence
on the fixed CLK (GPIO24 for slot 0, GPIO39 for slot 1).
These are first-boot register words in hex, except for the individual
bits. The other clock's mux stayed at 0x0002 through deinit.

| Stage | Dedicated bit | IO MUX | OUT_SEL_CFG | GPIO enable |
| --- | ---: | ---: | ---: | ---: |
| Before host init | 0 | 0002 | 100 | 0 |
| After host init | 1 | 0002 | 100 | 0 |
| Slot ready, then read or timeout | 1 | 4e02 | 100 | 0 |
| After slot deinit and again after D3 reset | 1 | 1e02 | 500 | 0 |
| Reset CLK | 1 | 1d02 | 500 | 0 |
| Configure CLK as GPIO input/output with pull-up | 1 | 21f02 | 500 | 1 |

Both [output words][sd-out] select signal 256. Bit 10 changes the
enable source. Check ESP-IDF's [reservation mask][sd-mask] separately
with `esp_gpio_is_reserved(1ULL << pin)` from
`esp_private/esp_gpio_reserve.h` for each of GPIO20–25 and GPIO35–40.
Only D3 (GPIO23 or GPIO38 respectively) was reserved at slot setup and
teardown. The diagnostic’s [D3 reset](#replace-a-card-between-reads)
cleared it. CLK was unreserved both before and after the read.
Calling [`gpio_config`][sd-config] for GPIO output
reserved it. Switching to input kept that reservation until pin reset.

**Reproduce in emulation only.** In a disposable copy of
[`probe_sdmmc`](../firmware/diagnostic/main/main.c), print snapshots
at the stages above. Read `CNNT_PAD_CTRL.ctrl.sdio_pad_pin_ctrl_ded_sel`
from `soc/cnnt_io_mux_struct.h` (bit 0 at 0x205883f4). For GPIO24/39
read mux 0x20582060/0x2058209c, output 0x20583b54/0x20583b90 and
enable bit 24/7 at 0x20583034/0x20583040 respectively.

1. After D3 cleanup, exercise GPIO24 then GPIO39, one at a time.
   Reset the pin, set its latch low and call `gpio_config` as above.
   Write low for four ticks, then twice write high for three ticks
   (GPIO24) or five (GPIO39) and low for four. Use `gpio_set_level`
   and `vTaskDelay` with the diagnostic’s 1 kHz tick.
2. Repeat the writes after each change. Use `gpio_set_direction` for
   input only, then input/output. Clear only the dedicated bit, then
   set it again. Finally reset the pin. The selector affects all six
   pads, so these writes belong only in the isolated experiment.
3. Rebuild for each [guest slot](#can-the-same-pins-select-either-slot).
   Use the [native command](#native-control) with `--console usb-jtag`
   and `--cosim-log trace.jsonl --cosim-log-filter GpioLevel`. Replace
   the blank card with [card A](../tests/firmware/diagnostic.test.ts)
   (`sdImage(0).card`). For each guest independently run
   `--sd card.img,ro,slot=0`, then `--sd card.img,ro,slot=1`, then omit
   `--sd`. The [test launcher](../tests/firmware/native.ts) fixes slot 0
   and needs `card: null` for an empty socket.
   Filter by pin (the trace uses `part: "*"`).
   Count high intervals within 0.1 ms of the requested
   width. Each pin yielded **2, 0, 2, 2, 2** pulses across the five bursts.
   The input-only interval stayed high. The writes alone produced no train.
4. Repeat with a passive [Wasm part][sd-watch] claiming
   `watches((1u64 << 24) | (1u64 << 39))`. Time rising to falling edges
   in `on_pins`. All six runs reproduced the board-only traces' counts.
   After `ready`, send Q, S and Z in order, waiting for `sync 81`,
   `sync 83` and `sync 90`. S repeated the same CRC or timeout and
   raised each count from 8 to 16 without a reservation warning.
   Skipping just the GPIO24 re-enable in the matching slot 0 run
   failed the first count check with 2 and 8. Restoring the byte-identical
   guest passed with 8 and 8.

[sd-oe]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_gpio/src/gpio.c#L217-L224
[sd-delete]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L407-L421
[sd-gate]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L847-L858
[sd-hal]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_sd/sdmmc_hal.c#L20-L24
[sd-mask]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hw_support/esp_gpio_reserve.c#L13-L28
[sd-config]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_gpio/src/gpio.c#L381-L405
[sd-out]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/gpio_reg.h#L17026-L17064
[sd-watch]: https://github.com/espressif/esp-emulator/blob/b6a3fa9c29d4c1f4ae53bf5849239dbc34f92b08/esp-part/src/lib.rs#L87-L100
[sd-func]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L1177-L1183
[sd-ded]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L110-L113
[sd-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=347

[default-slot]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/legacy/include/driver/sdmmc_default_configs.h#L25-L32
[sd-bsp]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/jc3636f318/board_devices.yaml#L122-L147
[sd-release]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/legacy/src/sdmmc_host.c#L155-L170
[sd-d3]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L1376-L1395
[sd-remove]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L374-L405
[sd-reset]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_gpio/src/gpio.c#L496-L515
[sd-control]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/HOST-INTERFACES.md#host-control-channel
[bm]: https://github.com/espressif/esp-board-manager/blob/a00b85b22c28831693529a6af01a1f842529ae3b/esp_board_manager/devices/dev_fs_fat/dev_fs_fat_sub_sdmmc.c#L55-L89
[sd-ll]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_sd/esp32s31/include/hal/sdmmc_ll.h#L91-L92
[sd-host]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_sdmmc/src/sd_host_sdmmc.c#L1315-L1348
[sd-pads]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_hal_sd/esp32s31/include/soc/sdmmc_pins.h#L9-L23
[ctype]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/sdmmc_struct.h#L245-L265

## Rust display and touch

After rebuilding the board and guests, run both checks with
`node --test --test-name-pattern 'esp-hal panel' tests/firmware/diagnostic.test.ts`.
The [blocking guest](../firmware/esp-hal/src/bin/panel.rs) uses GPIO13
for [chip select](display.md#rust-chip-select-and-data-direction) and
polls I²C0 on GPIO10/11 independently of the interrupt probe.

1. Check the guest's pin readback, display registration, seven SPI writes
   and [red and green pair](display.md#independent-checks) at `D13 PANEL`
   without waiting for touch. Substituting `(0x02, DataMode::SingleTwoDataLines)`
   for `(0x32, DataMode::Quad)` preserved the pixels but failed the opcode check.
2. Expect ID 181 at 7-bit address 0x15, a white marker at (261, 151),
   then (152, 267), then only the original pair. After release send Z
   and expect `D13 RX 5a`. The test compares the raw touch reports,
   all 19 SPI writes and the complete RGBA images. Rust reported D0
   on GPIO14 at both widths before and after I²C setup.

For each control change one pin in `dist/board/board.json`, repeat the
checks, then run `npm run build` and repeat with the original pins.
Both checks passed after each restoration on Apple Silicon.

| Change under `parts` | Observed with esp-emu 1.7.0 |
| --- | --- |
| `display.pins.CS` 13 → 26 | No display requests or initial pair. Touch and the UART challenge still worked. |
| `touch.pins.SDA` 10 → 26 | The initial pair passed. The ID read failed with an address NACK and no request reached the touch part. |

## Rust interrupt control

Run `FIRMWARE=.local/poll.bin node dist/host/main.ts --headless`. After
`D13 HAL READY V1`, type Q and press Return. Expect `D13 RX 51` on UART0.
The [polling guest](../firmware/esp-hal/src/bin/poll.rs) also observes both
GPIO2 edges in the automated test.

**A passing suite includes one expected timeout.** The
[interrupt probe](../firmware/esp-hal/src/bin/isr.rs) listens on GPIO2.
The test uses a stock push button on a minimal board to isolate the
interrupt path. It runs three trials.

1. With the button on GPIO3, the guest answers Q before the press and Z afterwards.
2. On GPIO2, Q succeeds but the response to Z times out after 40 ms of virtual time.
3. Back on GPIO3, both responses must succeed again.

Keep the control until an unassisted GPIO2 press produces both
`D13 ISR 1` and the subsequent `D13 RX 5a`. The ISR increments a counter
after checking and clearing the interrupt. The main loop prints that count.

### Where dispatch stops

On Apple Silicon with esp-emu 1.7.0, both the stock button and F318 dial B
latched GPIO2. The CPU repeatedly entered the [esp-hal 1.3.0 dispatcher][hal]
with all six core 0 matrix status words clear. GPIO is source 61, so the
dispatcher needs bit 29 of word 1. The guest loaded zero from `0x205852ac`
**before** applying its mask (`0xffffffff`). This agrees with the Linux
[upstream report][irq] using a different interrupt source.

| Guest | GPIO2 status and dispatch | After Q and the press |
| --- | --- | --- |
| Rust polling | Interrupt disabled, both status bits clear | Dial low then high, UART0 answers Z |
| Rust interrupt | Raw and enabled bits set, dispatcher skips `falling` | No count or Z reply |
| ESP-IDF | [GPIO service][idf-gpio] reads status 4 directly and clears it before `edge(2)` | Both dial edges, USB Serial/JTAG answers Z with `sync 90 1 0` |

Supplying only the missing bit in the loaded CPU register once reached
`falling`, printed `D13 ISR 1` and answered Z within 40 virtual ms on both
boards. Repeating the stock button trial without the edit restored the
timeout. This isolates the failure to the matrix status seen by the guest.
The unassisted run still fails.

### Reproduce the matrix check

After the [public build](#full-public-verification), run `npm run diagnostic`
for the unmodified controls. To inspect the dial case separately, save
this native script as `.local/irq.json`.

```json
{
  "name": "GPIO2",
  "steps": [
    { "wait-serial": { "text": "READY V1", "timeout": "3s" } },
    { "write-serial": "Q" },
    { "wait-serial": { "text": "D13 RX 51", "timeout": "500ms" } },
    { "control": "part dial input b" },
    { "delay": "180ms" },
    { "write-serial": "Z" },
    { "wait-serial": { "text": "D13 RX 5a", "timeout": "40ms" } },
    { "delay": "20ms" }
  ]
}
```

```sh
ESP_EMU_DISABLE_AUTOUPDATES=1 dist/esp-emu --chip esp32s31 --console uart0 \
  --firmware .local/isr.bin --cosim-board dist/board/board.json \
  --net user,restrict=yes --script .local/irq.json --gdb 1234 --gdb-halt
```

In another terminal, open the matching ELF with
`riscv32-esp-elf-gdb firmware/esp-hal/target/riscv32imafc-unknown-none-elf/release/isr`.
The guest setup installs GDB under `.local/idf-tools/tools/riscv32-esp-elf-gdb/`.
Check the disassembly first. Addresses and registers below are build-specific.
The first breakpoint follows the status load `lw a5,0(a1)` in
`handle_interrupts`. The second is the entry to `__esp_hal_internal_falling`.

```gdb
target remote 127.0.0.1:1234
disassemble /r handle_interrupts
info line isr::__esp_hal_internal_falling
break *0x2f0016d6 if $a1 == 0x205852ac
break *0x40004050
continue
x/wx 0x20583074
x/wx 0x205830a4
info registers a5
continue
delete breakpoints
detach
```

Expect `GPIO_STATUS` and `GPIO_INT_0` to contain 4, `a5` to contain zero
and the first breakpoint to repeat. Restart both processes and insert
`set $a5 = $a5 | 0x20000000` immediately before the second `continue`.
Expect the second breakpoint and both serial records after detaching.
Repeat without the edit. Remove `.local/irq.json` when finished.

[hal]: https://github.com/esp-rs/esp-hal/blob/7d67ff719af9d2b1cc31131898a4b76b110c7107/esp-hal/src/interrupt/riscv.rs#L659-L695
[irq]: https://github.com/espressif/esp-emulator/issues/112
[idf-gpio]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_driver_gpio/src/gpio.c#L517-L555

## Factory acceptance

Use these local checks to catch regressions across multiple peripherals
with an unmodified guest. A changed screen or serial message is a clue.
Trace the input, bus traffic and output, then isolate any discrepancy
with a [diagnostic guest](#esp-idf-observations) before changing the
board. Keep application-specific expectations in the factory tests.

The [native tests](../tests/firmware/factory.test.ts) and
[Chrome test](../tests/browser/factory.test.ts) use the [V1.0 captures](evidence/README.md).
The [reference reader](../tests/firmware/references.ts) complements RGB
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
the LRA bit and selects mode 0. With the [TI reset value](hardware.md#haptic-driver)
it read `0x36` and wrote `0xB6`. The original zero-filled fixture gave
`0x00` and `0x80`. This checks startup only.

The 27-minute digest came from a visually checked sequence with turns
400 ms apart. The menu digest covers three icon rectangles from a separate
successful swipe. Preserve the original captures. For new references,
record the firmware identity, inputs and independent observations.

### Factory PSRAM

The [S31 default][psram] explains the 16 MB reported in the original
[boot log](evidence/boot-excerpt.txt). To test the alternatives in the
[board sources](hardware.md#reconciling-the-sources), use a fresh copy
of the same V1.0 image and the blank read-only card in slot 0 for each
[native run](#native-control). Vary only `--psram-size` in the order
`16M`, `8M`, `32M`, `16M`. Capture the clock 1,300 virtual ms after
`BOOT_FINISHED`, send `part dial input b` and capture the timer 500 ms later.

On Apple Silicon with esp-emu 1.7.0, all four boots reported the requested
size and `SPI SRAM memory test OK`. The [reference regions](../tests/firmware/references.ts)
matched `clock.png` and `start.png` (25 minutes) byte for byte each time.

**Playback and replay.** Run `npm run factory:media` locally with the
same V1.0 image. The [test](../tests/firmware/media.test.ts) uses a fresh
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
[speaker mix](hardware.md#speaker-and-headphones) matched sample by sample.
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

[psram]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/CLI.md#psram-size

### Factory playback pause

**I²S kept delivering 256-frame buffers at 44.1 kHz during silence.**
Both channels contained zeros. When playback resumed, the first active
frame matched the next source frame. Check timing and content separately.
Run `npm run factory:pause` locally after the [factory setup](#factory-psram).
The [probe](../tests/firmware/pause.test.ts) boots a fresh 16 MiB session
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

[pause-clock]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/HOST-INTERFACES.md#host-control-channel
[pause-drive]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1437-L1450
[pause-i2s]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L1110-L1123

### Factory player controls

Run `npm run factory:player` locally to check that touch and GPIO inputs
lead to the expected display pixels, SD file selection, stereo I²S data
and mono output in one session. Compare the audio with the generated
PCM even when the screen and serial log agree.

The [test](../tests/firmware/player.test.ts) uses V1.0, 16 MiB PSRAM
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

With the [local V1.0 image](evidence/README.md#source-identity), run
`node --test --test-name-pattern 'factory WAV' tests/firmware/factory.test.ts`.
The [fixture](../tests/firmware/music.ts) puts a generated stereo PCM file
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
([ES8389 registers](hardware.md#codec-controls), pp. 26–28). GPIO49 went
low then high. Neither the codec settings nor GPIO49 changed during playback.

A [high trace level][gpio-level] can also mean a released pad. In a longer
run, GDB read GPIO_OUT1 = `0x00020c00`, GPIO_ENABLE1 = `0x20037c00` and
GPIO_FUNC49_OUT_SEL_CFG = `0x100` after the playback message. Bit 17 in
both [upper GPIO registers][gpio-bank] and [selector 256][gpio-route]
confirm an enabled high GPIO output in the emulator.

**Speaker.** The [empty-jack model](hardware.md#speaker-and-headphones)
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

[music-zip]: https://pan.jczn1688.com/directlink/1/HMI%20display/JC3636F318_knob_EN.zip
[gpio-level]: https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/esp_cosim.proto#L273-L298
[gpio-bank]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/gpio_reg.h#L83-L248
[gpio-route]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/register/soc/gpio_reg.h#L18299-L18322
