import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { musicCard } from "./music.ts";
import {
  recording,
  checkCodecFormats,
  cmd,
  delay,
  snap,
  wait,
  run,
  i2c,
  type Trace,
} from "./native.ts";
import { region, reference } from "./references.ts";

const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

function contacts(trace: Trace) {
  const [probe, id, ...samples] = i2c(trace, "touch", 0, 0x15);
  assert.deepEqual(probe, { write: [], read: [] });
  assert.deepEqual(id, { write: [167], read: [181] });

  return samples.map(({ write, read }) => {
    assert.deepEqual(write, [0]);
    assert.equal(read.length, 15);
    return read.slice(2, 7);
  });
}

function checkTurns(trace: Trace) {
  // Independent raw RGB565 crops from historical captures and the slow 27 minute run.
  const known = new Map([
    ["8b11e74970dc06e810f8e6982475d07478046fe586b5b5092fa5a68a65a46cb6", "25"],
    ["c7a19cf6674dd0b16a21ffd033789a00ad5cd4a298b5ad70830443e99140cd76", "26"],
    ["635b380c0fbcf122112b2cc56f5dd43c8bb6bef8e01598a50511d0f9bd9bffdd", "27"],
    ["dd0316a4be9932f7ae0661e6077acca198f00b43ba33c96f305118084f60c367", "touch"],
  ]);

  const pins = [],
    frames: string[] = [];
  let bytes = Buffer.alloc(0);
  for (const { part, msg } of trace) {
    if (part === "dial" && msg.PulseDrive) pins.push(msg.PulseDrive);
    const spi = msg.BusRequest?.op.Spi;
    if (part !== "display" || !spi) continue;
    bytes = Buffer.concat([bytes, Buffer.from(spi.tx)]);
    if (spi.cs_keep_active) continue;
    if (bytes.readUInt32BE() === 0x32002c00 && pins.length) {
      assert.equal(bytes.length, 259204);
      const state = known.get(hash(region(bytes.subarray(4), 2))) ?? "?";
      if (state !== frames.at(-1)) frames.push(state);
    }
    bytes = Buffer.alloc(0);
  }

  assert.deepEqual(
    pins,
    [2, 2, 3, 2, 2, 3, 3].map((pin) => ({ pin, first_level: false, widths_ns: [75000000] })),
  );
  assert.deepEqual(frames, ["25", "26", "25", "26", "27", "26", "25", "touch", "25"]);
}

const turn = (pin: string) => cmd("part dial input " + pin);
const tap = (x: number, y = 75) => [
  cmd("part touch input down:" + x + "," + y),
  delay(143),
  cmd("part touch input up"),
  delay(400),
];

void test("factory V1.0 timer, ordered burst and touch reports", (t) => {
  const image = ".local/factory.bin";
  assert.equal(
    hash(readFileSync(image)),
    "06ea060e3bdc13fb0d24d276c26ba07de89e2e52dfe32b8f6859d406bafbfe6f",
  );

  const { stdout, stderr, trace, pixels } = run(t, image, [
    wait("BOOT_FINISHED", "5s"),
    delay(1300),
    snap("clock"),
    turn("b"),
    delay(500),
    snap("start"),
    delay(1050),
    snap("idle"),
    turn("b"),
    delay(400),
    snap("increase"),
    turn("a"),
    delay(400),
    snap("decrease"),
    ...["b", "b", "a", "a"].map(turn),
    delay(800),
    snap("end"),
    ...tap(125),
    snap("touch"),
    ...tap(235),
    snap("returned"),
  ]);

  for (const text of [
    "Found 16MB PSRAM",
    "SPI SRAM memory test OK",
    "SDHC 64MB",
    "Bus 0 found device at 0x15",
    "Bus 0 found device at 0x5A",
    "Bus 1 found device at 0x10",
    "ES8389: Inited :44100,2,16",
    "ES8389 init OK",
    "IC id: 181",
    "GPIO TE sync enabled on GPIO19",
    "BOOT_FINISHED",
  ])
    assert(stdout.includes(text), text);
  assert.doesNotMatch(stdout, /Could not find DRV2605/);
  assert.match(stderr, /RMT: TX ch3 DMA mode requested/);

  for (const name of [
    "clock",
    "start",
    "idle",
    "increase",
    "decrease",
    "end",
    "touch",
    "returned",
  ]) {
    const expected = reference(["idle", "end", "returned"].includes(name) ? "start" : name);
    assert(region(pixels(name), 4).equals(expected), name);
  }

  const haptic = i2c(trace, "haptic", 0, 0x5a);
  assert.deepEqual(haptic.slice(2, 7), [
    { write: [3, 6], read: [] },
    { write: [0x1a], read: [] },
    { write: [], read: [0x36] },
    { write: [0x1a, 0xb6], read: [] },
    { write: [1, 0], read: [] },
  ]);

  checkCodecFormats(trace, 44100);
  const codec = i2c(trace, "codec", 1, 0x10);
  assert.deepEqual(
    codec.slice(2, 5).map((t) => t.write),
    [
      [0xf3, 0],
      [0, 0x7e],
      [0xf3, 0x38],
    ],
  );

  checkTurns(trace);
  assert.deepEqual(contacts(trace), [
    [1, 0, 125, 0, 75],
    [0, 0, 0, 0, 0],
    [1, 0, 235, 0, 75],
    [0, 0, 0, 0, 0],
  ]);
});

