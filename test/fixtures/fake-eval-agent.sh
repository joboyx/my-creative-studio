#!/usr/bin/env bash
# A fake agent for the tests of evals/run.sh. It makes a studio project and leaves processes
# behind as a real agent tool can, then exits or hangs, by FAKE_AGENT:
#   leave   starts `mycs serve` in a session of its own (out of the agent's process group, as
#           some agent tools start background commands) and a plain background child, then exits
#   hang    ends the run, starts `mycs serve` and waits on it, as an agent tool does that keeps
#           its session open while a background command runs
#   stall   waits on a child and never ends the run
# It writes the process ids it starts to pids.txt in its working folder.
set -euo pipefail
cat >/dev/null # the prompt

mycs init reel >/dev/null
cd reel

serve() {
  # perl's setsid moves the server out of this process group; exec keeps its process id.
  perl -e 'use POSIX qw(setsid); setsid(); exec @ARGV or die' mycs serve >serve.log 2>&1 &
  echo "$!" >>../pids.txt
  until [ -f .my-creative-studio/serve.json ]; do sleep 0.2; done
}

case ${FAKE_AGENT:?} in
  leave)
    serve
    sleep 600 &
    echo "$!" >>../pids.txt
    ;;
  hang)
    mycs run start --title "Fake run" --size quick --budget 0 --by user >/dev/null
    mycs gate open final --title "End the fake run?" >/dev/null
    mycs gate resolve final approve --by user >/dev/null
    mycs end >/dev/null
    serve
    sleep 600 &
    echo "$!" >>../pids.txt
    wait
    ;;
  stall)
    sleep 600 &
    echo "$!" >>../pids.txt
    wait
    ;;
esac
