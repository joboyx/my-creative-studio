import type { RefObject } from 'react';
import { SNAPSHOT_MODE } from '../data/mode.js';
import { type GateView, clockText } from '../model/run-view.js';
import { pinnedNotesText } from '../review/model.js';
import { GateAnswers } from './GateAnswers.js';
import { DetailLines } from './parts.js';

/**
 * The "your turn" dock: the question of the oldest open gate and one button per answer it
 * accepts, in the same place on every view. Notes opens a text field first. A refusal from the
 * server shows under the buttons. When a gate opens, its mark pulses once.
 */
export function GateBanner(props: {
  gate: GateView;
  replaying: boolean;
  offline: string | null;
  pending: boolean;
  message: string | null;
  onRetry: (() => void) | null;
  notesOpen: boolean;
  primaryRef: RefObject<HTMLButtonElement | null>;
  notesRef: RefObject<HTMLTextAreaElement | null>;
  onNotes: (open: boolean) => void;
  onAnswer: (answer: string, note?: string) => Promise<boolean>;
  /**
   * The review notes pinned this round and not sent yet, with the action that sends them, or
   * null when there are none (or the final gate is not the one asking).
   */
  pinned?: { count: number; onSend: () => void } | null;
}) {
  const { gate, primaryRef, notesRef } = props;
  const pinned = props.pinned ?? null;
  const blocked = props.replaying || props.pending || props.offline !== null;
  return (
    <section
      className="banner"
      aria-label="Gate"
      aria-busy={props.pending}
      data-testid="gate-banner"
    >
      {/*
       * Keyed by the gate, so a new gate pulses once. A snapshot reader cannot answer: for them
       * the run waits on its owner, not on them.
       */}
      <span className="turn" key={`${gate.gate}-${gate.at}`}>
        <i className={SNAPSHOT_MODE ? 'mark' : 'pulse'} aria-hidden="true" />
        {SNAPSHOT_MODE ? 'Waiting at a gate' : 'Your turn'}
      </span>
      {/*
       * One line: the question, then the gate and its time. The detail lines open on request over
       * the page, so the dock never grows. On a phone only the question and the answers show: the
       * gate in the centre has the rest.
       */}
      <div className="q">
        <strong title={gate.title}>{gate.title}</strong>
        <span className="meta gmeta">
          <span className="mono">{gate.gate}</span> gate · asked{' '}
          <span className="num">{clockText(gate.at)}</span>
          {gate.more > 0 && ` · ${gate.more} more waiting`}
        </span>
        {gate.lines.length > 0 && (
          <details className="gmore">
            <summary>
              {gate.lines.length} {gate.lines.length === 1 ? 'detail' : 'details'}
            </summary>
            <DetailLines lines={gate.lines} />
          </details>
        )}
      </div>
      <div className="acts">
        {pinned !== null && (
          <button
            type="button"
            className="btn pinned"
            disabled={blocked}
            aria-keyshortcuts="S"
            data-testid="dock-send-notes"
            onClick={pinned.onSend}
          >
            Send {pinnedNotesText(pinned.count)}{' '}
            <span className="kbd" aria-hidden="true">
              S
            </span>
          </button>
        )}
        <GateAnswers
          answers={gate.answers}
          advice={gate.advice}
          replaying={props.replaying}
          offline={props.offline}
          pending={props.pending}
          message={props.message}
          onRetry={props.onRetry}
          notesOpen={props.notesOpen}
          onNotes={props.onNotes}
          onAnswer={props.onAnswer}
          keys={{ primaryRef, notesRef }}
        />
      </div>
    </section>
  );
}
