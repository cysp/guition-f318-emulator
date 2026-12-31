import { readStatus, type Action, type Status } from "../shared/protocol.ts";

function el(id: string) {
  const node = document.getElementById(id);
  if (!node) throw Error("Missing #" + id);
  return node;
}

const canvas = document.querySelector("canvas");
if (!canvas) throw Error("Missing display");
const context = canvas.getContext("2d");
if (!context) throw Error("Canvas unavailable");
const screen = el("screen");
const socket = new WebSocket("ws://" + location.host);
socket.binaryType = "arraybuffer";

const actions = ["a", "b", "reset", "restart", "yield"] as const;
const tabs = ["serial", "diagnostics", "stats", "history"] as const;
let tab: (typeof tabs)[number] = "serial";
let latest: Status | undefined;
let pointer: number | undefined;
let history = "",
  warning = "",
  paused = false;
let seen = 0,
  delta = 0,
  last = 0;

const raw = () => screen.classList.contains("raw");
const connected = () => socket.readyState === WebSocket.OPEN;
const fresh = () => performance.now() - seen < 3000;

function can(action: Action) {
  if (!latest?.controller || !connected()) return false;
  if (action === "restart") return latest.state !== "Restarting";
  if (latest.state !== "Running") return false;
  return action === "up" || (fresh() && (!raw() || action === "yield" || action === "reset"));
}

function connection(state: Status["state"]) {
  if (!connected()) return "Disconnected · Reload";
  return fresh() || state === "Stopped" ? state : "Stale · Reload";
}

function show() {
  if (!latest) return;
  if (!can("a")) delta = 0;
  const {
    controller,
    state,
    stats: { clock = "–", dial = "" },
  } = latest;
  el("status").textContent = connection(state);
  el("role").textContent = controller ? "Controller" : "Observer";
  for (const id of actions) el(id).toggleAttribute("disabled", !can(id));

  el("time").textContent = clock + " ms virtual";
  el("warning").textContent =
    warning ||
    latest.warning ||
    (/dropped=[1-9]/.test(dial) ? "Dial queue overflow. See Board for the drop count." : "");

  if (!paused) inspect(latest);
}

function inspect(status: Status) {
  const log = el("log");
  const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 15;
  const text =
    tab === "history"
      ? history
      : tab === "stats"
        ? Object.entries(status.stats)
            .map(([k, v]) => k + "\n" + v)
            .join("\n\n")
        : status[tab];
  if (log.textContent !== text) log.textContent = text;
  if (follow) log.scrollTop = log.scrollHeight;
}

function send(value: Action) {
  if (!latest || !can(value)) return;
  socket.send(latest.generation + " " + value);
  history = (history + (latest.stats.clock ?? "–") + " ms  " + value + "\n").slice(-4096);
  el("last").textContent =
    value === "reset" ? "Reset requested · Firmware may miss input during boot" : value;
}

function release() {
  if (pointer !== undefined) send("up");
  pointer = undefined;
}

function pause(value: boolean) {
  paused = value;
  el("pause").textContent = value ? "Resume view" : "Pause view";
}

socket.onmessage = ({ data }: MessageEvent<unknown>) => {
  if (data instanceof ArrayBuffer) {
    context.putImageData(new ImageData(new Uint8ClampedArray(data), 360), 0, 0);
    if (hovered) showPixel(hovered);
    requestAnimationFrame(() => {
      if (connected()) socket.send("drawn");
    });
    return;
  }

  if (typeof data !== "string") return socket.close();
  const update = readStatus(data);
  if (update.generation !== latest?.generation) {
    delta = 0;
    context.clearRect(0, 0, 360, 360);
    pointer = undefined;
    history = warning = el("last").textContent = "";
    pause(false);
    el("status").dataset.generation = String(update.generation);
  }
  if (!update.controller) pointer = undefined;
  latest = update;
  seen = performance.now();
  show();
};

socket.onclose = () => {
  show();
  el("status").textContent = "Disconnected · Reload";
};

setInterval(() => {
  if (!fresh()) show();
}, 500);

for (const id of actions)
  el(id).onclick = () => {
    release();
    send(id);
  };

for (const button of document.querySelectorAll<HTMLButtonElement>("[aria-pressed]")) {
  button.onclick = () => {
    const name = tabs.find((t) => t === button.dataset.tab);
    if (name) {
      tab = name;
      pause(false);
      el("label").textContent = button.title;
      el("log").textContent = "";
    } else {
      release();
      if (hovered) showPixel(undefined);
      screen.className = "screen " + button.dataset.mode;
    }
    for (const b of button.parentElement?.querySelectorAll("button") ?? [])
      b.setAttribute("aria-pressed", String(b === button));
    show();
  };
}

el("pause").onclick = () => {
  pause(!paused);
  show();
};

const keys = new Map<string, Action>([
  ["ArrowLeft", "a"],
  ["ArrowDown", "a"],
  ["ArrowUp", "b"],
  ["ArrowRight", "b"],
]);
canvas.onkeydown = (e) => {
  const action = keys.get(e.key);
  if (!action || raw() || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  send(action);
};

screen.onwheel = (e) => {
  if (e.ctrlKey || !can("a")) {
    delta = 0;
    return;
  }

  e.preventDefault();
  const dy = e.deltaY * ([1, 16, 360][e.deltaMode] ?? 1);
  if (e.timeStamp - last > 200 || delta * dy < 0) delta = 0;
  last = e.timeStamp;
  delta += dy;
  const steps = Math.trunc(delta / 40);
  delta %= 40;
  for (let i = 0; i < Math.min(6, Math.abs(steps)); i++) send(steps > 0 ? "a" : "b");
  warning = Math.abs(steps) > 6 ? "Limited to six turns per wheel event" : "";
  show();
};

const position = (e: PointerEvent) => {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) * 360) / r.width;
  const y = ((e.clientY - r.top) * 360) / r.height;
  if (x < 0 || y < 0 || x >= 360 || y >= 360 || (!raw() && Math.hypot(x - 180, y - 180) > 180))
    return;
  return [Math.floor(x), Math.floor(y)] as const;
};

canvas.onpointerdown = (e) => {
  if (pointer !== undefined || e.button !== 0 || !can("a")) return;
  const xy = position(e);
  if (!xy) return;

  canvas.focus({ preventScroll: true });
  pointer = e.pointerId;
  canvas.setPointerCapture(pointer);
  send(`down:${xy[0]},${xy[1]}`);
};

let hovered: ReturnType<typeof position>;

const showPixel = (xy: typeof hovered) => {
  hovered = xy;
  el("last").textContent = xy
    ? xy + " · RGBA " + context.getImageData(...xy, 1, 1).data.join(" ")
    : "";
};

canvas.onpointerleave = () => {
  if (hovered) showPixel(undefined);
};

canvas.onpointermove = (e) => {
  const xy = position(e);
  if (raw()) {
    showPixel(xy);
  } else if (e.pointerId === pointer) {
    if (xy) send(`move:${xy[0]},${xy[1]}`);
    else release();
  }
};

canvas.onpointerup =
  canvas.onpointercancel =
  canvas.onlostpointercapture =
    (e: PointerEvent) => {
      if (e.pointerId === pointer) release();
    };

window.addEventListener("blur", release);
window.addEventListener("pagehide", release);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) release();
});
