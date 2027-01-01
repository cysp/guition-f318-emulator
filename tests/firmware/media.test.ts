import assert from "node:assert/strict";
import { test } from "node:test";

import { checkMenu, factoryImage, playing, playMusic, swipeUp, tap, turn } from "./factory.ts";
import { musicCard, speakerSample } from "./music.ts";
import { checkCodecFormats, delay, recording, run, snap, type Trace } from "./native.ts";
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
  checkCodecFormats(trace, 44100);
  const { wire, speaker } = recording(trace, wav, 44100);
  const boundaries = playbackBoundaries(trace);

  // Every fixture frame has at least one nonzero channel. The mono mix
  // alone cannot delimit playback because opposite channels cancel.
  let source = 0;
  const lengths = [];
  for (const [i, start] of [0, ...boundaries].entries()) {
    const end = boundaries[i] ?? wire.length / 4;
    let length = 0;
    let finished = false;
    for (let frame = start; frame < end; frame++) {
      const stereo = wire.readUInt32LE(4 * frame);
      const mono = speaker.readInt16LE(2 * frame);
      if (stereo === 0) {
        assert.equal(mono, 0);
        if (length) finished = true;
        continue;
      }
      assert(!finished, "gap within playback after turn " + i);
      assert.equal(stereo, pcm.readUInt32LE(4 * source), "I²S frame " + source);
      assert.equal(mono, speakerSample(source), "speaker frame " + source);
      source++;
      length++;
    }
    if (i === 0 || i === 5) assert.equal(length, 0);
    else {
      assert(length > 0 && finished, "expected playback followed by silence after turn " + i);
      lengths.push(length);
      if (i % 2 === 0) {
        assert.equal(source, pcm.length / 4);
        source = 0;
      }
    }
  }
  return lengths;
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
