import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type { TestContext } from "node:test";

import { chromium } from "playwright-core";

export async function launch(t: TestContext, firmware: string) {
  const host = spawn(process.execPath, [resolve("dist/host/main.ts")], {
    cwd: tmpdir(),
    env: { ...process.env, FIRMWARE: resolve(firmware) },
  });
  const done = once(host, "close");
  let logs = "";
  host.stderr.on("data", (b) => {
    logs += b;
  });
  t.after(async () => {
    if (host.exitCode === null) host.kill("SIGTERM");
    const guard = setTimeout(() => host.kill("SIGKILL"), 6000);
    await done;
    const code = host.exitCode;
    clearTimeout(guard);
    assert.equal(code, 0, logs);
  });

  const ready = Promise.withResolvers<string>();
  let text = "";
  host.stdout.on("data", (b) => {
    text += b;
    const url = text.match(/http:\/\/127\.0\.0\.1:\d+(?=\n)/);
    if (url) ready.resolve(url[0]);
  });
  host.once("exit", () => ready.reject(Error(logs)));
  const timer = setTimeout(() => ready.reject(Error("host startup timeout " + logs)), 8000);
  const origin = await ready.promise.finally(() => clearTimeout(timer));

  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, hasTouch: true });
  page.setDefaultTimeout(10000);
  await page.goto(origin);
  await page.locator("#status").getByText("Running").waitFor();
  return { origin, page, browser };
}
