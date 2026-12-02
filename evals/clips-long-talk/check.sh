#!/usr/bin/env bash
# Passes when the clips run in <project-dir> delivered at least 3 captioned clips to Reels and to
# Shorts, every check of the shipped files passed, the user answered every gate, and the run ended.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
exec node "$here/../lib/check.mjs" "${1:?usage: check.sh <project-dir>}" \
  --platforms reels,shorts --min-clips 3 --captions
