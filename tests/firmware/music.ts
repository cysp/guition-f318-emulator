import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { checkCodecFormats, recording, type Trace } from "./native.ts";

// Four stereo cases, then the same signal with inverted polarity.
// Keep each pair for 128 frames and mark each block with a different amplitude.
function track(blocks: number) {
  const pcm = Buffer.alloc(blocks * 1024 * 4);
  for (let block = 0; block < blocks; block++) {
    // Give each block a distinct in-phase level so repeats and skips are visible.
    const level = 4000 + block * 100;
    const pairs = [
      [8000, 0],
      [0, -4000],
      [2000, -2000],
      [level, level],
    ] as const;
    for (const [i, [left, right]] of pairs.entries()) {
      for (let j = 0; j < 128; j++) {
        const offset = (block * 1024 + i * 128 + j) * 4;
        pcm.writeInt16LE(left, offset);
        pcm.writeInt16LE(right, offset + 2);
        pcm.writeInt16LE(-left, offset + 2048);
        pcm.writeInt16LE(-right, offset + 2050);
      }
    }
  }

  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(44100, 24);
  header.writeUInt32LE(44100 * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return { header, pcm };
}

// Populate a private copy of the blank FAT16 volume built by tools/build.ts.
// Cluster 2 holds MUSIC. Each equal-length WAV gets a contiguous chain.
function volume(header: Buffer, files: Record<string, Buffer>) {
  const card = readFileSync("dist/resources/card.img");
  const sector = card.readUInt16LE(11);
  const cluster = sector * card.readUInt8(13);
  const fat = sector * card.readUInt16LE(14);
  const size = sector * card.readUInt16LE(22);
  const fats = Array.from({ length: card.readUInt8(16) }, (_, i) => fat + i * size);
  const root = fat + size * fats.length;
  const music = root + 32 * card.readUInt16LE(17);
  assert.equal(card.toString("ascii", 54, 59), "FAT16");
  assert.equal(cluster, 2048);
  assert.equal(card[root], 0);

  function entry(offset: number, name: string, start: number, bytes = 0) {
    card.write(name.padEnd(11), offset);
    card[offset + 11] = bytes ? 0x20 : 0x10;
    card.writeUInt16LE(start, offset + 26);
    card.writeUInt32LE(bytes, offset + 28);
  }

  for (const base of fats) card.writeUInt16LE(0xffff, base + 4);
  entry(root, "MUSIC", 2);
  entry(music, ".", 2);
  entry(music + 32, "..", 0);

  let first = 3;
  let directory = music + 64;
  for (const [name, pcm] of Object.entries(files)) {
    const length = header.length + pcm.length;
    assert.equal(pcm.length, header.readUInt32LE(40));
    const last = first + Math.ceil(length / cluster) - 1;
    for (const base of fats) {
      for (let i = first; i <= last; i++)
        card.writeUInt16LE(i === last ? 0xffff : i + 1, base + 2 * i);
    }
    entry(directory, name.padEnd(8) + "WAV", first, length);
    const offset = music + (first - 2) * cluster;
    header.copy(card, offset);
    pcm.copy(card, offset + header.length);
    first = last + 1;
    directory += 32;
  }
  return card;
}

export function musicCard(blocks = 96) {
  const { header, pcm } = track(blocks);
  return { card: volume(header, { TEST: pcm }), pcm };
}

export function playerCard() {
  const { header, pcm } = track(96);
  const half = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i += 2) half.writeInt16LE(pcm.readInt16LE(i) / 2, i);
  return { card: volume(header, { TEST: pcm, HALF: half }), half, test: pcm };
}

// 0xa8 is 23 half-dB steps below unity. Both DACs use this gain.
// R55 and R56 give equal weight to the two channels with CN3 empty.
const gain = 10 ** (-11.5 / 20);
export function speakerSample(frame: number) {
  const level = Math.round((4000 + 100 * Math.floor(frame / 1024)) * gain);
  return [1064, -532, 0, level, -1064, 532, 0, -level][Math.floor(frame / 128) % 8];
}

// I2sOut timestamps mark the end of each buffer, including silent ones.
// At fixed 44.1 kHz allow one frame for timestamp rounding and scheduling.
function checkCadence(trace: Trace) {
  let previous: number | undefined;
  for (const { part, msg, t_ns } of trace) {
    if (part !== "codec" || !msg.I2sOut) continue;
    if (previous !== undefined) {
      const elapsed = ((t_ns - previous) * 44100) / 1e9;
      const frames = msg.I2sOut.pcm.length / 4;
      assert(Math.abs(elapsed - frames) <= 1, "I²S timing discontinuity at " + t_ns + " ns");
    }
    previous = t_ns;
  }
}

export function musicFrameTime(trace: Trace, frame: number) {
  let offset = 0;
  for (const { part, msg, t_ns } of trace) {
    if (part !== "codec" || !msg.I2sOut) continue;
    offset += msg.I2sOut.pcm.length / 4;
    if (frame < offset) {
      const bufferEndMs = t_ns / 1e6;
      return { bufferEndMs, startMs: bufferEndMs - ((offset - frame) * 1000) / 44100 };
    }
  }
  assert.fail("missing I²S frame " + frame);
}

export function musicBursts(trace: Trace, wav: Buffer, pcm: Buffer, expectedMono = speakerSample) {
  checkCodecFormats(trace, 44100);
  checkCadence(trace);
  const { wire, speaker } = recording(trace, wav, 44100);

  // Every fixture frame has at least one nonzero channel. Opposite
  // channels cancel in mono, so delimit bursts on stereo silence.
  const bursts = [];
  let start;
  let active = 0;
  for (let frame = 0; frame < wire.length / 4; frame++) {
    const stereo = wire.readUInt32LE(4 * frame);
    const mono = speaker.readInt16LE(2 * frame);
    if (stereo === 0) {
      assert.equal(mono, 0);
      if (start !== undefined) bursts.push({ start, end: frame, length: frame - start });
      start = undefined;
      continue;
    }
    start ??= frame;
    const source = active % (pcm.length / 4);
    assert.equal(stereo, pcm.readUInt32LE(4 * source), "I²S frame " + source);
    assert.equal(mono, expectedMono(source), "speaker frame " + source);
    active++;
  }
  assert.equal(start, undefined, "expected silence after playback");
  return bursts;
}
