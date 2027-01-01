import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Four stereo cases, then the same signal with inverted polarity.
// Keep each pair for 128 frames and mark each block with a different amplitude.
function track() {
  const pcm = Buffer.alloc(96 * 1024 * 4);
  for (let block = 0; block < 96; block++) {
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
// Cluster 2 holds MUSIC. TEST.WAV occupies consecutive clusters from 3.
export function musicCard() {
  const { header, pcm } = track();
  const card = readFileSync("dist/resources/card.img");
  const sector = card.readUInt16LE(11);
  const cluster = sector * card.readUInt8(13);
  const fat = sector * card.readUInt16LE(14);
  const size = sector * card.readUInt16LE(22);
  const root = fat + size * card.readUInt8(16);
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

  const length = header.length + pcm.length;
  const last = 2 + Math.ceil(length / cluster);
  for (let base = fat; base < root; base += size) {
    card.writeUInt16LE(0xffff, base + 4);
    for (let i = 3; i <= last; i++) card.writeUInt16LE(i === last ? 0xffff : i + 1, base + 2 * i);
  }
  entry(root, "MUSIC", 2);
  entry(music, ".", 2);
  entry(music + 32, "..", 0);
  entry(music + 64, "TEST    WAV", 3, length);
  header.copy(card, music + cluster);
  pcm.copy(card, music + cluster + header.length);
  return { card, pcm };
}

// 0xa8 is 23 half-dB steps below unity. Both DACs use this gain.
// R55 and R56 give equal weight to the two channels with CN3 empty.
const gain = 10 ** (-11.5 / 20);
export function speakerSample(frame: number) {
  const level = Math.round((4000 + 100 * Math.floor(frame / 1024)) * gain);
  return [1064, -532, 0, level, -1064, 532, 0, -level][Math.floor(frame / 128) % 8];
}
