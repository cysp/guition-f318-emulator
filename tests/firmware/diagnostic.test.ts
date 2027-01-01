import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { crc32 } from "node:zlib";

import boardConfig from "../../board.json" with { type: "json" };
import { diagnostic, want, image, frameNames } from "./diagnostic.ts";
import {
  checkCodecFormats,
  recording,
  monoSamples,
  cmd,
  snap,
  serial,
  run,
  wait,
  delay,
  i2c,
  type Trace,
} from "./native.ts";

const marker = (line: string) =>
  wait(line.split(" ").slice(0, 3).join(" "), line === want[0] ? "2s" : "500ms");

const plan = [
  marker(want[0]),
  serial("Q"),
  marker(want[1]),
  snap("zero"),
  cmd("part dial input b"),
  marker(want[2]),
  marker(want[3]),
  snap("one"),
  cmd("part dial input a"),
  marker(want[4]),
  marker(want[5]),
  snap("again"),
  cmd("part touch input down:261,151"),
  marker(want[6]),
  snap("down"),
  cmd("part touch input move:152,267"),
  marker(want[7]),
  snap("moved"),
  cmd("part touch input up"),
  marker(want[8]),
  snap("up"),
  delay(150),
  serial("Z"),
  marker(want[9]),
  delay(100),
];

function checkPins(t: TestContext, row: string, clockAndCS: string) {
  t.diagnostic(row);
  assert(row.endsWith(" " + clockAndCS + " 14:1/55 15:1/54 16:1/57 17:1/56"), row);
}

function checkRegistration(trace: Trace) {
  const registration = trace.find((e) => e.part === "display" && e.msg.Register);
  assert.partialDeepStrictEqual(registration?.msg.Register?.claims, [
    {
      what: {
        Spi: { clk_pin: 12, cs_pin: 13, mosi_pin: 14, miso_pin: 15, wp_pin: 16, hd_pin: 17 },
      },
    },
  ]);
}

function spiRouting(t: TestContext, stdout: string, trace: Trace, clockAndCS: string) {
  const pins = stdout.match(/^SPI pins .+$/gm) ?? [];
  assert.equal(pins.length, 2);
  for (const row of pins) checkPins(t, row, clockAndCS);
  assert.match(pins[1] ?? "", /^SPI pins 11:1\/68 /);
  checkRegistration(trace);

  // GPIO11 can also select SPI2 D until touch takes it for SCL.
  const firstRead = trace.findIndex((e) => e.part === "touch" && e.msg.BusRequest?.op.I2c);
  assert(firstRead >= 0);
  spiLines(t, trace.slice(0, firstRead), "before");
  spiLines(t, trace.slice(firstRead), "after");
}

function spiLines(t: TestContext, trace: Trace, phase: "before" | "after") {
  const reports = new Set<string>();
  const widths = new Set<number>();
  for (const { part, msg } of trace) {
    const spi = msg.BusRequest?.op.Spi;
    if (part !== "display" || !spi) continue;
    widths.add(spi.tx_lines);
    reports.add(`${phase} I2C, TX${spi.tx_lines} [${spi.line_pins.join(",")}]`);
    if (phase === "after")
      assert.deepEqual(spi.line_pins, spi.tx_lines === 1 ? [14, 15] : [14, 15, 16, 17]);
  }
  for (const report of reports) t.diagnostic(report);
  assert.deepEqual(widths, new Set([1, 4]));
}

function pixelWrite(x: number, y: number, high: number, low: number) {
  return [
    [0x2a, x >> 8, x & 255, x >> 8, x & 255],
    [0x2b, y >> 8, y & 255, y >> 8, y & 255],
    [0x2c, high, low],
  ];
}

function traceCheck(lines: Trace) {
  for (const pin of [9, 18]) {
    assert.deepEqual(
      lines
        .map((e) => e.msg.GpioLevel)
        .filter((g) => g?.pin === pin)
        .map((g) => g?.level),
      [false, true],
    );
  }
  assert(lines.some((e) => e.msg.PwmState?.pin === 7 && e.msg.PwmState.high_ns > 0));

  const inputs = lines
    .filter((e) => e.part === "dial" && e.msg.PulseDrive)
    .map((e) => e.msg.PulseDrive);
  assert.deepEqual(
    inputs,
    [2, 3].map((pin) => ({ first_level: false, pin, widths_ns: [75000000] })),
  );

  checkTouch(lines, ["181", "1,1,5,0,151", "1,0,152,1,11", "0,0,0,0,0"]);

  const ops = [
    [17, 0],
    [58, 85],
    [33, 0],
    [41, 0],
  ];

  for (const [i, [x, y, h, l]] of (
    [
      [179, 180, 248, 0],
      [180, 180, 7, 224],
      [180, 180, 0, 31],
      [180, 180, 7, 224],
      [261, 151, 255, 255],
      [261, 151, 0, 0],
      [152, 267, 255, 255],
      [152, 267, 0, 0],
    ] as const
  ).entries()) {
    if (i === 2) ops.push([53, 0]);
    ops.push(...pixelWrite(x, y, h, l));
  }

  checkWrites(lines, ops, false);
}

