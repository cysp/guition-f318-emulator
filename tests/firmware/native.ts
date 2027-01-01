import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type { TestContext } from "node:test";

import { PNG } from "pngjs";
import * as v from "valibot";

// Validate the fields we interpret. Compare complete opaque payloads with deepEqual.
const number = v.number();
const bytes = v.array(v.pipe(number, v.integer(), v.minValue(0), v.maxValue(255)));
const request = v.object({
  correlation_id: number,
  op: v.partial(
    v.object({
      I2c: v.object({
        bus: number,
        addr: number,
        continues: v.boolean(),
        read_len: number,
        write: bytes,
      }),
      Spi: v.object({
        cmd: v.unknown(),
        addr: v.unknown(),
        bus: number,
        dummy_cycles: number,
        cs_keep_active: v.boolean(),
        lsb_first: v.boolean(),
        three_wire: v.boolean(),
        tx_lines: number,
        line_pins: v.array(number),
        rx_len: number,
        tx: bytes,
      }),
    }),
  ),
});
const event = v.object({
  t_ns: number,
  part: v.string(),
  msg: v.partial(
    v.object({
      Register: v.object({ claims: v.array(v.unknown()) }),
      ChipReset: v.never(),
      AnalogDrive: v.object({ pin: number, millivolts: number }),
      I2sFormat: v.object({
        bits: number,
        channels: number,
        receive: v.boolean(),
        sample_rate_hz: number,
      }),
      I2sOut: v.object({ pcm: bytes }),
      GpioLevel: v.object({ pin: number, level: v.boolean() }),
      PwmState: v.object({ pin: number, high_ns: number }),
      GpioDrive: v.unknown(),
      PulseDrive: v.unknown(),
      BusRequest: request,
      BusReply: v.object({ correlation_id: number, ack: v.boolean(), op: number, data: bytes }),
    }),
  ),
});
export type Trace = v.InferOutput<typeof event>[];

export const cmd = (control: string) => ({ control });
export const snap = (name: string) => cmd("part display screenshot " + name + ".png");
export const wait = (text: string, timeout = "500ms") => ({ "wait-serial": { text, timeout } });
export const delay = (ms: number) => ({ delay: ms + "ms" });
export const serial = (s: string) => ({ "write-serial": s });

function sdCardArgs(cwd: string, card?: Buffer | null, replacement?: Buffer) {
  if (replacement) writeFileSync(cwd + "/replacement.img", replacement);
  if (card === null) return [];
  const path = cwd + "/card.img";
  if (card === undefined) symlinkSync(resolve("dist/resources/card.img"), path);
  else writeFileSync(path, card);
  return ["--sd", "card.img,ro,slot=0"];
}

const audioFilters = {
  controls: "BusRequest,BusReply,GpioLevel,I2sFormat,I2sOut",
  turns: "PulseDrive,I2sFormat,I2sOut",
};

function audioArgs(audio?: keyof typeof audioFilters) {
  if (!audio) return [];
  return ["--part-wav", "codec=speaker.wav", "--cosim-log-filter", audioFilters[audio]];
}

