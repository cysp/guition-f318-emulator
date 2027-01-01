import assert from "node:assert/strict";
import { test } from "node:test";

import {
  checkMenu,
  factoryImage,
  musicTurns,
  playing,
  playMusic,
  swipeUp,
  tap,
  turn,
} from "./factory.ts";
import { musicBursts, musicCard } from "./music.ts";
import { delay, run, snap, type Trace } from "./native.ts";
import { reference, region } from "./references.ts";

function checkPlayback(trace: Trace, wav: Buffer, pcm: Buffer) {
  const turns = musicTurns(trace, [2, 2, 2, 2, 2]);
  const swipe = turns[3]?.nextTouchFrame;
  assert(swipe !== undefined, "expected return swipe before clock turn");
  const boundaries = [...turns.slice(0, 4).map((turn) => turn.frame), swipe];
  const bursts = musicBursts(trace, wav, pcm);
  assert.equal(bursts.length, 4);
  let played = 0;
  for (const [i, burst] of bursts.entries()) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    assert(start !== undefined && burst.start >= start, "audio before turn " + (i + 1));
    assert(end !== undefined && burst.end < end, "expected silence before next input");
    played += burst.length;
    if (i === 1) assert.equal(played, pcm.length / 4);
  }
  assert.equal(played, (2 * pcm.length) / 4);
  return bursts.map((burst) => burst.length);
}

for (const psramMiB of [8, 16, 32] as const) {
  void test(`factory media with ${psramMiB} MiB PSRAM`, (t) => {
    const { card, pcm } = musicCard();
    const interval = delay(3300);
    const { stdout, trace, speaker, pixels } = run(
      t,
      factoryImage(),
      [
        ...playMusic,
        interval,
        turn("b"),
        interval,
        turn("b"),
        interval,
        turn("b"),
        interval,
        ...swipeUp,
        snap("returned"),
        ...tap(180, 40),
        delay(1700),
        turn("b"),
        delay(800),
        snap("next"),
      ],
      { card, psramMiB, audio: "turns", hostTimeoutSeconds: 85 },
    );

    assert.equal(stdout.split("BOOT_FINISHED").length - 1, 1);
    assert(stdout.includes(`Found ${psramMiB}MB PSRAM device`));
    assert.match(stdout, /SPI SRAM memory test OK/);
    assert.doesNotMatch(
      stdout,
      /out of memory|ESP_ERR_NO_MEM|\bno mem(?:ory)?\b|not enough memory|alloc.*fail|fail.*(?:alloc|create ringbuffer)/i,
    );
    assert.equal(stdout.split(playing).length - 1, 2);

    const lengths = checkPlayback(trace, speaker(), pcm);
    t.diagnostic("frames per turn " + lengths.join(", "));

    checkMenu(pixels("returned"), "music");
    assert(region(pixels("next"), 4).equals(reference("start")), "25-minute timer");
  });
}
