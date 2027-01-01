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
| Changes affecting factory integration or reference data | Set up V1.0 and rebuild any changed runtime | `npm run factory` with Chrome. For music also run [factory:media](experiments/factory.md#factory-psram), [factory:pause](experiments/factory.md#factory-playback-pause) and [factory:player](experiments/factory.md#factory-player-controls) |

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

## Reproduce a result

Run from the repository root. Use the [build matrix](#choose-the-checks)
above before following a probe. Each record identifies its guest and
the observation that distinguishes a working path from a false positive.

| Question | Experiment |
| --- | --- |
| Which signals reached the guest? | [ESP-IDF transcript and images](#esp-idf-observations), [pad readback](#guest-pad-readback) |
| Did SPI deliver the intended pixels? | [Display transfers](experiments/display.md), [Rust display and GPIO](experiments/input.md#rust-display-and-touch) |
| Which dial edges count? | [Decoder replay](experiments/input.md#comparing-the-decoders) |
| Did touch miss the scan or the read? | [Touch timing](experiments/touch.md) |
| What survived reset, sleep or card removal? | [Peripheral resets](experiments/display.md#separate-resets), [flash and SDMMC](experiments/storage.md), [sleep, ring, ADC and haptics](experiments/power-and-feedback.md) |
| What crossed I²S? | [Codec probes](experiments/audio.md), [clocks and slots](experiments/audio-clocks.md) |
| What do unmodified guests observe? | [GUITION examples](experiments/guition.md), [V1.0 acceptance](experiments/factory.md), [player timing](experiments/factory-playback.md) |

For a new [investigation](roadmap.md), predict an observable difference
from the [hardware evidence](hardware.md#reading-the-evidence). Specify
guest pins independently of the board file. Trace the smallest stimulus
through the peripheral and check the next guest response. Vary one cause
at a time, then exercise the combined path. Compare another framework
when it exposes a different transaction or lifecycle. Keep private images,
captures and generated artefacts out of Git.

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
| [`panel` on R](experiments/display.md#register-readback) | MADCTL | COLMOD | Image mode |
| `sync` | Received byte | Dial count | Touch state |

[The test](../tests/firmware/diagnostic.test.ts) checks the exact transcript,
including a final 100 ms of virtual time to catch extra events. Six full
images check a red guard pixel, a green marker that turns blue when the
count is nonzero, white touch points and the unchanged background. Keep
touch probes clear of the fixed markers.

The bus trace checks reset, backlight PWM, pulses, I²C requests and replies,
and SPI phases. Compare the guest’s `SPI pins` readback with the display
claim and [line reports before and after I²C setup](experiments/display.md#spi-routing).
Misrouting TE must change the second `ready` value to zero.
Moving touch SDA to GPIO26 must cause `ESP_ERR_INVALID_RESPONSE` without
a request reaching the touch part.

### Guest pad readback

Use disposable flash copies, esp-emu 1.7.0, 16 MiB PSRAM and the
[one-file card](experiments/guition.md#sd-card). Add `--gdb 1234` to each native
run. Take a screenshot 250 ms after the [factory player](experiments/factory.md#factory-playback-pause)
reports `Playing`, or 900 ms after releasing the [GUITION test](experiments/guition.md#reproduce)
button (speaker or SD). Allow another 6.8 seconds of guest time. For
the GUITION SD run only, attach the card to slot 1. For the [GUITION
speaker test](experiments/guition.md#speaker) collect raw I²S0 in this run.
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
mux 1 with ENABLE1 bit 16 set. The [R22 conflict](hardware/audio.md#audio-wiring)
therefore matters even for stock firmware. Two factory runs delivered
the same 60,160 matching active frames. GUITION logged DIN 45 but only
configured TX on 47 during the speaker test. Raw I²S0 contained
255,360 frames and the codec saw none.

Both guests selected SPI2 D on
14 and HOLD on 17 (55 and 56). GPIO9 read mux 1 in factory and 0
in GUITION, consistent with the [alternate D3 report](experiments/guition.md#display-and-touch).
See the [clock experiment](experiments/storage.md#does-the-card-require-a-routed-clock)
for the SD pad groups.

[factory-signals]: https://github.com/espressif/esp-idf/blob/0e6b480f858c69862ffb6001d96e9eef74599a6e/components/soc/esp32s31/include/soc/gpio_sig_map.h
[idf-signals]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/soc/esp32s31/include/soc/gpio_sig_map.h#L64-L128
[matrix-trm]: https://documentation.espressif.com/esp32-s31_technical_reference_manual_en.pdf#page=355
[clock-reg]: https://atta.szlcsc.com/upload/public/pdf/source/20250902/D83DF6C36B2B03B18C523F480A71BD56.pdf#page=16
