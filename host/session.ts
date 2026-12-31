import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { control } from "./control.ts";
import { Frame } from "./frame.ts";

const loopback = "127.0.0.1";

function launch(root: string, image: Buffer) {
  const dir = mkdtempDisposableSync(join(tmpdir(), "f318-"));
  try {
    writeFileSync(join(dir.path, "flash.bin"), image);
    copyFileSync(join(root, "resources/card.img"), join(dir.path, "card.img"));

    const board = resolve(root, "board/board.json");
    const args = [
      "--chip",
      "esp32s31",
      "--firmware",
      "flash.bin",
      "--cosim-board",
      board,
      "--sd",
      "card.img,ro,slot=0",
      "--control-tcp",
      loopback + ":0",
      "--net",
      "user,restrict=yes",
      "--log-color",
      "never",
    ];

    const child = spawn(resolve(root, "esp-emu"), args, {
      cwd: dir.path,
      env: { ...process.env, ESP_EMU_DISABLE_AUTOUPDATES: "1", RUST_LOG: "info" },
    });
    child.once("close", () => dir.remove());
    return child;
  } catch (error) {
    dir.remove();
    throw error;
  }
}

// One process owns its pipes, command stream and destructive display reader.
export class Machine {
  readonly child;
  readonly closed: Promise<void>;
  readonly frame = new Frame();
  serial = "";
  diagnostics = "";
  #socket = new Socket();
  #ask = control(this.#socket);
  #port = Promise.withResolvers<number>();
  #cancel = new AbortController();
  #tail = Promise.resolve();
  #pending = 0;

  constructor(root: string, image: Buffer, headless: boolean) {
    const child = (this.child = launch(root, image));
    this.closed = new Promise((done) => child.once("close", () => done()));

    const abort = (reason: Error) => this.#cancel.abort(reason);
    child.on("error", abort);
    child.stdin.on("error", abort);
    child.once("exit", (code, signal) => abort(Error("esp-emu exited " + (signal ?? code))));
    this.#cancel.signal.onabort = () => {
      this.#port.reject(this.#cancel.signal.reason);
      this.#socket.destroy();
      // A paused consumer must not prevent EOF and scratch cleanup.
      child.stdout.resume();
      child.stderr.resume();
    };

    for (const [key, source, out, limit] of [
      ["serial", child.stdout, process.stdout, 65536],
      ["diagnostics", child.stderr, process.stderr, 32768],
    ] as const) {
      source.setEncoding("utf8").on("data", (text: string) => {
        this[key] = (this[key] + text).slice(-limit);
        if (key === "diagnostics" && this.#socket.pending) {
          const match = /control channel listening on 127\.0\.0\.1:(\d+)\r?\n/.exec(
            this.diagnostics,
          );
          if (match) this.#port.resolve(Number(match[1]));
        }
        if (!headless || child.killed || out.destroyed) return;
        // Drain the finite tail after exit even when the reader is stalled.
        if (!out.write(text) && !this.#cancel.signal.aborted) {
          source.pause();
          out.once("drain", () => source.resume());
        }
      });
    }
  }

  async start() {
    const timer = setTimeout(() => void this.stop(), 10000);
    try {
      const port = await this.#port.promise;
      const { signal } = this.#cancel;
      signal.throwIfAborted();
      this.#socket.connect(port, loopback);
      await once(this.#socket, "connect", { signal });
      const clock = await this.command("part clock");
      if (!/^\d+$/.test(clock)) throw Error("Unexpected clock response " + clock);
      return this;
    } catch (e) {
      await this.stop();
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async command(request: string) {
    if (this.#pending >= 64) throw Error("Input queue full");
    this.#pending++;
    const previous = this.#tail;
    const turn = Promise.withResolvers<void>();
    this.#tail = turn.promise;
    try {
      await previous;
      this.#cancel.signal.throwIfAborted();
      const reply = await this.#ask(request);
      if (reply === "ok") return "";
      if (reply.startsWith("ok ")) return reply.slice(3);
      throw Error(reply);
    } finally {
      this.#pending--;
      turn.resolve();
    }
  }

  async render() {
    return this.frame.apply(await this.command("part display render"));
  }

  async stop() {
    this.#cancel.abort(Error("Emulator stopped"));
    if (this.child.killed || this.child.exitCode !== null || this.child.signalCode !== null)
      return this.closed;
    this.child.kill("SIGINT");
    const force = setTimeout(() => this.child.kill("SIGKILL"), 2000);
    await this.closed.finally(() => clearTimeout(force));
  }
}

export class Session {
  #image: Buffer;
  #root: string;
  #machine?: Machine;
  #state: "idle" | "switching" | "closed" = "idle";

  constructor(firmware: string, root = resolve("dist")) {
    this.#root = root;
    this.#image = readFileSync(firmware);
    if (!this.#image.length) throw Error("Empty firmware image");
  }

  async restart(headless = false) {
    if (this.#state !== "idle") throw Error("Session " + this.#state);
    this.#state = "switching";
    try {
      if (this.#machine) await this.#machine.stop();
      if (this.closed) throw Error("Session closed");
      this.#machine = new Machine(this.#root, this.#image, headless);
      return await this.#machine.start();
    } finally {
      if (!this.closed) this.#state = "idle";
    }
  }

  get current() {
    return this.#state === "idle" ? this.#machine : undefined;
  }

  get closed() {
    return this.#state === "closed";
  }

  async stop() {
    this.#state = "closed";
    await this.#machine?.stop();
  }
}