function checkTouch(lines: Trace, expected: string[]) {
  const samples: string[] = [];
  for (const { write, read } of i2c(lines, "touch", 0, 0x15)) {
    const id = samples.length === 0;
    assert.deepEqual(write, id ? [167] : [2]);
    assert.equal(read.length, id ? 1 : 5);
    const sample = read.join(",");
    if (samples.at(-1) !== sample) samples.push(sample);
  }
  assert.deepEqual(samples, expected);
}

function checkWrites(lines: Trace, ops: number[][], threeWire: boolean) {
  const writes = lines
    .filter((e) => e.part === "display" && e.msg.BusRequest)
    .map((e) => e.msg.BusRequest?.op.Spi);
  assert.equal(writes.length, ops.length);
  for (const [i, [reg, ...bytes]] of ops.entries()) {
    const s = writes[i];
    assert(s);
    assert.equal(s.three_wire, threeWire && reg !== 44);
    assert.deepEqual(s.cmd, { bits: 8, lines: 1, data: [reg === 44 ? 50 : 2] });
    assert.deepEqual(s.addr, { bits: 24, lines: 1, data: [0, reg, 0] });
    assert.deepEqual(
      [s.bus, s.dummy_cycles, s.cs_keep_active, s.lsb_first, s.tx_lines, s.rx_len, s.tx],
      [2, 0, false, false, reg === 44 ? 4 : 1, 0, bytes],
    );
  }
}

function haptic(stdout: string, trace: Trace) {
  assert.deepEqual(stdout.match(/^DRV2605L .+$/gm), [
    "DRV2605L mode=0 library=6 sequence=82,84,00 go=1,0 cancel=1,0",
  ]);
  assert.deepEqual(i2c(trace, "haptic", 0, 0x5a), [
    { write: [1, 0], read: [] },
    { write: [0x1a, 0xb6], read: [] },
    { write: [3, 6, 0x82, 0x84, 0], read: [] },
    { write: [1], read: [0, 0, 6, 0x82, 0x84, 0] },
    { write: [12, 1], read: [] },
    { write: [12], read: [1] },
    { write: [12], read: [0] },
    { write: [4, 1, 0x8a, 1, 0], read: [] },
    { write: [12, 1], read: [] },
    { write: [12], read: [1] },
    { write: [12, 0], read: [] },
    { write: [12], read: [0] },
  ]);
}

function records(text: string) {
  const tagged = text.match(/^[^\n]*@F1[^\n]*(?:\n|$)/gm) ?? [];
  for (const line of tagged) assert.match(line, /^@F1 [0-9]+ [a-z]+(?: -?[0-9]+){3}\r?\n$/);
  return tagged.map((line) => line.trimEnd());
}

void test("ST77916 FASTREAD returns address, pixel and image modes to ESP-IDF", (t) => {
  const { stdout, pixels } = run(
    t,
    diagnostic,
    [
      marker(want[0]),
      serial("R"),
      wait("@F1 3 sync 82"),
      snap("restored"),
      serial("Q"),
      wait("@F1 4 sync 81"),
      delay(20),
    ],
    { console: "usb-jtag" },
  );
  assert.deepEqual(records(stdout), [
    want[0],
    "@F1 1 panel 168 101 32",
    "@F1 2 panel 0 85 32",
    "@F1 3 sync 82 0 0",
    "@F1 4 sync 81 0 0",
  ]);
  assert(pixels("restored").equals(image("zero")));
});