const openMenu = [
  wait("BOOT_FINISHED", "5s"),
  delay(1300),
  ...Array.from({ length: 11 }, (_, i) =>
    cmd(
      "part touch input " +
        (i ? "move" : "down") +
        ":180," +
        (342 - 25 * i) +
        " after " +
        (60 + 18 * i),
    ),
  ),
  cmd("part touch input up after 275"),
  delay(1100),
];

void test("clock swipe opens menu with a sampled trajectory", (t) => {
  const { pixels, trace } = run(t, ".local/factory.bin", [...openMenu, snap("menu")]);

  const data = pixels("menu");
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
    "d1ccfd1c4f30d3fb1da6805430268f372d35a4c298ec26af9b451ed8ffd5db95",
  );

  const samples = contacts(trace);
  assert.deepEqual(samples.pop(), [0, 0, 0, 0, 0]);

  // The 10 ms sensor and the guest may skip waypoints. Every reported
  // contact must still lie on the submitted vertical path, in order.
  const ys = samples.map((sample) => {
    assert.deepEqual(sample.slice(0, 3), [1, 0, 180]);
    return Buffer.from(sample).readUInt16BE(3);
  });
  assert((ys[0] ?? 0) > 280 && (ys.at(-1) ?? 360) < 150);
  let previous = 342;
  for (const y of ys) {
    assert(y >= 92 && y <= 342 && (342 - y) % 25 === 0);
    assert(y <= previous);
    previous = y;
  }
});

function checkPlaybackControls(trace: Trace) {
  const start = trace.findIndex(({ msg }) => msg.I2sOut);
  assert(start >= 0);
  const setup = trace.slice(0, start);
  const pa = setup.flatMap(({ msg }) => (msg.GpioLevel?.pin === 49 ? [msg.GpioLevel.level] : []));
  assert.deepEqual(pa, [false, true]);

  const regs = new Map<number, number>();
  for (const { write } of i2c(setup, "codec", 1, 0x10)) {
    const [address, value] = write;
    if (address !== undefined && value !== undefined) {
      assert.equal(write.length, 2);
      regs.set(address, value);
    }
  }
  assert.equal(regs.get(0xf3), 0x38);
  assert.equal(regs.get(0), 1);
  assert.equal(regs.get(0x40), 0x60); // Stereo I²S, neither DAC muted
  assert.equal(regs.get(0x44), 0); // No channel copy or internal mix
  assert.equal(regs.get(0x43), 0x50); // DAC2 follows DAC1 volume
  assert.equal(regs.get(0x46), 0xa8);
  assert.equal(regs.get(0x47), 0xbf);

  for (const { part, msg } of trace.slice(start)) {
    assert.notEqual(msg.GpioLevel?.pin, 49);
    if (part === "codec") assert(!msg.BusRequest);
  }
}

void test("factory WAV playback follows linked DAC gain and the mono speaker mix", (t) => {
  const { card, pcm } = musicCard();
  const { stdout, trace, speaker } = run(
    t,
    ".local/factory.bin",
    [
      ...openMenu,
      ...tap(278, 80),
      delay(1500),
      turn("b"),
      wait("DAC: Playing : /music/TEST.WAV", "2s"),
      delay(500),
    ],
    { card, audio: true },
  );
  assert.match(stdout, /File search finished, found :1 files/);
  checkCodecFormats(trace, 44100);
  checkPlaybackControls(trace);

  const { wire, speaker: mono } = recording(trace, speaker(), 44100);
  const first = wire.findIndex((byte) => byte !== 0);
  assert(first > 0 && first % 4 === 0, "expected silence followed by left-only audio");
  const active = wire.subarray(first);
  // Allow 100 ms of the 500 ms window for buffering and startup.
  assert(active.length / 4 >= 44100 * 0.4, "expected at least 400 ms of playback");
  assert(active.equals(pcm.subarray(0, active.length)), "I²S must match the WAV payload");

  // 0xa8 is 23 half-dB steps below unity. Both DACs use this gain.
  // R55 and R56 give equal weight to the two channels with CN3 empty.
  const gain = 10 ** (-11.5 / 20);
  assert(!mono.subarray(0, first / 2).some(Boolean));
  for (let block = 0; block * 4096 < active.length; block++) {
    const level = Math.round((4000 + 100 * block) * gain);
    const expected = [1064, -532, 0, level, -1064, 532, 0, -level];
    const end = Math.min((block + 1) * 1024, active.length / 4);
    for (let frame = block * 1024; frame < end; frame++) {
      assert.equal(
        mono.readInt16LE(first / 2 + frame * 2),
        expected[Math.floor(frame / 128) % 8],
        "speaker frame " + frame,
      );
    }
  }
});
