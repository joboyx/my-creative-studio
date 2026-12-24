import { useEffect, useState } from 'react';
import type { RunState, StudioEvent } from '../../../src/core/pure.js';
import { type Listening, fetchListening } from '../data/api.js';
import { SNAPSHOT_MODE } from '../data/mode.js';
import { handOverText, noteReach } from './agent.js';
import { openNoteIds } from './model.js';
import './results.css';

const ASK_MS = 4000;

/**
 * What the page says about the notes nobody has answered.
 */
export interface AgentLineProps {
  /**
   * The project folder.
   */
  project: string;
  /**
   * The run.
   */
  run: string;
  /**
   * The live state of the run.
   */
  state: RunState;
  /**
   * The events of the run.
   */
  events: readonly StudioEvent[];
  /**
   * The minutes with nothing new after which the page calls a job quiet; 0 never.
   */
  quietMinutes: number;
}

/*
 * What the page server knows of the agents that wait, asked again while the page shows it. An
 * answer that does not come leaves the last one: the strip above says that the server is gone.
 */
function useListening(run: string): { listening: Listening | null; now: number } {
  const [known, setKnown] = useState<{ listening: Listening | null; now: number }>(() => ({
    listening: null,
    now: Date.now(),
  }));
  useEffect(() => {
    let on = true;
    const ask = () =>
      void fetchListening(run).then(
        (listening) => {
          if (on) setKnown({ listening, now: Date.now() });
        },
        // The time still goes on, so an agent that went quiet does not stay "still working".
        () => {
          if (on) setKnown((last) => ({ ...last, now: Date.now() }));
        },
      );
    ask();
    const timer = setInterval(ask, ASK_MS);
    return () => {
      on = false;
      clearInterval(timer);
    };
  }, [run]);
  return known;
}

/*
 * The line to paste to any agent, with a button that copies it where the browser lets a page copy.
 */
function HandOver({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  // A page opened from another machine over plain http has no clipboard; the text can be selected.
  const canCopy = 'clipboard' in navigator;
  return (
    <div className="rs-paste">
      <code data-testid="hand-over">{text}</code>
      {canCopy && (
        <button
          type="button"
          className="btn sm"
          onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      )}
    </div>
  );
}

function Reach(props: AgentLineProps & { open: readonly string[] }) {
  const { state, events, open, quietMinutes, run } = props;
  const reach = noteReach({ state, events, open, quietMinutes, ...useListening(run) });
  if (reach === null) return null;
  return (
    <div className="rs-agent" data-reach={reach} role="status" data-testid="agent-line">
      {reach === 'has-it' && (
        <p>
          <b>Your agent has it.</b> The new version takes the place of this one when it is made.
        </p>
      )}
      {reach === 'with-answer' && (
        <p>
          <b>Your note is saved.</b> The agent gets it with your answer to the question above.
        </p>
      )}
      {reach === 'with-resume' && (
        <p>
          <b>Your note is saved.</b> The agent gets it when you resume the job.
        </p>
      )}
      {reach === 'working' && (
        <p>
          <b>Your agent is still working.</b> It reads your note at its next step.
        </p>
      )}
      {reach === 'stopped' && (
        <p>
          <b>Your note is saved, but this job was stopped, and a stop is final.</b> For more work,
          ask your agent to start a new job.
        </p>
      )}
      {reach === 'nobody' && (
        <>
          <p>
            <b>No agent is listening.</b> Paste this to any agent:
          </p>
          <HandOver text={handOverText(props.project, run, state.title)} />
        </>
      )}
    </div>
  );
}

/**
 * Says whether an agent hears the notes of the user that have no answer yet, and when none does,
 * gives the line to paste to one. Nothing shows without such a note, or on a shared copy.
 */
export function AgentLine(props: AgentLineProps) {
  const open = openNoteIds(props.state);
  if (SNAPSHOT_MODE || open.length === 0) return null;
  return <Reach {...props} open={open} />;
}
