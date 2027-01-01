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
  # Let ESP-IDF find project defaults even after an environment or CMake cache override.
  unset SDKCONFIG_DEFAULTS

  # An existing menuconfig can override tracked defaults. Leave it untouched.
  build_guest() {
    local project=$1 build=$2
    mkdir -p "$build"
    : > "$build/diagnostic.sdkconfig"
    idf.py --preview -C "$project" -B "$build" -D IDF_TARGET=esp32s31 \
      -D SDKCONFIG="$build/diagnostic.sdkconfig" -D SDKCONFIG_DEFAULTS= merge-bin
  }

  build_guest "$PWD/firmware/diagnostic" "$PWD/firmware/diagnostic/build"
  build_guest "$PWD/$idf/examples/storage/nvs/nvs_rw_blob" "$PWD/.local/nvs-build"
  build_guest "$PWD/firmware/light-sleep" "$PWD/.local/light-sleep-build"
)
