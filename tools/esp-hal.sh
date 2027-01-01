#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")/.."

target=riscv32imafc-unknown-none-elf
./rust.sh rustup target add "$target"

case "$(uname -sm)" in
  'Darwin arm64')
    host=aarch64-apple-darwin
    sha=4313a4cf3e05036d4e1d8edeef938a11661eb5b9ba5759cabbf48ad4f6fbc180
    ;;
  'Linux x86_64')
    host=x86_64-unknown-linux-gnu
    sha=8ab3bafeb212ccb1d7a9c422936b9bc86f8b00fe2731053ed8ab875c8d2f0c4d
    ;;
  *) exit 1 ;;
esac

zip=.local/espflash.zip
if ! echo "$sha  $zip" | shasum -a 256 -c - 2> /dev/null; then
  curl -fsSL --retry 3 "https://github.com/esp-rs/espflash/releases/download/v4.7.0/espflash-$host.zip" -o "$zip"
  echo "$sha  $zip" | shasum -a 256 -c -
fi

unzip -p "$zip" espflash > .local/espflash
chmod +x .local/espflash

./rust.sh bash -c 'cd firmware/esp-hal && cargo build --locked --release --target-dir target'

for mode in poll isr panel; do
  .local/espflash save-image --chip esp32s31 --merge --skip-padding -s 16mb \
    "firmware/esp-hal/target/$target/release/$mode" ".local/$mode.bin"
done
