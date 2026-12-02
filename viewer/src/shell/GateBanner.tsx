import { type RefObject, useState } from 'react';
import { type GateView, clockText } from '../model/run-view.js';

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
  const { gate, replaying, pending, message, onRetry, notesOpen, primaryRef, notesRef } = props;
  const { onNotes, onAnswer } = props;
  const [note, setNote] = useState('');
  const off = replaying || pending;

  const sendNote = async () => {
    if (note.trim() === '') return;
    if (await onAnswer('notes', note.trim())) {
      setNote('');
      onNotes(false);
    }
  };

  return (
    <section className="banner" aria-label="Gate" data-testid="gate-banner">
      <b>Gate</b>
      <span className="q">
        <strong>{gate.title}</strong>
        {gate.detail !== null && <> {gate.detail}</>}
        <span className="meta">
          {' '}
          · {gate.gate} · asked {clockText(gate.at)}
          {gate.more > 0 && ` · ${gate.more} more waiting`}
        </span>
      </span>
      {gate.answers.map((answer) =>
        answer.needsNote ? (
          <button
            key={answer.answer}
            type="button"
            className="btn"
            disabled={off}
            aria-keyshortcuts="N"
            aria-expanded={notesOpen}
            onClick={() => onNotes(!notesOpen)}
          >
            {answer.label} <span className="kbd">N</span>
          </button>
        ) : (
          <button
            key={answer.answer}
            ref={answer.primary ? primaryRef : undefined}
            type="button"
            className={answer.primary ? 'btn primary' : 'btn'}
            disabled={off}
            aria-keyshortcuts={answer.primary ? 'A' : undefined}
            onClick={() => void onAnswer(answer.answer)}
          >
            {answer.label}
            {answer.primary && <span className="kbd">A</span>}
          </button>
        ),
      )}
      {notesOpen && !replaying && (
        <form
          className="notes"
          onSubmit={(event) => {
            event.preventDefault();
            void sendNote();
          }}
        >
          <textarea
            ref={notesRef}
            aria-label="Notes for the agent"
            placeholder="What should change? Ctrl+Enter sends."
            value={note}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                onNotes(false);
              } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void sendNote();
              }
            }}
          />
          <button type="submit" className="btn primary" disabled={pending || note.trim() === ''}>
            Send notes
          </button>
        </form>
      )}
      {replaying && <span className="said meta">Answers are off while you replay the run.</span>}
      {message !== null && (
        <span className="said" role="alert">
          {message}{' '}
          {onRetry !== null && (
            <button type="button" className="btn sm" onClick={onRetry}>
              Try again
            </button>
          )}
        </span>
      )}
    </section>
  );
}
