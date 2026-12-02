#!/usr/bin/env bash
# Passes when the run in <project-dir> delivered one clip to Reels, every check of the shipped file
# passed, the user answered every gate, and the run ended.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
exec node "$here/../lib/check.mjs" "${1:?usage: check.sh <project-dir>}" \
  --platforms reels --min-clips 1
