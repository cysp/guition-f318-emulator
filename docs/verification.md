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
| Factory behaviour or reference data | Set up V1.0 and rebuild any changed runtime | `npm run factory` with Chrome |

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
`build/diagnostic.sdkconfig` from tracked defaults. It leaves a local
`sdkconfig` alone. Python package versions can vary within ESP-IDF’s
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

Investigate any change to this sequence, including a successful Z on GPIO2.
The comparison isolates an interaction between esp-emu 1.7.0 and esp-hal
1.3.0. Its cause remains unknown.

## Factory acceptance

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

The 27-minute digest came from a visually checked sequence with turns
400 ms apart. The menu digest covers three icon rectangles from a separate
successful swipe. Preserve the original captures. For new references,
record the firmware identity, inputs and independent observations.
