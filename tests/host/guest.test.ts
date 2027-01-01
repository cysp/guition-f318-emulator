import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { Session, type Machine } from "../../host/session.ts";
import { diagnostic, want, image } from "../firmware/diagnostic.ts";

async function until(m: Machine, record: string, start = 0) {
  const limit = Date.now() + 8000;
  while (!m.serial.includes(record, start)) {
    if (Date.now() > limit)
      throw Error(record + " missing " + m.serial.slice(-500) + m.diagnostics.slice(-300));
    await sleep(10);
  }
}

async function checkNvsBoot(
  m: Machine,
  reset?: { command: "reset" | "reset --soft"; previous: number[] },
) {
  // Resets append to the same UART stream. Only inspect this boot.
  const start = reset ? m.serial.length : 0;
  if (reset) await m.command(reset.command);
  await until(m, "Blob operations completed.", start);

  const boot = m.serial.slice(start);
  assert.doesNotMatch(boot, /^E \(\d+\) /m);
  const previous = reset?.previous ?? [];
  const entries = [...boot.matchAll(/nvs_blob_example: Array\[(\d+)\] = (\d+)\r?$/gm)];
  assert.deepEqual(
    entries.map((entry) => Number(entry[1])),
    Array.from({ length: previous.length + 1 }, (_, i) => i),
  );
  const values = entries.map((entry) => Number(entry[2]));
  assert.deepEqual(values.slice(0, -1), previous);
  return values;
}

void test("NVS survives chip resets, stays private and starts fresh on restart", async (t) => {
  const path = ".local/nvs-build/merged-binary.bin";
  const original = readFileSync(path);
  const first = new Session(path);
  const second = new Session(path);
  t.after(async () => {
    await Promise.all([first.stop(), second.stop()]);
    assert(readFileSync(path).equals(original), "source firmware changed");
  });

  const a = await first.restart();
  const a1 = await checkNvsBoot(a);
  const a2 = await checkNvsBoot(a, { command: "reset", previous: a1 });

  const b = await second.restart();
  const b1 = await checkNvsBoot(b);
  await checkNvsBoot(a, { command: "reset --soft", previous: a2 });
  const b2 = await checkNvsBoot(b, { command: "reset", previous: b1 });
  await checkNvsBoot(await first.restart());
  await checkNvsBoot(b, { command: "reset", previous: b2 });
});

async function checkRing(m: Machine, frames: number) {
  // The strip exposes RGB by pixel index, independently of the guest’s GRB payload.
  const rgb = [
    "ff0000",
    "00ff00",
    "0000ff",
    "012345",
    "6789ab",
    "efcd12",
    "408020",
    "081004",
    "010280",
    "aa5533",
    "66cc99",
    "123456",
  ];
  const expected = [`frames=${frames}`, "pixels=12", ...rgb.map((color, i) => `${i}=#${color}`)];
  const state = await m.command("part ring state");
  assert.deepEqual(state.split(" ").sort(), expected.sort());
}

void test("two instances, full guest transcript, display and ring across reset and restart", async (t) => {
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

  await checkRing(m, 1);
  await n.render();
  assert(n.frame.pixels.equals(image("zero")));
  assert.match(await n.command("part dial state"), /sent=0/);

  await m.command("reset");
  const end = Date.now() + 8000;
  while (m.serial.split(want[0]).length !== 3) {
    assert(Date.now() < end, "second boot");
    await sleep(20);
  }
  await checkRing(m, 2);
  assert.match(await m.command("part dial state"), /sent=2/);

  const next = await first.restart();
  await until(next, want[0]);
  await checkRing(next, 1);
  assert.match(await next.command("part dial state"), /sent=0/);
});