void test("ESP-IDF USB, SPI, interrupts, raw reports and complete display", (t) => {
  const { stdout, stderr, pixels, trace } = run(t, diagnostic, plan, { console: "usb-jtag" });
  assert.deepEqual(records(stdout), want);
  assert.doesNotMatch(stderr, /RMT: TX ch\d+ DMA mode requested/);
  for (const name of frameNames) assert(pixels(name).equals(image(name)), name);
  traceCheck(trace);
  haptic(stdout, trace);
  spiRouting(t, stdout, trace, "12:1/53 13:1/62");

  // An extra write can leave the visible pixels unchanged.
  const extra = trace.find((e) => e.msg.BusRequest?.op.Spi);
  assert(extra);
  assert.throws(() => traceCheck([...trace, extra]), assert.AssertionError);
  assert.throws(() => records("info " + want[0] + "\n"), assert.AssertionError);
  assert.throws(() => records(want[0]), assert.AssertionError);
});

function playback(trace: Trace, wav: Buffer) {
  const { wire, speaker } = recording(trace, wav, 16000);
  // Locate bursts from actual stereo TX. Even with PA off, the wire must carry
  // the full signal. Do not depend on the number of idle DMA buffers.
  const normal = [4000, -2000, 0, 4000, -4000, 2000, 0, -4000];
  const bursts = [
    normal,
    [0, -2000, -1000, 2000, 0, 2000, 1000, -2000], // left muted
    [4000, -200, 900, 2200, -4000, 200, -900, -2200], // right -20 dB
    [0, 0, 0, 0, 0, 0, 0, 0], // PA off
    normal,
  ];
  const left = [8000, 0, 2000, 4000, -8000, 0, -2000, -4000];
  const right = [0, -4000, -2000, 4000, 0, 4000, 2000, -4000];
  let frame = 0;
  for (const expected of bursts) {
    while (frame * 4 < wire.length && wire.readInt32LE(frame * 4) === 0) {
      assert.equal(speaker.readInt16LE(frame * 2), 0);
      frame++;
    }
    assert(frame * 4 < wire.length, "missing stereo burst");
    for (let i = 0; i < 64; i++, frame++) {
      const k = i % 8;
      assert.equal(wire.readInt16LE(frame * 4), left[k]);
      assert.equal(wire.readInt16LE(frame * 4 + 2), right[k]);
      assert.equal(speaker.readInt16LE(frame * 2), expected[k], `speaker frame ${frame}`);
    }
  }
  assert(!wire.subarray(frame * 4).some(Boolean));
  assert(!speaker.subarray(frame * 2).some(Boolean));
}

const widths = [
  [16, 16],
  [16, 32],
  [24, 24],
  [24, 32],
  [32, 32],
] as const;
const codecFormats = [0x60, 0, 0x80];
const matrix = widths.flatMap((width) => codecFormats.map(() => width));

// The 1 and 2 kHz inputs repeat together every 16 frames at 16 kHz.
// DMA can start anywhere in the cycle. Check the entire 256-frame window.
function microphoneCrcs(bytes: number) {
  const frame = 2 * bytes;
  const pcm = Buffer.alloc((256 + 15) * frame);
  for (let i = 0; i < pcm.length / frame; i++) {
    // The signed source occupies the last two bytes of each LE container.
    pcm.writeInt16LE(i % 16 < 8 ? 10000 : -10000, i * frame + bytes - 2);
    pcm.writeInt16LE(i % 8 < 4 ? 10000 : -10000, i * frame + frame - 2);
  }
  const valid = new Set<string>();
  for (let i = 0; i < 16; i++) {
    const samples = pcm.subarray(i * frame, (i + 256) * frame);
    valid.add(crc32(samples).toString(16).padStart(8, "0"));
  }
  return valid;
}

void test("ES8389 stereo capture in 16-, 24- and 32-bit slots, channel copy, gain, mute and mono speaker", (t) => {
  const { stdout, trace, speaker } = run(
    t,
    diagnostic,
    [
      marker(want[0]),
      cmd("part codec input set:mic1-hz=1000"),
      cmd("part codec input set:mic2-hz=2000"),
      serial("A"),
      wait("@F1 1 sync 65", "4s"),
      serial("Q"),
      wait("@F1 2 sync 81"),
      delay(20),
    ],
    { console: "usb-jtag", audio: "controls" },
  );
  assert.deepEqual(records(stdout), [want[0], "@F1 1 sync 65 0 0", "@F1 2 sync 81 0 0"]);
  assert.deepEqual(stdout.match(/^(?:ES8389|ADC[12]) .+$/gm), [
    "ES8389 id=8389",
    "ADC1 peak=10000 edges=32",
    "ADC2 peak=10000 edges=64",
    "ADC1 peak=10000 edges=32",
    "ADC2 peak=10000 edges=32",
    "ADC1 peak=0 edges=0",
    "ADC2 peak=1000 edges=64",
  ]);

  const reads = checkRegisters(stdout, "RX");
  assert.deepEqual(
    reads.map((r) => [r.data, r.slot]),
    matrix,
  );
  for (const { data, length, crc } of reads) {
    assert.equal(length, 256 * 2 * (data / 8));
    assert(microphoneCrcs(data / 8).has(crc), JSON.stringify({ data, crc }));
  }

  const transfers = i2c(trace, "codec", 1, 0x10);
  assert.deepEqual(transfers[0], { write: [0xfd], read: [0x83, 0x89] });
  assert.deepEqual(
    transfers.filter(({ write }) => write[0] === 0x20).map(({ write }) => write[1]),
    [0x60, 0x62, ...widths.flatMap(() => codecFormats)],
  );
  checkCodecFormats(trace, 16000);
  playback(trace, speaker());
});

