import assert from "node:assert/strict";
import { test } from "node:test";

import { factoryImage, playing, playMusic } from "./factory.ts";
import { musicBursts, musicCard } from "./music.ts";
import { cmd, delay, run, type Trace } from "./native.ts";

function pulseTimes(trace: Trace) {
  const pulses = [];
  for (const { part, msg, t_ns } of trace) {
    if (part !== "dial" || !msg.PulseDrive) continue;
    assert.deepEqual(msg.PulseDrive, { pin: 2, first_level: false, widths_ns: [75000000] });
    pulses.push(t_ns / 1e6);
  }
  return pulses;
}

function bufferEndMs(trace: Trace, frame: number) {
  let offset = 0;
  for (const { part, msg, t_ns } of trace) {
    if (part !== "codec" || !msg.I2sOut) continue;
    offset += msg.I2sOut.pcm.length / 4;
    if (frame < offset) return t_ns / 1e6;
  }
  assert.fail("missing I²S frame " + frame);
}

// Keep the card constant for the timing series and use a single turn for
// the length series. All delays after the first turn share one serial anchor.
for (const { blocks, second, outcome } of [
  { blocks: 96, second: null, outcome: "partial" },
  { blocks: 96, second: { ms: 500, phase: "active" }, outcome: "partial" },
  { blocks: 96, second: { ms: 1000, phase: "active" }, outcome: "partial" },
  { blocks: 96, second: { ms: 1050, phase: "active" }, outcome: "resumed" },
  { blocks: 96, second: { ms: 2500, phase: "silent" }, outcome: "resumed" },
  { blocks: 58, second: null, outcome: "complete" },
  { blocks: 59, second: null, outcome: "partial" },
  { blocks: 160, second: null, outcome: "partial" },
] as const) {
  const input = second === null ? "one turn" : "second turn after " + second.ms + " ms";
  void test(`factory pause, ${blocks * 1024} frames, ${input}`, (t) => {
    const { card, pcm } = musicCard(blocks);
    const steps = [...playMusic];
    if (second !== null) steps.push(cmd("part dial input b after " + second.ms));
    steps.push(delay(5300));
    const { stdout, trace, speaker } = run(t, factoryImage(), steps, {
      card,
      psramMiB: 16,
      audio: "turns",
    });

    assert.equal(stdout.split(playing).length - 1, 1);
    const pulses = pulseTimes(trace);
    assert.equal(pulses.length, second === null ? 1 : 2);
    const bursts = musicBursts(trace, speaker(), pcm);
    const first = bursts[0];
    const firstPulse = pulses[0];
    assert(first && firstPulse !== undefined);
    const start = bufferEndMs(trace, first.start);
    const end = bufferEndMs(trace, first.end - 1);
    assert(start > firstPulse);
    if (second !== null) {
      const next = pulses[1];
      assert(next !== undefined && next > start);
      assert.equal(next < end, second.phase === "active", "second pulse phase");
      const resume = bursts[1];
      if (resume) assert(bufferEndMs(trace, resume.start) > next, "audio resumed before input");
    }

    const total = bursts.reduce((sum, burst) => sum + burst.length, 0);
    assert.equal(bursts.length, outcome === "resumed" ? 2 : 1, "active bursts");
    if (outcome === "partial") assert(total >= 58 * 1024 && total < pcm.length / 4);
    else assert.equal(total, pcm.length / 4);

    t.diagnostic("B pulses at " + pulses.join(", ") + " ms");
    for (const burst of bursts) {
      const from = bufferEndMs(trace, burst.start) - firstPulse;
      const to = bufferEndMs(trace, burst.end - 1) - firstPulse;
      t.diagnostic(
        `${burst.length} frames, buffers at +${from.toFixed(2)} to +${to.toFixed(2)} ms`,
      );
    }
  });
}
