#!/usr/bin/env bash
# Makes the source of this eval in <dest-dir>: pattern.mp4, 12 s of ffmpeg's moving test pattern
# at 1280x720 with a 440 Hz tone. Made here with lavfi, so nothing is downloaded or committed.
set -euo pipefail
dest=${1:?usage: fetch.sh <dest-dir>}
mkdir -p "$dest"
ffmpeg -v error -y -f lavfi -i testsrc2=duration=12:size=1280x720:rate=30 \
  -f lavfi -i sine=frequency=440:duration=12 \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "$dest/pattern.mp4"
