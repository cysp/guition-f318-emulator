import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync, chmodSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { control } from "../../host/control.ts";
import { Frame } from "../../host/frame.ts";
import { Session } from "../../host/session.ts";

void test("dirty rows preserve neighbors and previously published bytes", () => {
  const frame = new Frame();

  function rows(y: number, n: number, value: number) {
    const b = Buffer.alloc(8 + n * 1440, value);
    [y, n, 360, 360].forEach((v, i) => b.writeUInt16LE(v, i * 2));
    return b.toString("hex");
  }

  frame.apply(rows(40, 3, 40));
  const old = frame.pixels;
  frame.apply(rows(41, 1, 99));
  assert.equal(old[41 * 1440], 40);
  for (const y of [40, 41, 42])
    assert(
      frame.pixels.subarray(y * 1440, (y + 1) * 1440).every((v) => v === (y === 41 ? 99 : 40)),
    );

  const current = frame.pixels;
  for (const hex of [
    "zz",
    rows(359, 2, 0),
    rows(0, 0, 0),
    rows(0, 1, 0) + "a",
    rows(0, 1, 0).slice(0, -2),
  ])
    assert.throws(() => frame.apply(hex));
  assert.equal(frame.apply(""), false);
  assert.equal(frame.pixels, current);
});

for (const cmd of ["part display render", "part display state"])
  void test("restart interrupts " + cmd, { timeout: 12000 }, async (t) => {
    const root = mkdtempSync(resolve(tmpdir(), "F318 fixture "));
    const file = root + "/flash.bin";
    writeFileSync(file, "initial");
    mkdirSync(root + "/resources");
    writeFileSync(root + "/resources/card.img", "");
    copyFileSync("tests/host/peer.mjs", root + "/esp-emu");
    chmodSync(root + "/esp-emu", 0o755);

    const session = new Session(file, root);
    t.after(async () => {
      await session.stop();
      rmSync(root, { recursive: true, force: true });
    });

    const old = await session.restart();
    const read = assert.rejects(old.command(cmd), /closed/);
    const queued = assert.rejects(old.command("part dial input b"), /stopped/);
    while (!old.serial.includes("pending " + cmd)) await sleep(10, undefined, { signal: t.signal });

    writeFileSync(file, "replacement");
    const next = await session.restart();
    await Promise.all([read, queued]);
    const { pid } = old.child;
    assert(pid);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    assert.equal(await next.command("part dial state"), "initial");

    await Promise.all([session.stop(), session.stop()]);
    await assert.rejects(session.restart());
  });

void test("broken paths fail and startup can be cancelled", async () => {
  assert.throws(() => new Session("no-such-image"));
  const bad = new Session("board.json", "no-such-root");
  await assert.rejects(bad.restart());

  const active = new Session("board.json");
  const starting = assert.rejects(active.restart());
  await active.stop();
  await starting;
});

void test("split reply, extra line, absolute deadline and terminal failure", async () => {
  for (const fault of ["extra", "oversize", "deadline"]) {
    const s = new Socket();
    s.write = () => true;
    const ask = control(s);

    const good = ask("part clock");
    s.emit("data", Buffer.from("ok 1"));
    s.emit("data", Buffer.from("2\n"));
    assert.equal(await good, "ok 12");

    const read = assert.rejects(ask("part clock", 40), new RegExp(fault));
    await assert.rejects(ask("reset"), /overlap/);
    if (fault === "extra") s.emit("data", Buffer.from("ok\nok\n"));
    if (fault === "oversize") s.emit("data", Buffer.alloc(2 ** 20));
    const timer = setInterval(() => s.emit("data", Buffer.from("a")), 10);
    try {
      await read;
    } finally {
      clearInterval(timer);
    }

    assert(s.destroyed);
    await assert.rejects(ask("reset"), new RegExp(fault));
  }
});
