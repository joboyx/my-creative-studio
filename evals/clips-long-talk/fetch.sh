#!/usr/bin/env bash
# Gets the source film of this eval: downloads it once into evals/.cache/ (or $MYCS_EVAL_CACHE),
# checks its sha256, and copies it into <dest-dir> as ksc-2010-speech.mp4. The film is never
# committed.
#
# Source: President Barack Obama's speech on the future of US space exploration at NASA's
# Kennedy Space Center, 15 April 2010, with the introduction by NASA Administrator Charles
# Bolden. 30 min 29 s, 800x450, English. NASA Image and Video Library, NASA ID
# ksc_041510_obamavisit_speech: https://images.nasa.gov/details/ksc_041510_obamavisit_speech
#
# Rights: a work of the US federal government (both speakers spoke in their official roles and
# NASA recorded it), so not subject to copyright in the United States (17 U.S.C. § 105). NASA's
# media usage guidelines (https://www.nasa.gov/nasa-brand-center/images-and-media/) say: "NASA
# content – images, audio, video, and media files used in the rendition of 3-dimensional
# models, such as texture maps and polygon data in any format – generally are not subject to
# copyright in the United States." Credit NASA, and do not use it to imply endorsement.
set -euo pipefail

dest=${1:?usage: fetch.sh <dest-dir>}
here=$(cd "$(dirname "$0")" && pwd)
cache=${MYCS_EVAL_CACHE:-$here/../.cache}
id=ksc_041510_obamavisit_speech
url="https://images-assets.nasa.gov/video/$id/$id~orig.mp4"
want=827686513e1ee5d2704d9a78e22f7aaba8990121cac538f3fc40ece20149cc8d
file="$cache/$id.mp4"

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

mkdir -p "$cache" "$dest"
if [ ! -f "$file" ]; then
  echo "fetch.sh: downloading $url (262 MB) once into $cache" >&2
  curl -fL --retry 3 -o "$file.part" "$url"
  mv "$file.part" "$file"
fi
got=$(sha256 "$file")
if [ "$got" != "$want" ]; then
  echo "fetch.sh: $file has sha256 $got, expected $want; remove it and run fetch.sh again" >&2
  exit 1
fi
cp "$file" "$dest/ksc-2010-speech.mp4"
