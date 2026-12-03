import { type RefObject, useEffect, useRef, useState } from 'react';
import { SNAPSHOT_MODE } from '../data/mode.js';
import type { GateAnswer } from '../model/run-view.js';
import { TOUCH_ONLY, useMedia } from './hooks.js';

/**
 * The answers of one open gate: one button per answer it accepts, Notes opens a text field
 * first, and a refusal or failure shows under the buttons. The gate bar and the gate in the
 * centre both use it, so both send the same answers through the same page action (`by: user`).
 */
export function GateAnswers(props: {
  answers: readonly GateAnswer[];
  /**
   * Why the suggested answer is not the gate's first option (`gateAdvice`), or null.
   */
  advice?: string | null;
  replaying: boolean;
  /**
   * Why an answer cannot reach the studio now (the server stopped answering), or null.
   */
  offline?: string | null;
  pending: boolean;
  message: string | null;
  onRetry: (() => void) | null;
  notesOpen: boolean;
  onNotes: (open: boolean) => void;
  onAnswer: (answer: string, note?: string) => Promise<boolean>;
  /**
   * The A and N keys act on the gate bar only: there the primary button and the notes field get
   * these refs, and the buttons show their key caps.
   */
  keys?: {
    primaryRef: RefObject<HTMLButtonElement | null>;
    notesRef: RefObject<HTMLTextAreaElement | null>;
  };
}) {
  const { answers, replaying, pending, message, onRetry, notesOpen, onNotes, onAnswer, keys } =
    props;
  const [note, setNote] = useState('');
  const ownNotes = useRef<HTMLTextAreaElement>(null);
  const touchOnly = useMedia(TOUCH_ONLY);
  const notesRef = keys?.notesRef ?? ownNotes;
  const offline = props.offline ?? null;
  const off = replaying || pending || offline !== null;

  useEffect(() => {
    if (notesOpen) notesRef.current?.focus();
  }, [notesOpen, notesRef]);

  if (SNAPSHOT_MODE) {
    return (
      <span className="ro meta" data-testid="read-only-answers">
        Read-only snapshot: the gate is answered on the studio page.
      </span>
    );
  }

  const sendNote = async () => {
    if (note.trim() === '') return;
    if (await onAnswer('notes', note.trim())) {
      setNote('');
      onNotes(false);
    }
  };

  return (
    <>
      {answers.map((answer) =>
        answer.needsNote ? (
          <button
            key={answer.answer}
            type="button"
            className="btn"
            disabled={off}
            aria-keyshortcuts={keys === undefined ? undefined : 'N'}
            aria-expanded={notesOpen}
            onClick={() => onNotes(!notesOpen)}
          >
            {answer.label}
            {keys !== undefined && (
              <>
                {' '}
                <span className="kbd">N</span>
              </>
            )}
          </button>
        ) : (
          <button
            key={answer.answer}
            ref={answer.primary ? keys?.primaryRef : undefined}
            type="button"
            className={answer.primary ? 'btn primary' : 'btn'}
            // The answer word the agent reads, where the label says it in other words.
            title={
              answer.label.toLowerCase() === answer.answer ? undefined : `Answers ${answer.answer}`
            }
            disabled={off}
            aria-keyshortcuts={answer.primary && keys !== undefined ? 'A' : undefined}
            onClick={() => void onAnswer(answer.answer)}
          >
            {answer.label}
            {answer.primary && keys !== undefined && <span className="kbd">A</span>}
          </button>
        ),
      )}
      {notesOpen && !replaying && offline === null && (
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
            placeholder={
              touchOnly ? 'What should change?' : 'What should change? Ctrl+Enter sends.'
            }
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
      {props.advice != null && (
        <span className="said meta" data-testid="gate-advice">
          {props.advice}
        </span>
      )}
      {replaying && <span className="said meta">Answers are off while you replay the run.</span>}
      {offline !== null && !replaying && <span className="said meta">{offline}</span>}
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
    </>
  );
}
