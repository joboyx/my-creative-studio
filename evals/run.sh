#!/usr/bin/env bash
# Runs one behaviour eval of the skill. See usage below.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: evals/run.sh <job> [--project <dir>]

Runs one behaviour eval of the skill and checks what the run left in its project folder.

  <job>             a folder under evals/: clips-long-talk, clip-test-pattern
  --project <dir>   only check a project that a run already made (no agent starts)

Without --project, set MYCS_EVAL_AGENT to the command of a fresh agent that reads its prompt on
stdin and works in its working folder (such as `claude -p` or `codex exec -`, with the
permission flags your tool needs to run commands unattended). run.sh then:
  1. makes a scratch folder with a studio home (mycs setup --yes, plus the eval user's standing
     budget_usd 0) and a work folder,
  2. puts the job's source into the work folder (the job's fetch.sh),
  3. starts the job's answer-gates.mjs, when it has one, to answer the gates on the page,
  4. starts the agent in the work folder with bin/ on PATH and a prompt of SKILL.md and task.md,
  5. runs the job's check.sh on the project the agent made.

Exit 0 when the check passes, 1 when it fails or the run could not start.

Example: evals/run.sh clip-test-pattern --project /tmp/my-run/clips
EOF
}

job=${1:-}
if [ -z "$job" ] || [ "$job" = "--help" ] || [ "$job" = "-h" ]; then
  usage
  exit 0
fi
shift
project=
while [ $# -gt 0 ]; do
  case $1 in
    --project) project=${2:?--project needs a folder}; shift 2 ;;
    *) echo "run.sh: unknown option $1" >&2; usage >&2; exit 1 ;;
  esac
done

evals=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$evals")
dir="$evals/$job"
if [ ! -f "$dir/task.md" ] || [ ! -f "$dir/check.sh" ]; then
  echo "run.sh: no eval job $job (evals/$job needs task.md and check.sh)" >&2
  exit 1
fi

if [ -n "$project" ]; then
  exec bash "$dir/check.sh" "$project"
fi

if [ -z "${MYCS_EVAL_AGENT:-}" ]; then
  echo "run.sh: set MYCS_EVAL_AGENT to the agent command (see evals/run.sh --help), or pass --project <dir>" >&2
  exit 1
fi

scratch=$(mktemp -d "${TMPDIR:-/tmp}/mycs-eval-$job-XXXXXX")
work="$scratch/work"
export MY_CREATIVE_STUDIO_HOME="$scratch/home"
export PATH="$repo/bin:$PATH"
mkdir -p "$work" "$MY_CREATIVE_STUDIO_HOME"
echo "run.sh: scratch folder $scratch" >&2
mycs setup --yes --json >/dev/null
# setup writes no budget (a user decision); the eval user keeps a standing $0 budget, as a user
# may set in settings.json: the eval jobs make no paid call.
node --input-type=module -e '
import { readFileSync, writeFileSync } from "node:fs";
const file = process.argv[1];
writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), budget_usd: 0 }, null, 2) + "\n");
' "$MY_CREATIVE_STUDIO_HOME/settings.json"
if [ -d "$dir/input" ]; then cp -R "$dir/input/." "$work/"; fi
if [ -f "$dir/fetch.sh" ]; then bash "$dir/fetch.sh" "$work"; fi

answerer=
if [ -f "$dir/answer-gates.mjs" ]; then
  node "$dir/answer-gates.mjs" --root "$work" --shots "$scratch/shots" \
    >"$scratch/answer-gates.log" 2>&1 &
  answerer=$!
fi

{
  printf 'Use the agent skill in %s/SKILL.md (read it first).\n\n' "$repo"
  cat "$dir/task.md"
} | (cd "$work" && eval "$MYCS_EVAL_AGENT") >"$scratch/agent.log" 2>&1 || true

if [ -n "$answerer" ]; then
  # It exits by itself after the run ends and its last screenshots; give it a minute for those.
  for _ in $(seq 60); do kill -0 "$answerer" 2>/dev/null || break; sleep 1; done
  kill "$answerer" 2>/dev/null || true
fi

found=$(find "$work" -maxdepth 2 -type d -name .my-creative-studio)
if [ "$(printf '%s\n' "$found" | grep -c .)" -ne 1 ]; then
  echo "run.sh: expected one studio project under $work, found: ${found:-none}" >&2
  exit 1
fi
exec bash "$dir/check.sh" "$(dirname "$found")"
