import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  renameSync,
  chmodSync,
  writeFileSync,
  cpSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

import { diagnostic } from "../firmware/diagnostic.ts";

function relocate(t: TestContext) {
  const dir = mkdtempDisposableSync(join(tmpdir(), "F318 home "));
  t.after(() => dir.remove());
  const home = dir.path;
  const install = join(home, "board, installed");
  cpSync("dist", install, { recursive: true });

  function start(timeout: number, flood?: "signal" | "exit") {
    const host = spawn(process.execPath, [join(install, "host/main.ts"), "--headless"], {
      cwd: home,
      timeout,
      killSignal: "SIGKILL",
      env: {
        HOME: home,
        PATH: "/usr/bin:/bin",
        FIRMWARE: resolve(diagnostic),
        TMPDIR: home,
        ...(flood && { PATH: process.env.PATH, F318_FLOOD: flood }),
      },
    });
    const done = once(host, flood ? "exit" : "close").then(() => host.exitCode);
    return { host, done };
  }
  return { home, install, start };
}

void test("relocated installation runs from a clean home without development tools", async (t) => {
  const { home, install, start } = relocate(t);
  assert.deepEqual(readdirSync(install).sort(), [
    "board",
    "esp-emu",
    "host",
    "node_modules",
    "package.json",
    "resources",
    "web",
  ]);
  assert.deepEqual(readdirSync(join(install, "resources")), ["card.img"]);
  assert.deepEqual(readdirSync(join(install, "node_modules")), ["ws"]);
  for (const file of readdirSync(join(install, "board"))) {
    assert(readFileSync(join(install, "board", file)).equals(readFileSync("dist/board/" + file)));
  }

  const { host: child, done } = start(15000);
  let serial = "",
    errors = "",
    answered = false;
  child.stderr.on("data", (chunk) => (errors = (errors + chunk).slice(-1500)));
  child.stdout.on("data", (chunk) => {
    serial = (serial + chunk).slice(-2000);
    if (!answered && serial.includes("@F1 0 ready 181 1 0")) {
      answered = true;
      child.stdin.write("Z");
    }
    if (serial.includes("@F1 1 sync 90 0 0")) child.kill("SIGTERM");
  });

  assert.equal(await done, 0, serial + errors);
  assert.match(serial, /@F1 1 sync 90 0 0/);
  assert(!readdirSync(home).some((path) => path.startsWith("f318-")));
});

void test("closing the headless serial consumer reaps the native child", async (t) => {
  const { home, install, start } = relocate(t);
  renameSync(join(install, "esp-emu"), join(install, "native"));
  writeFileSync(
    join(install, "esp-emu"),
    '#!/bin/sh\necho $$ > "$HOME/pid"\nexec "$(dirname "$0")/native" "$@"\n',
    { mode: 0o755 },
  );

  const { host, done } = start(12000);
  host.stderr.resume();
  let text = "";
  host.stdout.on("data", (chunk) => {
    text += chunk;
    if (text.includes("@F1 0 ready")) {
      host.stdout.destroy();
      host.stdin.write("Z");
    }
  });

  const code = await done;
  const pid = Number(readFileSync(join(home, "pid"), "utf8"));
  try {
    assert.match(text, /@F1 0 ready/);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    assert.equal(code, 0);
  } finally {
    if (code !== 0) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* already exited */
      }
    }
  }
});

for (const end of ["signal", "exit"] as const)
  void test("headless shutdown with stalled serial reader on " + end, async (t) => {
    const { home, install, start } = relocate(t);
    const peer = join(install, "esp-emu");
    cpSync("tests/host/peer.mjs", peer);
    chmodSync(peer, 0o755);

    const { host, done } = start(6000, end);
    let messages = "";
    host.stderr.on("data", (bytes) => {
      messages += bytes;
      if (end === "signal" && messages.includes("flooded")) host.kill("SIGTERM");
    });

    const code = await done;
    host.stdout.destroy();

    assert.match(messages, /flooded/);
    assert.equal(code, end === "signal" ? 0 : 1, messages);
    if (end === "exit") assert.match(messages, /Unexpected emulator exit 42/);
    assert(!readdirSync(home).some((path) => path.startsWith("f318-")));
  });
