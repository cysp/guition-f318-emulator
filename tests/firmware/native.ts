import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type { TestContext } from "node:test";

export const cmd = (control: string) => ({ control });
export const snap = (name: string) => cmd("part display screenshot " + name + ".png");
export const wait = (text: string, timeout = "500ms") => ({ "wait-serial": { text, timeout } });
export const delay = (ms: number) => ({ delay: ms + "ms" });
export const serial = (s: string) => ({ "write-serial": s });

export function run(
  t: TestContext,
  firmware: string | null,
  steps: ReturnType<typeof cmd | typeof wait | typeof delay | typeof serial>[],
  options: { board?: object; console?: "usb-jtag" | "uart0"; failure?: RegExp } = {},
) {
  const cwd = mkdtempSync(resolve(tmpdir(), "F318 native "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(cwd + "/steps.json", JSON.stringify({ name: "F318", steps }));
  if (options.board) writeFileSync(cwd + "/board.json", JSON.stringify(options.board));

  const boot = firmware === null ? ["--strap-mode", "0x02"] : ["--firmware", resolve(firmware)];
  const result = spawnSync(
    resolve("dist/esp-emu"),
    [
      "--chip",
      "esp32s31",
      ...boot,
      "--net",
      "user,restrict=yes",
      "--cosim-board",
      options.board ? cwd + "/board.json" : resolve("dist/board/board.json"),
      "--script",
      "steps.json",
      "--console",
      options.console ?? "auto",
      "--log-color",
      "never",
      "--cosim-log",
      "trace.jsonl",
      "--timeout",
      firmware === null ? "4s" : "30s",
      "--sd",
      resolve("dist/resources/card.img") + ",ro,slot=0",
    ],
    {
      cwd,
      encoding: "utf8",
      timeout: firmware === null ? 5000 : 35000,
      killSignal: "SIGKILL",
      env: { ...process.env, ESP_EMU_DISABLE_AUTOUPDATES: "1", RUST_LOG: "warn" },
    },
  );

  assert.ifError(result.error);
  const { stdout, stderr } = result;
  assert.equal(result.status, options.failure ? 1 : 0, stdout.slice(-1200) + stderr.slice(-1200));
  assert.match(
    stderr,
    options.failure ?? new RegExp("^Script: completed, " + steps.length + " steps\\r?$", "m"),
  );

  return { stdout, stderr };
}
