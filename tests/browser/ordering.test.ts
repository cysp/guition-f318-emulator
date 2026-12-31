import assert from "node:assert/strict";
import { on } from "node:events";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";

import { WebSocket } from "ws";

import { Session } from "../../host/session.ts";
import { viewer } from "../../host/viewer.ts";
import { readStatus, type Action } from "../../shared/protocol.ts";
import { diagnostic, want } from "../firmware/diagnostic.ts";

async function controller(t: TestContext) {
  const session = new Session(diagnostic);
  const server = await viewer(session, resolve("dist/web"));
  t.after(() => server.close());
  const ws = new WebSocket(server.origin.replace("http:", "ws:"), { origin: server.origin });
  const messages = on(ws, "message", { signal: t.signal, close: ["close"] });

  // Leave frames unacknowledged. A suspended renderer must not block the console.
  async function until(pattern: RegExp) {
    for (;;) {
      const event = await messages.next();
      assert(!event.done, "Disconnected waiting for " + pattern);
      const message: unknown[] = event.value;
      const [data, binary] = message;
      if (binary) continue;
      assert(Buffer.isBuffer(data));
      const status = readStatus(data.toString());
      assert.notEqual(status.state, "Stopped", status.warning);
      if (pattern.test(status.serial)) return status;
    }
  }

  const { generation } = await until(/@F1 0 ready 181 1 0/);
  const machine = session.current;
  assert(machine);
  function send(...actions: Action[]) {
    for (const action of actions) ws.send(generation + " " + action);
  }
  return { machine, send, until };
}

const timeout = { timeout: 15000 };
void test("dial burst, two quick taps and a turn stay ordered in the guest", timeout, async (t) => {
  const { send, until } = await controller(t);
  send("b", "b", "a", "down:261,151", "up", "down:152,267", "up", "a");
  const { serial } = await until(/@F1 12 .*\n/);
  assert.deepEqual(serial.match(/^@F1 [^\r\n]+/gm), [
    want[0],
    "@F1 1 dial 2 1 1",
    "@F1 2 dial 2 0 1",
    "@F1 3 dial 2 1 2",
    "@F1 4 dial 2 0 2",
    "@F1 5 dial 3 1 1",
    "@F1 6 dial 3 0 1",
    "@F1 7 touch 1 261 151",
    "@F1 8 touch 0 0 0",
    "@F1 9 touch 1 152 267",
    "@F1 10 touch 0 0 0",
    "@F1 11 dial 3 1 0",
    "@F1 12 dial 3 0 0",
  ]);
});

void test(
  "native chip reset during a quick tap releases the contact and allows the next tap",
  timeout,
  async (t) => {
    const { machine, send, until } = await controller(t);
    const command = machine.command.bind(machine);

    // Reset after sampling the accepted press time, before computing the release deadline.
    let pressed = false;
    const hook = t.mock.method(machine, "command", async (request: string) => {
      const reply = await command(request);
      if (request.startsWith("part touch input down:")) pressed = true;
      if (pressed && request === "part clock") {
        hook.mock.restore();
        await command("reset");
      }
      return reply;
    });

    send("down:261,151", "up");
    const reboot = await until(/@F1 0 ready 181 1 0.*@F1 0 ready 181 1 0/s);
    assert.match(reboot.stats.touch ?? "", /down=false/);

    send("down:152,267", "up");
    const { serial } = await until(/@F1 0 ready 181 1 0.*@F1 0 ready 181 1 0.*touch 0 0 0/s);
    assert.deepEqual(serial.split(want[0])[2]?.match(/^@F1 [^\r\n]+/gm), [
      "@F1 1 touch 1 152 267",
      "@F1 2 touch 0 0 0",
    ]);
  },
);
