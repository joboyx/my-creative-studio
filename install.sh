#!/usr/bin/env bash
# install.sh: installs my-creative-studio from this clone for the current user, on macOS or Linux.
#
# It checks Node 22.12 or later, ffmpeg and ffprobe, then runs the skill launcher once, which runs
# `npm ci` and `npm run build` only when the dependencies or dist/ are missing or out of date. It
# links `mycs` into a user bin folder (default ~/.local/bin; never sudo) and, only with
# --skills-dir, links the skill folder into that skills folder. It ends with `mycs doctor` and
# exits with its exit code. A second run changes nothing. It refuses to replace a file or a link
# that is not its own and to use a folder it cannot write to, and it checks for both before it
# changes anything.
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: ./install.sh [--bin-dir <dir>] [--skills-dir <dir>]

  --bin-dir <dir>     where to link mycs (default: ~/.local/bin)
  --skills-dir <dir>  also link the skill into this skills folder, such as ~/.claude/skills
  -h, --help          show this help
USAGE
}

say() { printf 'my-creative-studio: %s\n' "$*"; }
fail() {
  printf 'my-creative-studio: %s\n' "$*" >&2
  exit 1
}

BIN_DIR=$HOME/.local/bin
SKILLS_DIR=
while (($#)); do
  case $1 in
    --bin-dir)
      [[ $# -ge 2 && -n $2 ]] || fail "--bin-dir needs a folder"
      BIN_DIR=$2
      shift 2
      ;;
    --skills-dir)
      [[ $# -ge 2 && -n $2 ]] || fail "--skills-dir needs a folder"
      SKILLS_DIR=$2
      shift 2
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      printf 'my-creative-studio: unknown option %s\n' "$1" >&2
      exit 2
      ;;
  esac
done

case $(uname -s) in
  Darwin | Linux) ;;
  *) fail "install.sh runs on macOS and Linux only; on Windows follow the Windows lines in README.md" ;;
esac

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
SKILL=$ROOT/skills/my-creative-studio
LAUNCHER=$SKILL/scripts/mycs
[[ -x $LAUNCHER ]] || fail "no launcher at $LAUNCHER: run install.sh from a my-creative-studio clone"

# The install command of a missing program on this system, for the problem list.
hint() {
  if [[ $(uname -s) == Darwin ]]; then
    printf 'brew install %s' "$1"
  elif command -v apt-get >/dev/null 2>&1; then
    printf 'sudo apt-get install %s' "$1"
  elif command -v dnf >/dev/null 2>&1; then
    printf 'sudo dnf install %s' "$1"
  else
    printf 'install %s with your package manager' "$1"
  fi
}

# True when `node` on PATH is version 22.12 or later.
node_ok() {
  local v major minor
  v=$(node --version 2>/dev/null) || return 1
  v=${v#v}
  major=${v%%.*}
  minor=${v#*.}
  minor=${minor%%.*}
  [[ $major =~ ^[0-9]+$ && $minor =~ ^[0-9]+$ ]] || return 1
  ((major > 22 || (major == 22 && minor >= 12)))
}

# Fails when `path` exists and is not a symlink to `target`.
check_link() {
  local target=$1 path=$2
  if [[ -L $path && $(readlink "$path") == "$target" ]]; then return 0; fi
  if [[ -e $path || -L $path ]]; then
    problems+=("$path already exists and is not a link to $target; move it away, or pick another folder")
  fi
}

# Fails when the link `path` cannot be made: its folder (or, when the folder is missing, the
# nearest folder above it, where mkdir -p starts) is not a folder this user can write to. A link
# that is already right needs no write.
check_writable() {
  local target=$1 path=$2 option=$3 dir
  if [[ -L $path && $(readlink "$path") == "$target" ]]; then return 0; fi
  dir=$(dirname "$path")
  while [[ ! -e $dir && $dir != / && $dir != . ]]; do dir=$(dirname "$dir"); done
  if [[ ! -d $dir ]]; then
    problems+=("$dir is not a folder, so $path cannot be made; pass $option with a folder you own")
  elif [[ ! -w $dir || ! -x $dir ]]; then
    problems+=("cannot write to $dir, so $path cannot be made; pass $option with a folder you own (no sudo needed)")
  fi
}

# Links `path` to `target`, or says it already is.
link() {
  local target=$1 path=$2
  if [[ -L $path && $(readlink "$path") == "$target" ]]; then
    say "$path already links to $target"
    return
  fi
  mkdir -p "$(dirname "$path")"
  ln -s "$target" "$path"
  say "linked $path -> $target"
}

problems=()
node_ok || problems+=("needs Node 22.12 or later on PATH: https://nodejs.org, or nvm install 22")
for program in ffmpeg ffprobe; do
  command -v "$program" >/dev/null 2>&1 || problems+=("needs $program on PATH: $(hint ffmpeg)")
done
check_link "$LAUNCHER" "$BIN_DIR/mycs"
check_writable "$LAUNCHER" "$BIN_DIR/mycs" --bin-dir
if [[ -n $SKILLS_DIR ]]; then
  check_link "$SKILL" "$SKILLS_DIR/my-creative-studio"
  check_writable "$SKILL" "$SKILLS_DIR/my-creative-studio" --skills-dir
fi
if ((${#problems[@]})); then
  for problem in "${problems[@]}"; do printf 'my-creative-studio: %s\n' "$problem" >&2; done
  fail "nothing was changed"
fi

# The launcher installs and builds only what is missing or older than its sources.
"$LAUNCHER" --version >/dev/null
link "$LAUNCHER" "$BIN_DIR/mycs"
[[ -z $SKILLS_DIR ]] || link "$SKILL" "$SKILLS_DIR/my-creative-studio"

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) say "$BIN_DIR is not on your PATH; add this line to your shell profile: export PATH=\"$BIN_DIR:\$PATH\"" ;;
esac

say "checking this machine (mycs doctor)"
exec "$BIN_DIR/mycs" doctor