void test("ADC2 follows the F318 rail divider on GPIO51 and recovers after saturation", (t) => {
  // Stock wiper positions in percent and equivalent VCC_OUT in mV.
  const samples = [
    [0, 0],
    [40, 3300],
    [45, 3712.5],
    [51, 4207.5],
    [60, 4950],
    [61, 5032.5],
    [40, 3300],
  ] as const;
  const steps = samples.flatMap(([position], i) => [
    cmd("part battery input set:position=" + position),
    serial("V"),
    wait(`@F1 ${i + 1} sync 86`),
  ]);
  const { stdout, trace } = run(t, diagnostic, [marker(want[0]), ...steps, delay(20)], {
    console: "usb-jtag",
  });

  // R14 above BAT_ADC, R21 below. Check the guest separately from the drive trace.
  const pad = samples.map(([, rail]) => (rail * 10) / (15 + 10));
  const expected = pad.map((mv) => {
    // esp-emu S31 range ±2000 mV, ESP-IDF S31 full-scale code 4393.
    const raw = Math.round(((2000 + Math.min(mv, 2000)) * 4393) / 4000);
    return `ADC gpio=51 unit=2 channel=1 raw=${raw}`;
  });
  assert.deepEqual(stdout.match(/^ADC .+$/gm), expected);
  const drives = trace.flatMap(({ part, msg }) =>
    part === "battery" && msg.AnalogDrive ? [msg.AnalogDrive] : [],
  );
  assert.deepEqual(
    drives,
    [1650, ...pad].map((millivolts) => ({ pin: 51, millivolts })),
  );
});

function sdImage(offset: number) {
  const card = Buffer.alloc(512 * 1024);
  const blocks = card.subarray(7 * 512, 9 * 512);
  for (let i = 0; i < blocks.length; i++) blocks[i] = (i * 37 + (i >> 8) + offset) & 255;
  const checksum = crc32(blocks).toString(16).padStart(8, "0");
  return { card, report: `SDMMC slot=0 width=4 ctype=1 ssr=2 crc=${checksum}` };
}

void test("SDMMC reads four-bit slot 0, detects removal and reads the replacement", (t) => {
  const a = sdImage(0);
  const b = sdImage(1);
  assert.notEqual(a.report, b.report);

  const { stdout } = run(
    t,
    diagnostic,
    [
      marker(want[0]),
      cmd("sd eject slot"),
      serial("S"),
      wait("@F1 1 sync 83", "2s"),
      serial("Q"),
      wait("@F1 2 sync 81"),
      cmd("sd insert replacement.img,ro,slot=0"),
      serial("S"),
      wait("@F1 3 sync 83", "2s"),
      serial("Z"),
      wait("@F1 4 sync 90"),
      delay(20),
    ],
    { card: a.card, replacement: b.card, console: "usb-jtag" },
  );
  records(stdout); // Check USB framing before comparing the interleaved reports.
  assert.deepEqual(stdout.match(/^(?:SDMMC|@F1) .+$/gm), [
    a.report,
    want[0],
    "SDMMC init ESP_ERR_TIMEOUT",
    "@F1 1 sync 83 0 0",
    "@F1 2 sync 81 0 0",
    b.report,
    "@F1 3 sync 83 0 0",
    "@F1 4 sync 90 0 0",
  ]);
  assert.doesNotMatch(stdout, /conflict found for GPIO\[23\]/);
});

void test("empty SDMMC slot times out and the guest still answers USB", (t) => {
  const { stdout } = run(
    t,
    diagnostic,
    [marker(want[0]), serial("Q"), marker(want[1]), delay(20)],
    {
      card: null,
      console: "usb-jtag",
    },
  );
  assert.deepEqual(stdout.match(/^SDMMC .+$/gm), ["SDMMC init ESP_ERR_TIMEOUT"]);
  assert.deepEqual(records(stdout), want.slice(0, 2));
});

