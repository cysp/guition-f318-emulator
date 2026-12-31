#!/usr/bin/env bash
set -euo pipefail

export PATH="$PWD/.local/bin:$PATH"
if [[ $(uname -s) == Darwin ]] && ! command -v clang-format > /dev/null; then
  export PATH="$(dirname "$(xcrun --find clang-format)"):$PATH"
fi

sources=(tools host shared web tests)
case "${1:-}" in
  --check)
    oxfmt --check "${sources[@]}"
    clang-format --dry-run --Werror firmware/diagnostic/main/*.c
    shfmt -d -i 2 -ci -sr ./*.sh tools/*.sh
    ;;
  "")
    oxlint --fix -A all -D import/newline-after-import "${sources[@]}"
    oxfmt --write "${sources[@]}"
    clang-format -i firmware/diagnostic/main/*.c
    shfmt -w -i 2 -ci -sr ./*.sh tools/*.sh
    ;;
  *) exit 2 ;;
esac

./rust.sh cargo fmt --all --manifest-path parts/Cargo.toml "$@"
./rust.sh cargo fmt --manifest-path firmware/esp-hal/Cargo.toml "$@"
