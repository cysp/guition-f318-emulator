import assert from "node:assert/strict";
import { test } from "node:test";

import { checkMenu, factoryImage, playing, playMusic, swipeUp, tap, turn } from "./factory.ts";
import { musicBursts, musicCard } from "./music.ts";
import { delay, run, snap, type Trace } from "./native.ts";
import { reference, region } from "./references.ts";

function playbackBoundaries(trace: Trace) {
  const boundaries = [];
  let turns = 0;
  let frames = 0;
  for (const { part, msg } of trace) {
    if (part === "codec" && msg.I2sOut) frames += msg.I2sOut.pcm.length / 4;
    if (part === "dial" && msg.PulseDrive) {
      assert.deepEqual(msg.PulseDrive, { pin: 2, first_level: false, widths_ns: [75000000] });
      turns++;
      if (turns <= 4) boundaries.push(frames);
      else assert.equal(boundaries.length, 5, "expected swipe before clock turn");
    }
    // End the last playback window at the start of the return swipe.
    if (part === "touch" && msg.PulseDrive && boundaries.length === 4) {
      assert.deepEqual(msg.PulseDrive, { pin: 8, first_level: false, widths_ns: [1000000] });
      boundaries.push(frames);
    }
  }
  assert.equal(turns, 5); // Four music turns, then one on the clock.
  return boundaries;
}

function checkPlayback(trace: Trace, wav: Buffer, pcm: Buffer) {
  const boundaries = playbackBoundaries(trace);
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
