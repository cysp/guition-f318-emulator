# Source-level debugging with GDB

Run [esp-emu’s GDB stub][stub] in a separate process with the same assembled
F318 board. Give the emulator a disposable copy of the merged flash image
and give GDB the matching application ELF. Keep the original source tree
available. The viewer’s **Pause view** only pauses log display.

## Build a known pair outside the repository

After [public setup and guest builds](verification.md#full-public-verification),
run these commands from the repository root. They copy Espressif’s
[generic GPIO example][example] from pinned ESP-IDF 6.1 without changing
its source. Configure GPIO2 and GPIO3 for the dial and GPIO7 and GPIO18
as outputs. This example toggles backlight and panel reset without
initialising the display. Expect serial output and a blank display.
Use this configuration only in emulation.

```sh
work=$(mktemp -d)
build="$work/generic_gpio/build"
(
  set -e
  export IDF_TOOLS_PATH="$PWD/.local/idf-tools"
  source .local/idf/export.sh
  export IDF_COMPONENT_MANAGER=0 CMAKE_BUILD_PARALLEL_LEVEL=4
  cp -R "$IDF_PATH/examples/peripherals/gpio/generic_gpio" "$work/"
  cd "$work/generic_gpio"
  printf '%s\n' CONFIG_GPIO_INPUT_0=2 CONFIG_GPIO_INPUT_1=3 \
    CONFIG_GPIO_OUTPUT_0=7 CONFIG_GPIO_OUTPUT_1=18 >pins.defaults
  idf.py --preview -D IDF_TARGET=esp32s31 -D SDKCONFIG_DEFAULTS=pins.defaults merge-bin
)
```

Check the pair before trusting source locations. For this build,
`build/flash_args` places the application at `0x10000`. The [application
descriptor][descriptor] starts at byte 32 of the application and stores
the ELF SHA-256 at offset 144 within the descriptor.

```sh
python3 - "$build" <<'PYTHON'
import hashlib, pathlib, sys
root = pathlib.Path(sys.argv[1])
flash = (root / "merged-binary.bin").read_bytes()
app = (root / "generic_gpio.bin").read_bytes()
digest = hashlib.sha256((root / "generic_gpio.elf").read_bytes()).digest()
if flash[0x10000:0x10000 + len(app)] != app or app[176:208] != digest:
    sys.exit("Image and ELF do not match")
print("Matched", digest.hex())
PYTHON
```

## Step across a peripheral write and catch an input

Save this [native script](verification.md#native-control) as `$work/steps.json`.
It turns the dial after the first output change and checks both GPIO2
edges and continued execution.

```json
{
  "name": "external GPIO",
  "steps": [
    { "wait-serial": { "text": "cnt: 1", "timeout": "3s" } },
    { "control": "part dial input b" },
    { "wait-serial": { "text": "GPIO[2] intr, val: 0", "timeout": "500ms" } },
    { "wait-serial": { "text": "GPIO[2] intr, val: 1", "timeout": "500ms" } },
    { "wait-serial": { "text": "cnt: 2", "timeout": "2s" } }
  ]
}
```

Start the emulator. Keep the debug port on a trusted local machine.

```sh
echo "$build"
cp "$build/merged-binary.bin" "$work/flash.bin"
ESP_EMU_DISABLE_AUTOUPDATES=1 dist/esp-emu --chip esp32s31 \
  --firmware "$work/flash.bin" --elf "$build/generic_gpio.elf" \
  --cosim-board dist/board/board.json --sd dist/resources/card.img,ro,slot=0 \
  --net user,restrict=yes --console uart0 --script "$work/steps.json" \
  --gdb 1234 --gdb-halt
```

In another terminal at the repository root, set `build` to the printed
directory. Run the installed RISC-V GDB with the application symbols.

```sh
.local/idf-tools/tools/riscv32-esp-elf-gdb/*/*/bin/riscv32-esp-elf-gdb -nx "$build/generic_gpio.elf"
```

```gdb
target remote 127.0.0.1:1234
break gpio_example_main.c:128
continue
print cnt
x/wx 0x20583004
next
x/wx 0x20583004
disable 1
break gpio_isr_handler
continue
print arg
x/wx 0x20583064
delete breakpoints
detach
```

On Apple Silicon with esp-emu 1.7.0, line 128 stopped with `cnt = 1`.
Stepping to line 129 changed `GPIO_OUT` from 0 to `0x80` (GPIO7 high).
The ISR stopped with `arg = 2` and bit 2 of `GPIO_IN` low. Detaching resumed
the CPU. UART0 printed GPIO2 values 0 then 1, followed by `cnt: 2`. All five
script steps completed. These are emulated register and guest observations.
To restart, quit GDB and repeat both launch blocks with a fresh flash copy.
Both runs gave the same results. Remove the temporary build after debugging.

## Halts and host deadlines

Native script waits use virtual time. The [host](../host/session.ts)
uses a [five-second wall-clock deadline](../host/control.ts) per command.
To isolate this difference, a temporary launcher added `--gdb` and `--elf`
to the installed host’s native arguments. For the running-session trials, attach after
`cnt: 0`, stop at line 128 and hold there with GDB’s `shell sleep N`.
Issue the indicated `Machine.command()` during the pause, then detach
and check both serial output and the next clock request. Each session
used one control connection without browser polling.

| Experiment | Observed result |
| --- | --- |
| Start with `--gdb-halt` and no debugger | The initial clock request timed out and startup failed. |
| Halt for one second with `part clock` pending | The reply arrived on resume and later requests succeeded. |
| Halt for six seconds with no request pending | The connection remained usable. |
| Halt for seven seconds with `part clock` pending | The request failed after five seconds. Serial output resumed on detach. Further commands on that connection failed. |
| Send `part dial input b` during a six-second halt | The host reported a deadline error. On resume, the guest still reported both edges. |

**Do not automatically retry a timed-out input.** The guest may already
have received it or may process it later. After the clock timeout,
`Session.restart()` reaped the old process, booted again at `cnt: 0` and
restored clock replies. Reattaching GDB caught the next dial interrupt.
A process restart loses the previous guest state.
Before adding viewer debugging controls, define how to suspend command
submission, account for outstanding input and recover after a halt.

[stub]: https://github.com/espressif/esp-emulator/blob/v1.7.0/docs/guides/CLI.md#L59-L60
[example]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/examples/peripherals/gpio/generic_gpio/main/gpio_example_main.c#L58-L130
[descriptor]: https://github.com/espressif/esp-idf/blob/fff9895c82d744c7237be8847347bdd1b07c6643/components/esp_app_format/include/esp_app_desc.h
