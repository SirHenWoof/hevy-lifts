#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
mkdir -p ../build
set -euo pipefail
test -f frames/f058.png
ln -sf f000.png frames/f059.png
bash denoise.sh
node layer.cjs
bash encode.sh
bash verify.sh