void test("light sleep wakes on armed dial B, releases and answers UART0", (t) => {
  // Keep each 75 ms pulse low across the 150 ms timer deadline so the
  // guest can also confirm delivery when the pulse doesn't wake it.
  const timer = "0x10";
  const gpio = "0x80";
  const trials = [
    ["", "Q", timer, "A=1 B=1"],
    ["b", "R", timer, "A=1 B=0"],
    // From here on GPIO2 low is armed alongside the timer.
    ["", "S", timer, "A=1 B=1"],
    ["a", "T", timer, "A=0 B=1"],
    ["b", "U", gpio, "A=1 B=0"],
    ["", "V", timer, "A=1 B=1"],
  ] as const;
  const steps = trials.flatMap(([dial, byte], i) => [
    wait(`SLEEP ${i} `),
    ...(dial ? [cmd(`part dial input ${dial} after 100`)] : []),
    wait(`READY ${i} `),
    serial(byte),
    wait(`RX ${i} `),
  ]);
  steps.push(wait(`SLEEP ${trials.length} A=1 B=1`));
  const { stdout } = run(t, ".local/light-sleep-build/merged-binary.bin", steps, {
    console: "uart0",
  });

  const lines = stdout.match(/^(?:SLEEP|WAKE|READY|RX) .+$/gm) ?? [];
  for (const [i, [, byte, mask, levels]] of trials.entries()) {
    assert.equal(lines.shift(), `SLEEP ${i} A=1 B=1`);
    const wake = lines.shift();
    assert(wake);
    const timing = / us=(\d+)$/.exec(wake);
    assert(timing, wake);
    assert.equal(wake.slice(0, timing.index), `WAKE ${i} ESP_OK mask=${mask} ${levels}`);
    const elapsed = Number(timing[1]);
    if (mask === gpio) assert(elapsed >= 90000 && elapsed < 130000, wake);
    else assert(elapsed >= 140000 && elapsed < 160000, wake);
    assert.equal(lines.shift(), `READY ${i} A=1 B=1`);
    assert.equal(lines.shift(), `RX ${i} ${byte.charCodeAt(0)}`);
  }
  assert.deepEqual(lines, [`SLEEP ${trials.length} A=1 B=1`]);
});

function testBoard() {
  const board = structuredClone(boardConfig);
  for (const p of Object.values(board.parts)) p.module = resolve("dist/board", p.module);
  return board;
}

