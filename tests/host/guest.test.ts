import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { Session, type Machine } from "../../host/session.ts";
import { diagnostic, want, image } from "../firmware/diagnostic.ts";

async function until(m: Machine, record: string) {
  const limit = Date.now() + 8000;
  while (!m.serial.includes(record)) {
    if (Date.now() > limit)
      throw Error(record + " missing " + m.serial.slice(-500) + m.diagnostics.slice(-300));
    await sleep(10);
  }
}

void test("two instances, full guest transcript, retained frame, reset and restart", async (t) => {
  const first = new Session(diagnostic),
    second = new Session(diagnostic);
  t.after(() => Promise.all([first.stop(), second.stop()]).then(() => {}));
  const [m, n] = await Promise.all([first.restart(), second.restart()]);
  await until(n, want[0]);

  for (const [i, cmd, label] of [
    [0, "", "zero"],
    [1, "Q", "zero"],
    [3, "dial input b", "one"],
    [5, "dial input a", "again"],
    [6, "touch input down:261,151", "down"],
    [7, "touch input move:152,267", "moved"],
    [8, "touch input up", "up"],
    [9, "Z", "up"],
  ] as const) {
    if (cmd.length === 1) m.child.stdin.write(cmd);
    else if (cmd) await m.command("part " + cmd);
    await until(m, want[i]);
    await m.render();
    assert(m.frame.pixels.equals(image(label)), label);
  }
  assert.deepEqual(m.serial.match(/^@F1 [^\r\n]+/gm), want);

  await n.render();
  assert(n.frame.pixels.equals(image("zero")));
  assert.match(await n.command("part dial state"), /sent=0/);

  await m.command("reset");
  const end = Date.now() + 8000;
  while (m.serial.split(want[0]).length !== 3) {
    assert(Date.now() < end, "second boot");
    await sleep(20);
  }
  assert.match(await m.command("part dial state"), /sent=2/);

  const next = await first.restart();
  await until(next, want[0]);
  assert.match(await next.command("part dial state"), /sent=0/);
});
