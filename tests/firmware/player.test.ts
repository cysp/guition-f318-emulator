import assert from "node:assert/strict";
import { test } from "node:test";

import { factoryImage, hash, musicTurns, openPlayer, swipe, tap, turn } from "./factory.ts";
import { musicBursts, musicFrameTime, playerCard } from "./music.ts";
import { cmd, delay, run, snap } from "./native.ts";

// Only the title. The surrounding gears move independently.
function title(data: Buffer) {
  const rows = [];
  for (let y = 165; y < 195; y++)
    rows.push(data.subarray((y * 360 + 130) * 4, (y * 360 + 230) * 4));
  return hash(Buffer.concat(rows));
}

const play = [cmd("part dial input b after 10"), cmd("part dial input b after 160"), delay(5200)];

void test("factory swipes select a WAV and two quick B pulses play it continuously", (t) => {
  const { card, half, test: full } = playerCard();
  const { stdout, trace, pixels, speaker } = run(
    t,
    factoryImage(),
    [
      ...openPlayer,
      snap("initial"),
      ...tap(180, 180),
      delay(1600),
      turn("a"),
      delay(2000),
      snap("idle"),
      ...play,
      snap("first"),
      ...swipe(310, 180, -26, 0),
      delay(1200),
      snap("left"),
      ...play,
      snap("second"),
      ...swipe(50, 180, 26, 0),
      delay(1200),
      snap("right"),
    ],
    { card, audio: "turns", psramMiB: 16, hostTimeoutSeconds: 60 },
  );

  assert.match(stdout, /File search finished, found :2 files/);
  assert.deepEqual(stdout.match(/DAC: Playing .*/g), [
    "DAC: Playing : /music/HALF.WAV",
    "DAC: Playing : /music/TEST.WAV",
  ]);
  const halfTitle = "092cc316a394ae01025a42fa28b50135fba130692b8d9b50125dc45a833e18b1";
  const testTitle = "49a3ac17dba757dd7b734ce8ce4cd7d58812ddd760ceed3e845cb0b54e783dfa";
  for (const [name, expected] of Object.entries({
    initial: halfTitle,
    idle: halfTitle,
    first: halfTitle,
    left: testTitle,
    second: testTitle,
    right: halfTitle,
  }))
    assert.equal(title(pixels(name)), expected, name);

  const pcm = Buffer.concat([half, full]);
  const bursts = musicBursts(trace, speaker(), pcm, (frame) => {
    const sum = pcm.readInt16LE(frame * 4) + pcm.readInt16LE(frame * 4 + 2);
    return Math.round((sum / 2) * 10 ** (-11.5 / 20));
  });
  assert.deepEqual(
    bursts.map((b) => b.length),
    [98304, 98304],
  );
  const turns = musicTurns(trace, [3, 2, 2, 2, 2]);
  for (const [i, burst] of bursts.entries()) {
    const first = turns[i * 2 + 1];
    const second = turns[i * 2 + 2];
    assert(first && second && second.nextTouchFrame !== undefined);
    assert(Math.abs(second.ms - first.ms - 150) < 1);
    // The pulse can arrive inside the buffer containing the first active sample.
    assert(musicFrameTime(trace, burst.start).startMs > second.ms, "audio before second pulse");
    assert(burst.end < second.nextTouchFrame);
  }
});