void test("misrouted touch SDA prevents the guest reading the ID", (t) => {
  const board = testBoard();
  board.parts.touch.pins.SDA = 26;

  const { stdout, trace } = run(t, diagnostic, [wait("i2c_master_transmit_receive", "1s")], {
    board,
    console: "usb-jtag",
  });

  assert.match(stdout, /ESP_ERR_INVALID_RESPONSE/);
  assert.match(stdout, /expression: i2c_master_transmit_receive\(touch/);
  assert(!trace.some((e) => e.part === "touch" && e.msg.BusRequest));
  assert.deepEqual(records(stdout), []);
});

void test("misrouted TE prevents readiness with two edges", (t) => {
  const board = testBoard();
  board.parts.display.pins.TE = 26;

  const { stdout } = run(t, diagnostic, [marker(want[0]), delay(20)], {
    board,
    console: "usb-jtag",
  });
  assert.deepEqual(records(stdout), ["@F1 0 ready 181 0 0"]);
});

function rustSteps(input: string) {
  return [
    wait("READY V1", "3s"),
    serial("Q"),
    wait("D13 RX 51"),
    cmd(input),
    delay(180),
    serial("Z"),
    wait("D13 RX 5a", "40ms"),
    delay(20),
  ];
}

function halLines(s: string) {
  const lines = s.match(/^[^\n]*D13 [^\n]*(?:\n|$)/gm) ?? [];
  for (const line of lines) assert.match(line, /^D13 [^\r\n]+\r?\n$/);
  return lines.map((line) => line.trimEnd());
}

const panel = ".local/panel.bin";
const initialPair = [wait("D13 PANEL", "2s"), snap("zero")];

const initialWrites = [
  [0x11, 0],
  [0x3a, 0x55],
  [0x21, 0],
  [0x29, 0],
  [0x2a, 0, 179, 0, 180],
  [0x2b, 0, 180, 0, 180],
  [0x2c, 0xf8, 0, 7, 0xe0],
];

void test("esp-hal panel draws the pair before touch setup", (t) => {
  const { stdout, trace, pixels } = run(t, panel, initialPair, { console: "uart0" });

  checkPins(t, stdout.match(/^SPI pins .+$/m)?.[0] ?? "", "12:0/0 13:1/256");
  checkRegistration(trace);
  checkWrites(trace, initialWrites, true);
  assert(pixels("zero").equals(image("zero")), "red and green pair");
});

void test("esp-hal panel follows polled touch and answers UART after release", (t) => {
  const events = ["D13 TOUCH 1 261 151", "D13 TOUCH 1 152 267", "D13 TOUCH 0 0 0"] as const;
  const { stdout, trace, pixels } = run(
    t,
    panel,
    [
      ...initialPair,
      wait("D13 ID 181"),
      delay(20),
      cmd("part touch input down:261,151"),
      wait(events[0]),
      snap("down"),
      cmd("part touch input move:152,267"),
      wait(events[1]),
      snap("moved"),
      cmd("part touch input up"),
      wait(events[2]),
      snap("up"),
      serial("Z"),
      wait("D13 RX 5a"),
      delay(20),
    ],
    { console: "uart0" },
  );

  assert.deepEqual(halLines(stdout), ["D13 PANEL", "D13 ID 181", ...events, "D13 RX 5a"]);
  for (const name of ["zero", "down", "moved", "up"] as const)
    assert(pixels(name).equals(image(name)), name);
  spiRouting(t, stdout, trace, "12:0/0 13:1/256");
  checkTouch(trace, ["181", "0,0,0,0,0", "1,1,5,0,151", "1,0,152,1,11", "0,0,0,0,0"]);

  const ops = [...initialWrites];
  for (const [x, y] of [
    [261, 151],
    [152, 267],
  ] as const) {
    for (const byte of [255, 0]) ops.push(...pixelWrite(x, y, byte, byte));
  }
  checkWrites(trace, ops, true);
});

void test("esp-hal touch and display resets isolate SPI and shared I²C devices", (t) => {
  const { stdout, trace, pixels } = run(
    t,
    panel,
    [
      wait("D13 ID 181"),
      serial("I"),
      wait("D13 RESET 9 "),
      snap("touch"),
      wait("D13 RESET 18 "),
      snap("display"),
      wait("D13 RX 49"),
      snap("awake"),
      cmd("part touch input down:180,180"),
      wait("D13 TOUCH 1"),
      snap("pressed"),
      cmd("part touch input up"),
      wait("D13 TOUCH 0"),
      snap("released"),
      serial("Q"),
      wait("D13 RX 51"),
      delay(20),
    ],
    { console: "uart0" },
  );
  assert.deepEqual(halLines(stdout), [
    "D13 PANEL",
    "D13 ID 181",
    "D13 RESET 9 -1 6",
    "D13 RESET 18 181 6",
    "D13 RX 49",
    "D13 TOUCH 1 180 180",
    "D13 TOUCH 0 0 0",
    "D13 RX 51",
  ]);

  // Confirm the writes reached the panel inside each separate low interval.
  let released = -1;
  for (const pin of [9, 18]) {
    const low = trace.findLastIndex(
      ({ msg }) => msg.GpioLevel?.pin === pin && !msg.GpioLevel.level,
    );
    const high = trace.findLastIndex(
      ({ msg }) => msg.GpioLevel?.pin === pin && msg.GpioLevel.level,
    );
    assert(low > released && high > low);
    released = high;
    const held = trace.slice(low + 1, high);
    const pair = pin === 9 ? [248, 0, 0, 31] : [255, 255, 255, 255];
    checkWrites(
      held,
      [
        [0x2a, 0, 179, 0, 180],
        [0x2b, 0, 180, 0, 180],
        [0x2c, ...pair],
      ],
      true,
    );
    const touch = held.filter((e) => e.part === "touch" && e.msg.BusReply);
    assert.deepEqual(
      touch.map(({ msg }) => [msg.BusReply?.ack, msg.BusReply?.data]),
      pin === 9 ? [[false, []]] : [[true, [181]]],
    );
    assert.deepEqual(i2c(held, "haptic", 0, 0x5a), [{ write: [3], read: [6] }]);
  }
  assert(pixels("touch").equals(image("one")), "blue write during touch reset");
  assert(
    pixels("display").equals(Buffer.alloc(360 * 360 * 4, Buffer.from([0, 0, 0, 255]))),
    "blank during display reset",
  );
  assert(pixels("awake").equals(image("one")), "retained blue marker after display reset");
  const pressed = image("one");
  pressed.writeUInt32BE(0xffffffff, 4 * (180 * 360 + 180));
  assert(pixels("pressed").equals(pressed), "touch covers the blue marker");
  assert(pixels("released").equals(image("one")), "touch release restores the blue marker");
});

const ready = ["D13 HAL READY V1", "D13 RX 51"];

void test("esp-hal polling observes both edges and responds after release", (t) => {
  const { stdout } = run(t, ".local/poll.bin", rustSteps("part dial input b"), {
    console: "uart0",
  });
  assert.deepEqual(halLines(stdout), [...ready, "D13 LOW true", "D13 LOW false", "D13 RX 5a"]);
});

void test("esp-hal falling IRQ limitation isolated with upstream pushbutton", (t) => {
  for (const pin of [3, 2, 3]) {
    const board = {
      parts: {
        btn: {
          module: resolve(".local/esp-emu-1.7.0-examples/button/pushbutton.wasm"),
          pins: { A: pin },
        },
      },
    };
    const failure =
      pin === 2
        ? /Script: failed at step 7 \(wait-serial\): 'D13 RX 5a' did not appear within 40ms/
        : undefined;
    const { stdout, trace } = run(t, ".local/isr.bin", rustSteps("part btn input press"), {
      board,
      console: "uart0",
      ...(failure && { failure }),
    });

    assert.deepEqual(halLines(stdout), pin === 2 ? ready : [...ready, "D13 RX 5a"]);
    assert.deepEqual(
      trace.filter((e) => e.part === "btn" && e.msg.GpioDrive).map((e) => e.msg.GpioDrive),
      [{ pin, level: false }],
    );
  }
});

function txFrames(bits: number) {
  return bits === 24 ? 96 : 64;
}

function txBuffer(bits: number) {
  const words = [
    0x1234cdef, 0, 0, -0x23451234, 0x1234cdef, -0x1234cdef, 0x1234cdef, 0x1234cdef, -1, -1,
    0x7fffffff, -0x80000000, 0x1c000, 0x2c000, 0x4000, 0xe000,
  ];
  const bytes = bits / 8;
  const pattern = Buffer.alloc(words.length * bytes);
  for (const [i, word] of words.entries()) {
    pattern.writeIntLE(Math.floor(word / 2 ** (32 - bits)), i * bytes, bytes);
  }
  return Buffer.alloc(txFrames(bits) * 2 * bytes, pattern);
}

function checkRegisters(stdout: string, direction: "TX" | "RX") {
  const lines = stdout.matchAll(/^(TX|RX) conf=(\w+) conf1=(\w+) bytes=(\d+) crc=(\w+)/gm);
  return [...lines].map(([, port, a, b, length, crc]) => {
    assert.equal(port, direction);
    assert(crc);
    const conf = Number("0x" + a);
    const conf1 = Number("0x" + b);
    // MSB shift and left alignment, no bit reversal, 24-bit fill or byte swap.
    assert.equal(conf & 0x5a080, 0xa000);
    const data = ((conf1 >>> 14) & 31) + 1;
    const slot = (conf1 >>> 27) + 1;
    assert.equal((conf1 & 0x1ff) + 1, slot); // WS width
    const mclk = data === 24 ? 384 : 256;
    assert.equal(((conf >>> 21) & 63) + 1, mclk / (2 * slot));
    return { data, slot, length: Number(length), crc };
  });
}

void test("ES8389 playback separates TX data, slot and DAC word widths", (t) => {
  const { stdout, trace, speaker } = run(
    t,
    diagnostic,
    [
      marker(want[0]),
      serial("T"),
      wait("@F1 1 sync 84", "2s"),
      serial("Q"),
      wait("@F1 2 sync 81"),
      delay(20),
    ],
    { console: "usb-jtag", audio: "controls" },
  );
  assert.deepEqual(records(stdout), [want[0], "@F1 1 sync 84 0 0", "@F1 2 sync 81 0 0"]);
  const writes = checkRegisters(stdout, "TX");
  assert.deepEqual(
    writes.map((w) => [w.data, w.slot]),
    [...matrix, ...Array.from({ length: 8 }, () => [32, 32])],
  );
  for (const { data, length, crc } of writes) {
    const pcm = txBuffer(data);
    assert.equal(length, pcm.length);
    assert.equal(Number("0x" + crc), crc32(pcm));
  }
  checkTxSamples(trace, monoSamples(speaker(), 16000), writes);
});

function* txPackets(trace: Trace) {
  const transfers = i2c(trace, "codec", 1, 0x10).values();
  const regs = new Map([
    [0x43, 0],
    [0x44, 0],
  ]);
  let bits = 0;
  let enabled = false;
  for (const { part, msg, t_ns } of trace) {
    if (msg.GpioLevel?.pin === 49) enabled = msg.GpioLevel.level;
    if (part !== "codec") continue;
    if (msg.BusReply) {
      const transfer = transfers.next();
      assert(!transfer.done);
      const [reg, value] = transfer.value.write;
      if (reg !== undefined && value !== undefined) regs.set(reg, value);
    }
    if (msg.I2sFormat && !msg.I2sFormat.receive) {
      bits = msg.I2sFormat.bits;
      assert.deepEqual(msg.I2sFormat, { bits, channels: 2, receive: false, sample_rate_hz: 16000 });
    }
    if (!msg.I2sOut) continue;
    const pcm = Buffer.from(msg.I2sOut.pcm);
    assert.equal(pcm.length, (txFrames(bits) * 2 * bits) / 8);
    const controls = [regs.get(0x40), regs.get(0x43), regs.get(0x46), regs.get(0x47)];
    yield { bits, enabled, pcm, t_ns, controls, route: regs.get(0x44) };
  }
}

function checkTxSamples(trace: Trace, speaker: Buffer, writes: { data: number }[]) {
  // Round and saturate each gained channel before truncating the mean toward zero.
  const high = [2330, -4515, 0, 4660, -1, 0, 1, 0];
  const full = [2330, -4514, 0, 4661, 0, 0, 2, 0];
  const silent = [0, 0, 0, 0, 0, 0, 0, 0];
  // DAC format/mute, volume link, left and right volume at each active buffer.
  const narrow = [0x60, 0, 0xbf, 0xbf];
  const wide = [0x80, 0, 0xbf, 0xbf];
  const bursts: { controls: number[]; mono: number[]; route?: number; shutdown?: boolean }[] = [
    ...widths.flatMap(([bits]) => [
      { controls: narrow, mono: high },
      { controls: [0, 0, 0xbf, 0xbf], mono: bits === 16 ? high : full },
      { controls: wide, mono: bits === 16 ? high : full },
    ]),
    { controls: [0x80, 0, 0xe7, 0xbf], mono: [16383, -4514, 14053, 18714, 0, 0, 10, 2] },
    { controls: [0x80, 0x40, 0xe7, 0xbf], mono: [16383, -16384, 0, 32767, 0, 0, 23, 6] },
    { controls: [0x81, 0x40, 0xe7, 0xbf], mono: [16383, 0, 16383, 16383, 0, 16383, 9, 1] },
    { controls: wide, mono: silent, shutdown: true },
    { controls: wide, mono: full },
    // Copy one DAC to both outputs, then restore stereo.
    { controls: wide, route: 0x20, mono: [0, -9029, -4661, 4661, 0, -32768, 3, 1] },
    { controls: wide, route: 0x10, mono: [4661, 0, 4661, 4661, 0, 32767, 2, 0] },
    { controls: wide, mono: full },
  ];
  // Three DAC settings per configuration before the final controls.
  const restarts = new Set(widths.slice(1).map((_, i) => (i + 1) * codecFormats.length));
  let frame = 0,
    burst = 0,
    last = 0;
  for (const { bits, enabled, pcm, t_ns, controls, route } of txPackets(trace)) {
    // Permit a restart gap only between configurations.
    const duration = txFrames(bits) * 62500;
    if (last && Math.abs(t_ns - last - duration) > 62500) {
      assert(restarts.delete(burst) && t_ns > last + duration);
    }
    last = t_ns;
    let expected = silent;
    if (pcm.some(Boolean)) {
      const stimulus = bursts[burst];
      assert(stimulus);
      assert.deepEqual(controls, stimulus.controls);
      expected = stimulus.mono;
      assert.equal(bits, writes[burst]?.data);
      assert.deepEqual(pcm, txBuffer(bits));
      assert.equal(route, stimulus.route ?? 0);
      assert.equal(enabled, !stimulus.shutdown);
      burst++;
    }
    for (let i = 0; i < txFrames(bits); i++, frame++) {
      assert.equal(
        speaker.readInt16LE(frame * 2),
        expected[i % 8],
        `burst ${burst}, frame ${frame}`,
      );
    }
  }
  assert.equal(burst, bursts.length);
  assert.equal(speaker.length, frame * 2);
}
