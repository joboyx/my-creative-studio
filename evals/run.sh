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
  1. makes a scratch folder with a studio home (mycs setup --yes, plus the eval user's own
     settings: the storyboard and final gates ask, on a free job too) and a work folder,
  2. puts the job's source into the work folder (the job's fetch.sh),
  3. starts the job's answer-gates.mjs, when it has one, to answer the gates on the page,
  4. starts the agent in the work folder with bin/ on PATH and a prompt of SKILL.md and task.md,
     in a process group of its own,
  5. waits until the agent exits, has run MYCS_EVAL_TIMEOUT seconds in all (default 7200), or
     has run MYCS_EVAL_END_GRACE seconds past the end of its run (default 300); then stops the
     agent, every process it left behind, and the mycs serve of its project,
  6. runs the job's check.sh on the project the agent made.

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
# setup writes no budget, so the eval jobs, which make no paid call, are free, and a free job asks
# at no gate. The eval user wants to approve the plan and the finals, as a user may set in
# settings.json: the checks read those answers.
node --input-type=module -e '
import { readFileSync, writeFileSync } from "node:fs";
const file = process.argv[1];
const settings = JSON.parse(readFileSync(file, "utf8"));
settings.gates.overrides = { storyboard: "ask", final: "ask" };
writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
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
  printf 'Use the agent skill in %s/skills/my-creative-studio/SKILL.md (read it first).\n\n' "$repo"
  cat "$dir/task.md"
} >"$scratch/prompt.md"

# The agent runs in a process group of its own (job control on), so run.sh can stop it and
# every child it left in that group: an agent tool may keep its session open while a background
# command such as `mycs serve` runs, and a server it left behind keeps the eval from ending.
set -m
(cd "$work" && eval "$MYCS_EVAL_AGENT") <"$scratch/prompt.md" >"$scratch/agent.log" 2>&1 &
agent=$!
set +m

# The process ids under a process, children first.
descendants() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null); do
    descendants "$child"
    echo "$child"
  done
}

project_files() {
  find "$work" -maxdepth 3 -path "*/.my-creative-studio/$1" 2>/dev/null
}

run_ended() {
  local log
  while IFS= read -r log; do
    grep -q '"type":"run.end"' "$log" && return 0
  done < <(project_files events.jsonl)
  return 1
}

# Stops the agent's process group, the processes under the agent, and the page servers that
# the projects under the work folder record in serve.json: a server the agent tool started in a
# session of its own is in neither of the first two.
stop_agent() {
  local pids record pid
  pids=$(descendants "$agent")
  while IFS= read -r record; do
    pid=$(sed -n 's/.*"pid": *\([0-9][0-9]*\).*/\1/p' "$record")
    if [ -n "$pid" ] && ps -o command= -p "$pid" 2>/dev/null | grep -q 'mycs.* serve'; then
      pids="$pids $pid"
    fi
  done < <(project_files serve.json)
  # shellcheck disable=SC2086 # one word per process id
  kill -TERM -- "-$agent" "$agent" $pids 2>/dev/null || true
  for _ in $(seq 20); do
    # shellcheck disable=SC2086
    kill -0 -- "-$agent" $pids 2>/dev/null || return 0
    sleep 0.5
  done
  # shellcheck disable=SC2086
  kill -KILL -- "-$agent" $pids 2>/dev/null || true
}

# The agent has MYCS_EVAL_TIMEOUT seconds in all (default 2 hours). Once a run in the work
# folder has ended, it has MYCS_EVAL_END_GRACE seconds more (default 5 minutes) to report and
# exit; after either, run.sh stops it and checks what it made.
timeout_s=${MYCS_EVAL_TIMEOUT:-7200}
end_grace_s=${MYCS_EVAL_END_GRACE:-300}
started=$SECONDS
ended_at=
while kill -0 "$agent" 2>/dev/null; do
  if [ $((SECONDS - started)) -ge "$timeout_s" ]; then
    echo "run.sh: the agent did not exit within $timeout_s s; stopping it" >&2
    break
  fi
  if [ -z "$ended_at" ] && run_ended; then ended_at=$SECONDS; fi
  if [ -n "$ended_at" ] && [ $((SECONDS - ended_at)) -ge "$end_grace_s" ]; then
    echo "run.sh: the agent did not exit within $end_grace_s s of the run's end; stopping it" >&2
    break
  fi
  sleep 1
done
stop_agent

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
