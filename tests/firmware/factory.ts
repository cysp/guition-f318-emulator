import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { cmd, delay, wait, type Trace } from "./native.ts";

export const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export function factoryImage() {
  const image = ".local/factory.bin";
  assert.equal(
    hash(readFileSync(image)),
    "06ea060e3bdc13fb0d24d276c26ba07de89e2e52dfe32b8f6859d406bafbfe6f",
  );
  return image;
}

export const turn = (direction: "a" | "b") => cmd("part dial input " + direction);

export const tap = (x: number, y = 75) => [
  cmd("part touch input down:" + x + "," + y),
  delay(143),
  cmd("part touch input up"),
  delay(400),
];

export function swipe(x: number, y: number, dx: number, dy: number) {
  return [
    ...Array.from({ length: 11 }, (_, i) => {
      const point = `${x + dx * i},${y + dy * i}`;
      return cmd(`part touch input ${i ? "move" : "down"}:${point} after ${60 + i * 18}`);
    }),
    cmd("part touch input up after 275"),
  ];
}

export const swipeUp = [...swipe(180, 342, 0, -25), delay(1100)];

export const openMenu = [wait("BOOT_FINISHED", "5s"), delay(1300), ...swipeUp];
export const playing = "DAC: Playing : /music/TEST.WAV";
export const openPlayer = [...openMenu, ...tap(278, 80), delay(1500)];
export const playMusic = [...openPlayer, turn("b"), wait(playing, "2s")];

// Count frames at each dial pulse and at the first following touch.
// A turn can occur during a burst, so keep timestamps as well as offsets.
export function musicTurns(trace: Trace, pins: readonly (2 | 3)[]) {
  const turns: { frame: number; ms: number; nextTouchFrame?: number }[] = [];
  let frame = 0;
  for (const { part, msg, t_ns } of trace) {
    if (part === "codec" && msg.I2sOut) frame += msg.I2sOut.pcm.length / 4;
    if (!msg.PulseDrive) continue;
    if (part === "dial") {
      assert.deepEqual(msg.PulseDrive, {
        pin: pins[turns.length],
        first_level: false,
        widths_ns: [75000000],
      });
      turns.push({ frame, ms: t_ns / 1e6 });
    }
    const last = turns.at(-1);
    if (part === "touch" && last) {
      assert.deepEqual(msg.PulseDrive, { pin: 8, first_level: false, widths_ns: [1000000] });
      last.nextTouchFrame ??= frame;
    }
  }
  assert.equal(turns.length, pins.length);
  return turns;
}

export function checkMenu(data: Buffer, selected: "clock" | "music") {
  const icons = [];
  for (const [x, y, n, h] of [
    [143, 10, 76, 60],
    [15, 152, 55, 56],
    [287, 152, 55, 56],
  ] as const)
    for (let j = y; j < y + h; j++)
      icons.push(data.subarray((j * 360 + x) * 4, (j * 360 + x + n) * 4));
  assert.equal(
    hash(Buffer.concat(icons)),
    selected === "music"
      ? "99da25adfd32dc11352a0a995da742b63401a2160cfe89590aaed0365322f31f"
      : "d1ccfd1c4f30d3fb1da6805430268f372d35a4c298ec26af9b451ed8ffd5db95",
  );
}
