# How firmware reaches the viewer

The emulator runs a merged ESP32-S31 flash image. The guest configures the
controllers, transfers data and handles interrupts. The host has no knowledge
of the guest’s application framework or screens. Native scripts, headless
sessions and the browser viewer all use the same [board definition](../board.json)
and WebAssembly (Wasm) peripherals.

## One turn, end to end

1. The browser submits **B**. The [host](../host/viewer.ts) checks that the
   tab controls the current session and schedules the turn on the emulated
   clock. The [dial](hardware/inputs.md#dial) requests a low pulse on GPIO2.
2. The guest decides how to respond. If it redraws the screen, its SPI
   writes update the [display controller](hardware/display.md). A command
   acknowledgement alone cannot establish that the guest saw the pulse.
3. Reading the display consumes pending rows. The host uses one reader and
   [applies each update](../host/frame.ts) to a copy of the previous frame.
   This keeps frames already in transit intact. Run a separate native session
   if another tool needs to read the display.
4. Each tab receives a complete square frame. The [viewer](../web/viewer.ts)
   draws it on a canvas, clips the visible area to a circle in device mode
   and acknowledges the draw. A slow tab skips intermediate frames and
   catches up with the latest image. Status and console updates continue
   independently. Use a bus trace to inspect every transition.

The [wire protocol](../shared/protocol.ts) defines the actions a browser
can send and the status fields it receives. The host checks commands and
touch coordinates before queuing them. The browser validates status
messages with Valibot, which Vite bundles into the client. The host imports
only the types. Native tests validate the trace fields they interpret
[separately](../tests/firmware/native.ts).

## Timing and ownership

The first tab to connect controls the board. Transferring control or
disconnecting releases any held contact. The browser limits each wheel event
to six turns. When the host queue reaches 32 pending inputs, the host still
accepts a touch release.

Dial and touch events share a queue so a tap cannot overtake an earlier turn.
For a quick tap the host requests a 143 ms hold. Timing starts after the
emulator accepts the press, so command latency cannot shorten the hold.
Interactive timing can vary. Use [native scripts](verification.md#native-control)
for repeatable sequences in virtual time.

The host uses wall time for command deadlines and stale status detection.
A chip reset can cancel scheduled native events and rewind the guest clock.
The host keeps pending releases in its own queue and discards old deadlines
when it detects a rewind.

## Session lifetime

A [session](../host/session.ts) reads the selected image once. Each emulator
process gets private flash and card copies. [Flash writes](experiments/storage.md#flash-isolation)
live in the emulator process and survive a chip reset. The host reads the
native control port from stderr and opens one loopback connection.

The [control protocol](../host/control.ts) has no request IDs. The host sends
one command at a time and discards the connection on malformed framing,
end of stream or timeout. A late reply cannot satisfy a later request.

| Action | What happens |
| --- | --- |
| Reset chip | The emulator process and virtual peripherals survive. The guest can reset individual devices. Some counters persist. |
| Restart | The host advances the session generation, interrupts pending reads and waits for the child to exit. A new process boots from the saved image with fresh peripherals. It cannot receive inputs from the previous generation. |
| Stop | The host closes the viewer connections and signals the child, forcing termination if necessary. It removes temporary files once the child’s streams close. In headless mode, the host allows one second for pending UTF-8 output to drain. A stalled reader can lose text. |

The browser endpoint checks the HTTP `Host` and WebSocket `Origin` headers.
Native control has no authentication. Keep both interfaces on a trusted
local machine.

## Why these choices

| Decision | Rationale and trade-offs |
| --- | --- |
| Native [esp-emu](https://github.com/espressif/esp-emulator/tree/v1.7.0) with Rust [Wasm parts](https://github.com/espressif/esp-emulator/blob/v1.7.0/proto/PART_ABI.md) | Stock parts supported the [first boot](evidence/README.md). Custom parts model F318 geometry, reset and input. A peripheral cannot recover a signal the chip model never emits. Isolate such failures in a minimal guest before proposing a core change. |
| Node.js 26 host and Vite browser client | Both Rust and Node.js prototypes drove the factory timer. TypeScript lets the host and browser share types and tools. The Rust prototype used less host memory. Revisit a compiled host or native desktop if memory use or distribution warrants it. |
| Foreground host and complete frames | A daemon would let clients attach to a persistent session. Sending only changed rows would save bandwidth but require resynchronisation after reloads or lost updates. Revisit these options if sessions need to outlive the host terminal or frame traffic becomes a bottleneck. |
| Native scripts and host tests | Native scripts expose bus traffic and virtual time independently of the viewer. They require separate emulator launches. Consider pytest-embedded when tests also need to flash hardware, reset boards and discover serial ports. |
| ESP-IDF diagnostic and Rust probes | ESP-IDF and [Rust](experiments/input.md#rust-display-and-touch) drive the same display and touch parts. Rust polls for input. A separate interrupt probe tracks a [known failure](experiments/input.md#rust-interrupt-control). The factory image exercises a real application but requires a vendor download and lacks diagnostic event records. |
