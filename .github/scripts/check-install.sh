#!/usr/bin/env bash
# Install from the fresh clone in the current folder, as a user on Linux or macOS does: install.sh,
# then mycs setup and mycs doctor through the installed command, then install.sh again, which must
# change nothing. For a throwaway CI runner only: it links mycs into ~/.local/bin and sets up the
# studio home of the user that runs it.
#
# Called by the `install` job of ci.yml (Linux) and by macos.yml.
set -euo pipefail

./install.sh --skills-dir "$RUNNER_TEMP/skills"
mycs="$HOME/.local/bin/mycs"
"$mycs" setup --yes
"$mycs" doctor

log="$RUNNER_TEMP/second.log"
./install.sh --skills-dir "$RUNNER_TEMP/skills" >"$log" 2>&1 || {
  cat "$log"
  exit 1
}
cat "$log"
grep -q 'already links to' "$log"
if grep -E '^my-creative-studio: (linked|installing|building)' "$log"; then
  echo 'the second run changed something' >&2
  exit 1
fi
