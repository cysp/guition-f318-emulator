# GUITION F318 emulator

Build a virtual F318 with Espressif’s esp-emu 1.7.0. The
[original boot log and screenshots](docs/evidence/README.md) show the
factory firmware running on the emulated ESP32-S31.

You’ll need **Node.js 26** and **npm**, plus the tools for your platform.

- **Apple Silicon Mac** — Xcode Command Line Tools
- **x86-64 Linux** — build tools, dosfstools, Git, curl, tar, unzip and `shasum`

The diagnostic builds also need Python 3.13 with venv, CMake and Ninja.
The browser tests use Chrome.
Install shfmt and clang-format for source formatting checks.

```sh
./setup.sh --no-factory
npm run guests
npm run verify
```

Run `./setup.sh` and `npm run factory` to test the GUITION V1.0 image.

Use `FIRMWARE=/path/to/merged.bin node dist/host/main.ts --headless` for a terminal session.
For the browser viewer, run `npm run dev` and open the URL in your terminal.
