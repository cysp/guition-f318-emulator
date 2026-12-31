import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import board from "../board.json" with { type: "json" };
import { run, wait } from "../tests/firmware/native.ts";

void test("standalone board loads on S31 with a blank card", (t) => {
  assert.deepEqual(JSON.parse(readFileSync("dist/board/board.json", "utf8")), board);
  assert.deepEqual(
    new Set(readdirSync("dist/board")),
    new Set(["board.json", ...Object.values(board.parts).map((p) => p.module)]),
  );

  const { stdout } = run(t, null, [wait("wait uart0 download", "2s")]);
  assert.match(stdout, /ESP-ROM/i);
});
