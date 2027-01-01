# Input and display probes

## Comparing the decoders

The replay used Clang to compile the C decoders and supplied synthetic
GPIO samples in place of hardware reads. The F118 and F318 archives contain
identical `demo/components/knob/iot_knob.c` files with SHA-256 digest
`ea55891282c10f4da491e19fd6504a8e2ed4e1660b8edc979ada61fb7f069d00`.
The GUITION demos and [Espressif knob 1.1.0][kn] used one debounce tick.

Both inputs started high, with direction reversal disabled. Each digit
encodes one sample as `2A + B`. The last three columns show the change in count.

| Stimulus | Samples | GUITION demos | [BSP test][kt] | Espressif knob |
| --- | --- | ---: | ---: | ---: |
| A pulse | 331111333 | −1 | −1 | 0 |
| B pulse | 332222333 | +1 | +1 | 0 |
| One low sample on A | 3331333 | −1 | 0 | 0 |
| A still held | 3333111111 | 0 | 0 | 0 |
| Quadrature control | 331111000022223333 | 0 | 0 | +2 |

The [BSP test][kinit] samples every 3 ms and requires two low samples
before release. The ZIP demos sample every 2 ms. A short pulse can therefore
register in one decoder and disappear in another. The replay cannot establish
contact bounce or minimum physical pulse width.

## Rust display and touch

After rebuilding the board and guests, run both checks with
`node --test --test-name-pattern 'esp-hal panel' tests/firmware/diagnostic.test.ts`.
The [blocking guest](../../firmware/esp-hal/src/bin/panel.rs) uses GPIO13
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
The [polling guest](../../firmware/esp-hal/src/bin/poll.rs) also observes both
GPIO2 edges in the automated test.

**A passing suite includes one expected timeout.** The
[interrupt probe](../../firmware/esp-hal/src/bin/isr.rs) listens on GPIO2.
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

After the [public build](../verification.md#full-public-verification), run `npm run diagnostic`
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
[kinit]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_accessories.c#L240-L271
[kn]: https://github.com/espressif/esp-iot-solution/blob/5f9cb98ae4d0e8153c4b4d1accf471214e5b6fe8/components/knob/iot_knob.c#L75-L206
[kt]: https://github.com/Guition-JC/Guition/blob/df479feaa903231bcdd60217b66647a6c8fce183/components/board/guition_boards/examples/guition_boards_test/main/test_accessories.c#L91-L115
