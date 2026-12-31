import { execFileSync } from "node:child_process";
import { writeFileSync, cpSync, copyFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { chdir } from "node:process";

import board from "../board.json" with { type: "json" };

chdir(resolve(import.meta.dirname, ".."));

const built = "parts/target/wasm32-unknown-unknown/release";
const stock = ".local/esp-emu-1.7.0-examples";
const modules = new Map([
  ["potentiometer.wasm", stock + "/analog"],
  ["ws2812.wasm", stock + "/ws2812"],
  ["st77916.wasm", built],
  ["cst816.wasm", built],
  ["sscm110100.wasm", built],
  ["init_stub.wasm", built],
]);

execFileSync(
  "./rust.sh",
  [
    "cargo",
    "build",
    "--locked",
    "--manifest-path",
    "parts/Cargo.toml",
    "--target-dir",
    "parts/target",
    "--release",
    "--target",
    "wasm32-unknown-unknown",
  ],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      CARGO_ENCODED_RUSTFLAGS: "--remap-path-prefix=" + process.cwd() + "=/f318",
    },
  },
);

rmSync("dist", { recursive: true, force: true });

for (const dir of ["dist/board", "dist/resources"]) mkdirSync(dir, { recursive: true });
copyFileSync("board.json", "dist/board/board.json");

for (const name of new Set(Object.values(board.parts).map((p) => p.module))) {
  const dir = modules.get(name);
  if (!dir) throw Error("Unknown module " + name);
  copyFileSync(dir + "/" + name, "dist/board/" + name);
}

copyFileSync(".local/esp-emu", "dist/esp-emu");

const card = "dist/resources/card.img";
if (process.platform === "darwin") {
  execFileSync("mkfile", ["-n", "64m", card]);
  const geometry = "-S 512 -P 512 -s 131072 -c 4 -o 0 -h 16 -u 32";
  execFileSync("newfs_msdos", ["-I", "0x3636F318", "-F", "16", ...geometry.split(" "), card]);
} else {
  execFileSync("truncate", ["-s", "64M", card]);
  execFileSync("mkfs.fat", ["--invariant", "-F", "16", "-s", "4", card]);
}

writeFileSync("dist/package.json", JSON.stringify({ private: true, type: "module" }));
cpSync("node_modules/ws", "dist/node_modules/ws", { recursive: true });

cpSync("host", "dist/host", { recursive: true });

execFileSync(
  "node_modules/.bin/vite",
  ["build", "web", "--outDir", "../dist/web", "--emptyOutDir"],
  { stdio: "inherit" },
);
