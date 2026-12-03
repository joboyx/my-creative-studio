import type { RefObject } from 'react';
import { type GateView, clockText } from '../model/run-view.js';
import { GateAnswers } from './GateAnswers.js';
import { DetailLines } from './parts.js';

/**
 * The gate banner: the question of the oldest open gate and one button per answer it accepts.
 * Notes opens a text field first. A refusal from the server shows under the buttons.
 */
export function GateBanner(props: {
  gate: GateView;
  replaying: boolean;
  pending: boolean;
  message: string | null;
  onRetry: (() => void) | null;
  notesOpen: boolean;
  primaryRef: RefObject<HTMLButtonElement | null>;
  notesRef: RefObject<HTMLTextAreaElement | null>;
  onNotes: (open: boolean) => void;
  onAnswer: (answer: string, note?: string) => Promise<boolean>;
}) {
  const { gate, primaryRef, notesRef } = props;
  return (
    <section
      className="banner"
      aria-label="Gate"
      aria-busy={props.pending}
      data-testid="gate-banner"
    >
      <b>Gate</b>
      {/* On a phone only the question and the answers show: the gate in the centre has the rest. */}
      <div className="q">
        <strong>{gate.title}</strong>
        <span className="meta gmeta">
          {' '}
          · {gate.gate} · asked {clockText(gate.at)}
          {gate.more > 0 && ` · ${gate.more} more waiting`}
        </span>
        <DetailLines lines={gate.lines} />
      </div>
      <GateAnswers
        answers={gate.answers}
        replaying={props.replaying}
        pending={props.pending}
        message={props.message}
        onRetry={props.onRetry}
        notesOpen={props.notesOpen}
        onNotes={props.onNotes}
        onAnswer={props.onAnswer}
        keys={{ primaryRef, notesRef }}
      />
    </section>
  );
}
