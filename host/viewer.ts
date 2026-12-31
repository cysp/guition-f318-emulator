import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { WebSocketServer, WebSocket } from "ws";

import type { Action, Status } from "../shared/protocol.ts";
import type { Session, Machine } from "./session.ts";

type Input = Exclude<Action, "restart" | "yield">;

function isInput(value: string): value is Input {
  if (["a", "b", "reset", "up"].includes(value)) return true;
  const xy = /^(?:down|move):(\d{1,3}),(\d{1,3})$/.exec(value);
  return xy !== null && Number(xy[1]) < 360 && Number(xy[2]) < 360;
}

// Each boot owns its queue. Native reset discards scheduled commands, so
// keep releases here until the virtual clock reaches the hold deadline.
class Run {
  readonly state = "Running";
  readonly machine: Machine;
  stats: Status["stats"] = {};
  warning = "";
  pending = 0;
  tail = Promise.resolve();
  touching = false;
  last = 0;
  next = 0;
  releaseAt = 0;

  constructor(machine: Machine) {
    this.machine = machine;
  }

  input(value: Input) {
    const down = value.startsWith("down:");
    if (
      (down && this.touching) ||
      (!this.touching && (value === "up" || value.startsWith("move:")))
    )
      return;
    if (this.pending >= 32 && value !== "up") {
      this.warning = "Input queue full";
      return;
    }

    if (down || value === "reset" || value === "up") this.touching = down;
    this.pending++;
    this.tail = this.tail.then(async () => {
      try {
        await this.deliver(value);
      } catch (error) {
        this.warning = String(error);
      } finally {
        this.pending--;
      }
    });
  }

  async clock() {
    const now = Number(await this.machine.command("part clock"));
    if (!Number.isSafeInteger(now)) throw Error("Bad guest clock");
    if (now < this.last) this.next = this.releaseAt = 0;
    this.last = now;
    return now;
  }

  async deliver(value: Input) {
    const m = this.machine;
    if (value === "reset") {
      await m.command("part touch input up");
      await m.command("reset");
      this.next = this.releaseAt = this.last = 0;
      return;
    }

    const deadline = performance.now() + 5000;
    for (;;) {
      const now = await this.clock();
      const remaining = Math.max(this.next, value === "up" ? this.releaseAt : 0) - now;
      if (remaining <= 0) break;
      if (performance.now() >= deadline) {
        if (value === "up") await m.command("part touch input up");
        throw Error("Guest clock stalled");
      }
      await sleep(Math.min(10, remaining));
    }

    const dial = value === "a" || value === "b";
    await m.command(`part ${dial ? "dial" : "touch"} input ${value}`);
    const accepted = await this.clock();
    if (value.startsWith("down:")) this.releaseAt = accepted + 143;
    this.next = accepted + (dial ? 120 : 20);
  }
}

class Client extends WebSocket {
  alive = true;
  waiting = false;
  last?: Buffer;
}

const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript"],
  [".css", "text/css"],
]);

