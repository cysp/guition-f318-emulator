#!/bin/bash
set -euo pipefail

case "$#:${1:-}" in
  0:) factory=yes ;;
  1:--no-factory) factory=no ;;
  *)
    echo "Usage: $0 [--no-factory]" >&2
    exit 2
    ;;
esac

archive=${GUITION_ZIP:-}
if [[ -n "$archive" && "$archive" != /* ]]; then
  archive="$PWD/$archive"
fi

cd "$(dirname "$0")"
node -e 'if (parseInt(process.versions.node) < 26) throw Error("Use Node 26 or later")'

case "$(uname -sm)" in
  'Darwin arm64')
    xcode-select -p > /dev/null
    host=aarch64-apple-darwin
    emu_sha=355f45c052ff3422b8a2e1a9100c1823027d1b7701415aff0b7c849eb8b55ee7
    rustup_sha=20ef5516c31b1ac2290084199ba77dbbcaa1406c45c1d978ca68558ef5964ef5
    ;;
  'Linux x86_64')
    command -v mkfs.fat > /dev/null || {
      echo "Install dosfstools for mkfs.fat" >&2
      exit 1
    }
    host=x86_64-unknown-linux-gnu
    emu_sha=1f76d0a7857846cbbb5d2f0c2ab56bc1c3109097722e003b859b9c6b544dc95d
    rustup_sha=20a06e644b0d9bd2fbdbfd52d42540bdde820ea7df86e92e533c073da0cdd43c
    ;;
  *)
    echo 'Use Apple Silicon macOS or x86-64 Linux' >&2
    exit 1
    ;;
esac

mkdir -p .local
cd .local

verify() {
  echo "$1  $2" | shasum -a 256 -c - >&2
}

fetch() {
  if ! verify "$1" "$2" 2> /dev/null; then
    curl -fLsS --retry 3 --connect-timeout 15 --max-time 300 "$3" -o "$2.part"
    verify "$1" "$2.part"
    mv "$2.part" "$2"
  fi
}

base=https://github.com/espressif/esp-emulator/releases/download/v1.7.0
fetch "$emu_sha" native.tgz "$base/esp-emu-1.7.0-$host.tar.gz"
fetch 87b65cdad9fa4187509f9a9f31f2eb5fa1a655662e2864ed8ce9d77d59e0f52f examples.tgz "$base/esp-emu-1.7.0-examples.tar.gz"
tar xzf native.tgz --strip-components=1 "esp-emu-1.7.0-$host/esp-emu"
tar xzf examples.tgz esp-emu-1.7.0-examples/{mosaico/co5300,button/pushbutton,analog/potentiometer,ws2812/ws2812}.wasm

if [[ "$factory" == yes ]]; then
  if [[ -z "$archive" ]]; then
    archive=vendor.zip
    # GUITION manifest, in shard order. Recheck the whole ZIP before extraction.
    for hash in \
      11fd7cd075fea65ec8ef80f0822c72b22ad9467df01174d3cfb5b4390423ecfc \
      daabd841cd9c30624918a212b54b8bb2aec8aa79d283df2fa30289c1dc5cddac \
      9ffc7627e1f36d34954f8eb4d14be0d8f50f9eb4b64fb52a659774785e01f685 \
      42f98e465349239f3a36cea171e15b1fa46e8d7539e29da4e7fb11bdbb9b096f; do
      fetch "$hash" "$hash" "https://shard.jczn1688.com/$hash"
      cat "$hash"
    done > vendor.zip
  fi

  verify 2e29ad94dea315d70b7489c2d05243254174242f8653eb3ebed7395eeb700209 "$archive"
  unzip -p "$archive" '*/9-Burn/Burn operation instructions/JC3636F318_V1.0.bin' > factory.bin.part
  verify 06ea060e3bdc13fb0d24d276c26ba07de89e2e52dfe32b8f6859d406bafbfe6f factory.bin.part
  mv factory.bin.part factory.bin
fi

fetch "$rustup_sha" rustup-init "https://static.rust-lang.org/rustup/archive/1.28.2/$host/rustup-init"
chmod +x rustup-init
cd ..

if [[ ! -x .local/cargo/bin/rustup ]]; then
  ./rust.sh .local/rustup-init -y --no-modify-path --default-toolchain none
fi
./rust.sh rustup toolchain install 1.100.0 --profile minimal --component rustfmt --target wasm32-unknown-unknown --no-self-update

npm ci --ignore-scripts --no-audit --no-fund
npm run build