export function run(
  t: TestContext,
  firmware: string | null,
  steps: ReturnType<typeof cmd | typeof wait | typeof delay | typeof serial>[],
  options: {
    card?: Buffer | null;
    replacement?: Buffer;
    board?: object;
    console?: "usb-jtag" | "uart0";
    audio?: keyof typeof audioFilters;
    psramMiB?: 8 | 16 | 32;
    hostTimeoutSeconds?: number;
    failure?: RegExp;
  } = {},
) {
  const cwd = mkdtempSync(resolve(tmpdir(), "F318 native "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(cwd + "/steps.json", JSON.stringify({ name: "F318", steps }));
  if (options.board) writeFileSync(cwd + "/board.json", JSON.stringify(options.board));

  const boot = firmware === null ? ["--strap-mode", "0x02"] : ["--firmware", resolve(firmware)];
  const timeout = options.hostTimeoutSeconds ?? (firmware === null ? 4 : 30);
  const result = spawnSync(
    resolve("dist/esp-emu"),
    [
      "--chip",
      "esp32s31",
      ...boot,
      ...(options.psramMiB ? ["--psram-size", options.psramMiB + "M"] : []),
      "--net",
      "user,restrict=yes",
      "--cosim-board",
      options.board ? cwd + "/board.json" : resolve("dist/board/board.json"),
      "--script",
      "steps.json",
      "--console",
      options.console ?? "auto",
      "--log-color",
      "never",
      "--cosim-log",
      "trace.jsonl",
      ...audioArgs(options.audio),
      "--timeout",
      timeout + "s",
      ...sdCardArgs(cwd, options.card, options.replacement),
    ],
    {
      cwd,
      encoding: "utf8",
      timeout: timeout * 1000 + (firmware === null ? 1000 : 5000),
      killSignal: "SIGKILL",
      env: { ...process.env, ESP_EMU_DISABLE_AUTOUPDATES: "1", RUST_LOG: "warn" },
    },
  );

  assert.ifError(result.error);
  const { stdout, stderr } = result;
  assert.equal(result.status, options.failure ? 1 : 0, stdout.slice(-1200) + stderr.slice(-1200));
  assert.match(
    stderr,
    options.failure ?? new RegExp("^Script: completed, " + steps.length + " steps\\r?$", "m"),
  );

  const trace = readFileSync(cwd + "/trace.jsonl", "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => v.parse(event, JSON.parse(line)));

  return {
    stdout,
    stderr,
    trace,
    speaker: () => readFileSync(cwd + "/speaker.wav"),
    pixels: (name: string) => {
      const p = PNG.sync.read(readFileSync(cwd + "/" + name + ".png"));
      assert.equal(p.width, 360);
      assert.equal(p.height, 360);
      return p.data;
    },
  };
}

export function monoSamples(wav: Buffer, rate: number) {
  // esp-emu writes a PCM WAV with a 16-byte fmt chunk and mono s16le samples.
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 16), "WAVEfmt ");
  assert.equal(wav.readUInt32LE(16), 16);
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), rate);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.toString("ascii", 36, 40), "data");
  const speaker = wav.subarray(44);
  assert.equal(speaker.length, wav.readUInt32LE(40));

  return speaker;
}

export function recording(trace: Trace, wav: Buffer, rate: number) {
  const speaker = monoSamples(wav, rate);
  const wire = Buffer.concat(
    trace.flatMap(({ part, msg }) =>
      part === "codec" && msg.I2sOut ? [Buffer.from(msg.I2sOut.pcm)] : [],
    ),
  );
  assert.equal(wire.length, speaker.length * 2);
  return { wire, speaker };
}

export function checkCodecFormats(trace: Trace, rate: number) {
  const formats = trace.flatMap(({ part, msg }) =>
    part === "codec" && msg.I2sFormat ? [msg.I2sFormat] : [],
  );
  for (const receive of [false, true]) {
    assert.deepEqual(
      formats.find((f) => f.receive === receive),
      { bits: 16, channels: 2, receive, sample_rate_hz: rate },
    );
  }
}

// Pair each successful transfer before interpreting a peripheral's register data.
export function i2c(trace: Trace, name: string, bus: number, addr: number) {
  const transfers: { write: number[]; read: number[] }[] = [];
  let pending;

  for (const { part, msg } of trace) {
    if (part !== name) continue;

    if (msg.BusRequest) {
      assert.equal(pending, undefined);
      const {
        correlation_id,
        op: { I2c: op },
      } = msg.BusRequest;
      assert(op);
      pending = { correlation_id, ...op };
      assert.deepEqual([op.bus, op.addr, op.continues], [bus, addr, false]);
    }

    if (msg.BusReply) {
      assert(pending);
      const reply = msg.BusReply;
      assert.equal(reply.correlation_id, pending.correlation_id);
      assert.equal(reply.ack, true);
      assert.equal(reply.op, 1);
      assert.equal(reply.data.length, pending.read_len);
      transfers.push({ write: pending.write, read: reply.data });
      pending = undefined;
    }
  }

  assert.equal(pending, undefined);
  return transfers;
}