export async function viewer(session: Session, web: string) {
  const files = new Map<string, { type: string; bytes: Buffer }>();
  for (const path of readdirSync(web, { recursive: true, encoding: "utf8" })) {
    const type = types.get(extname(path));
    if (type)
      files.set(path === "index.html" ? "/" : "/" + path, {
        type,
        bytes: readFileSync(join(web, path)),
      });
  }

  const server = createServer((req, res) => {
    const file = files.get(req.url ?? "");
    if (!file || req.headers.host !== address) return void res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": file.type,
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'self'; frame-ancestors 'none'; connect-src ws://" + address,
    });
    res.end(file.bytes);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const bound = server.address();
  if (!bound || typeof bound === "string") throw Error("Missing viewer port");
  const address = "127.0.0.1:" + bound.port;
  const origin = "http://" + address;
  const hub = new WebSocketServer({
    server,
    WebSocket: Client,
    maxPayload: 256,
    verifyClient: ({ req }: { req: IncomingMessage }) =>
      req.url === "/" &&
      req.headers.host === address &&
      req.headers.origin === origin &&
      clients.size < 8,
  });
  const { clients } = hub;
  let owner: Client | undefined;
  let generation = 0;
  let phase: Run | { state: "Restarting" | "Stopped"; warning: string } = {
    state: "Stopped",
    warning: "",
  };

  function publish(targets: Iterable<Client> = clients) {
    const machine = phase.state === "Restarting" ? undefined : session.current;
    for (const ws of targets) {
      if (ws.bufferedAmount > 1024 * 1024) ws.terminate();
      if (ws.readyState !== WebSocket.OPEN) continue;

      ws.send(
        JSON.stringify({
          state: phase.state,
          generation,
          controller: ws === owner,
          warning: phase.warning,
          serial: machine?.serial ?? "",
          diagnostics: machine?.diagnostics ?? "",
          stats: phase.state === "Running" ? phase.stats : {},
        } satisfies Status),
      );
    }
  }

  function draw(frame: Buffer) {
    for (const ws of clients) {
      if (ws.waiting || ws.last === frame || ws.readyState !== WebSocket.OPEN) continue;
      ws.waiting = true;
      ws.last = frame;
      ws.send(frame);
    }
  }

  function transfer(from: Client) {
    const open = [...clients].filter((c) => c.readyState === WebSocket.OPEN);
    const next = open[open.indexOf(from) + 1] ?? open[0];
    if (next === from) return;

    if (phase.state === "Running") phase.input("up");
    owner = next;
    publish();
  }

  async function restart() {
    if (session.closed || phase.state === "Restarting") return;
    const epoch = ++generation;
    phase = { state: "Restarting", warning: "" };
    publish();
    try {
      const m = await session.restart();
      if (epoch !== generation) return;
      const run = new Run(m);
      phase = run;
      publish();

      let statsAt = 0;
      while (epoch === generation) {
        await m.render();
        if (epoch !== generation) return;
        draw(m.frame.pixels);

        if (performance.now() >= statsAt) {
          const stats: Status["stats"] = { clock: await m.command("part clock") };
          for (const name of ["display", "dial", "touch", "haptic", "codec", "ring", "battery"])
            stats[name] = await m.command(`part ${name} state`);
          run.stats = stats;
          if (epoch !== generation) return;
          statsAt = performance.now() + 350;
          publish();
        }
        await sleep(25);
      }
    } catch (e) {
      if (epoch !== generation) return;
      phase = { state: "Stopped", warning: String(e) };
      publish();
      await session.current?.stop();
    }
  }

  hub.on("connection", (ws) => {
    owner ??= ws;
    ws.on("error", () => ws.terminate());
    ws.on("pong", () => {
      ws.alive = true;
    });
    ws.on("close", () => {
      if (ws === owner) transfer(ws);
    });

    ws.on("message", (data, binary) => {
      if (binary || !Buffer.isBuffer(data)) return ws.terminate();
      const text = data.toString();
      if (text === "drawn") {
        ws.waiting = false;
        return;
      }
      if (ws !== owner || !text.startsWith(generation + " ")) return;
      const action = text.slice(text.indexOf(" ") + 1);
      if (action === "restart") void restart();
      else if (action === "yield") transfer(ws);
      else if (!isInput(action)) ws.terminate();
      else if (phase.state === "Running") phase.input(action);
    });

    publish([ws]);
    if (phase.state === "Running") draw(phase.machine.frame.pixels);
  });

  const heartbeat = setInterval(() => {
    for (const ws of clients) {
      if (ws.alive) ws.ping();
      else ws.terminate();
      ws.alive = false;
    }
  }, 3000);
  void restart();

  return {
    origin,
    async close() {
      generation++;
      clearInterval(heartbeat);
      for (const ws of clients) ws.terminate();
      hub.close();
      const stopped = once(server, "close");
      server.close();
      server.closeAllConnections();
      await Promise.all([stopped, session.stop()]);
    },
  };
}
