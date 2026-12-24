import { type ReactNode, useEffect, useRef, useState } from 'react';
import { authorName } from '../model/run-view.js';
import { type Draft, type ReviewNote, noteTime, pinTime } from './model.js';
import type { ComposerWords } from './useNotes.js';
import './review.css';

/*
 * The notes of the review room and of Results: the form that writes one, and the list
 * with the answers.
 */

const STATUS_TEXT = { open: 'waits for an answer', answered: 'answered', addressed: '' } as const;
const STATUS_TONE = { open: 'decide', answered: 'info', addressed: 'ok' } as const;

/**
 * The note form: where the note is pinned, a time range up to the playhead, and the text. It posts
 * the note as the user. In the review room it opens under the player and takes the focus; in
 * Results it is always there, with no Cancel and no range.
 */
export function Composer(props: {
  draft: Draft;
  words: ComposerWords;
  pending: boolean;
  message: string | null;
  onSend: (text: string) => Promise<boolean>;
  range?: { playhead: () => number | undefined; onRange: (endS: number | undefined) => void };
  onCancel?: () => void;
  /**
   * Hears that the user starts to write.
   */
  onFocus?: () => void;
  /**
   * Hears whether the form holds text, also that it is gone with its text.
   */
  onText?: (has: boolean) => void;
  children?: ReactNode;
}) {
  const { draft, words, range } = props;
  const [text, setValue] = useState('');
  const setText = (value: string) => {
    setValue(value);
    props.onText?.(value.trim() !== '');
  };
  const field = useRef<HTMLTextAreaElement>(null);
  const opens = props.onCancel !== undefined;
  const hear = useRef(props.onText);
  useEffect(() => {
    hear.current = props.onText;
  });
  useEffect(() => () => hear.current?.(false), []);
  useEffect(() => {
    if (opens) field.current?.focus();
  }, [opens]);
  const where = [
    draft.atS === undefined
      ? null
      : draft.endS === undefined
        ? pinTime(draft.atS)
        : `${pinTime(draft.atS)}–${pinTime(draft.endS)}`,
    draft.region === undefined ? null : 'region',
  ]
    .filter(Boolean)
    .join(' · ');
  const send = async () => {
    if (text.trim() === '') return;
    if (await props.onSend(text.trim())) setText('');
  };
  return (
    <form
      className="rv-compose"
      data-testid="note-form"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <div className="rv-where">
        <b>{words.title}</b>
        <span className="meta num" data-testid="note-where">
          {where === '' ? 'on the whole version' : `at ${where}`}
        </span>
        {range !== undefined && draft.atS !== undefined && (
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              const end = range.playhead();
              range.onRange(
                draft.endS === undefined && end !== undefined && end > draft.atS! ? end : undefined,
              );
            }}
          >
            {draft.endS === undefined ? 'End the range at the playhead' : 'Pin to one time'}
          </button>
        )}
      </div>
      <textarea
        ref={field}
        aria-label={words.label}
        placeholder={words.placeholder}
        value={text}
        onFocus={props.onFocus}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && props.onCancel !== undefined) {
            event.preventDefault();
            props.onCancel();
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <div className="rv-acts">
        <button
          type="submit"
          className="btn primary"
          disabled={props.pending || text.trim() === ''}
        >
          {words.send}
        </button>
        {props.onCancel !== undefined && (
          <button type="button" className="btn" onClick={props.onCancel}>
            Cancel
          </button>
        )}
        {props.children}
        {props.message !== null && (
          <span className="said" role="alert">
            {props.message}
          </span>
        )}
      </div>
    </form>
  );
}

/**
 * The notes on one file with the agent's answers; a click on a note shows its version at its time.
 */
export function NoteList(props: {
  name: string;
  notes: readonly ReviewNote[];
  /**
   * The review round, or undefined where the reader does not follow rounds.
   */
  round?: number;
  active: string | null;
  onOpen: (note: ReviewNote) => void;
}) {
  return (
    <section className="rv-notes" aria-label="Notes" data-testid="review-notes">
      <div className="rv-nhead">
        <b>Notes</b>
        <span className="meta">
          {props.name}
          {props.round !== undefined && ` · round ${props.round}`}
        </span>
      </div>
      {props.notes.length === 0 ? (
        <p className="meta">
          No notes on {props.name} yet. Your notes and the agent&apos;s answers show here.
        </p>
      ) : (
        props.notes.map((entry) => {
          const { note } = entry;
          return (
            <article
              key={note.note}
              className={`rv-note${props.active === note.note ? ' on' : ''}`}
              data-testid={`note-${note.note}`}
              data-status={entry.status}
            >
              <div className="rv-nh">
                <button
                  type="button"
                  className="rv-goto"
                  aria-label={`Show note ${entry.n} on ${entry.label} at ${noteTime(note)}`}
                  onClick={() => props.onOpen(entry)}
                >
                  <span className="rv-num">{entry.n}</span>
                  <span className="num">
                    {entry.label} · {noteTime(note)}
                    {note.region === undefined ? '' : ' · region'}
                  </span>
                </button>
                <span className="chip" data-tone={STATUS_TONE[entry.status]}>
                  {entry.status === 'addressed'
                    ? `addressed in v${note.addressedIn}`
                    : STATUS_TEXT[entry.status]}
                </span>
              </div>
              <p className="rv-text">{note.text}</p>
              {note.answers.map((answer, index) => (
                <p className="rv-ans" key={index} data-testid="note-answer">
                  <span className="meta">{authorName(answer.by)}:</span> {answer.text}
                </p>
              ))}
            </article>
          );
        })
      )}
    </section>
  );
}

/**
 * The version buttons of one file, oldest first.
 */
export function VersionButtons(props: {
  versions: readonly { version: number; label: string }[];
  shown: number;
  /**
   * The key that switches versions, where it works.
   */
  shortcut?: string;
  onShow: (version: number) => void;
}) {
  return (
    <div className="seg" role="group" aria-label="Version">
      {props.versions.map(({ version, label }) => (
        <button
          key={version}
          type="button"
          className={version === props.shown ? 'on' : ''}
          aria-pressed={version === props.shown}
          aria-keyshortcuts={props.shortcut}
          onClick={() => props.onShow(version)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
