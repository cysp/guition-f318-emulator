#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")/.."

mkdir -p .local
export IDF_TOOLS_PATH="$PWD/.local/idf-tools"
idf=.local/idf

if [ ! -d "$idf/.git" ]; then
  git clone --depth 1 -b v6.1 https://github.com/espressif/esp-idf.git "$idf"
fi
test "$(git -C "$idf" rev-parse HEAD)" = fff9895c82d744c7237be8847347bdd1b07c6643
git -C "$idf" submodule update --init --depth 1 --jobs 5

bash "$idf/install.sh" esp32s31

(
  source "$idf/export.sh"
  export IDF_COMPONENT_MANAGER=0 CMAKE_BUILD_PARALLEL_LEVEL=4
  cd firmware/diagnostic

  # An existing menuconfig can override tracked defaults. Leave it untouched.
  mkdir -p build
  : > build/diagnostic.sdkconfig
  idf.py --preview -D IDF_TARGET=esp32s31 -D SDKCONFIG="$PWD/build/diagnostic.sdkconfig" \
    -D SDKCONFIG_DEFAULTS="$PWD/sdkconfig.defaults" merge-bin
)
