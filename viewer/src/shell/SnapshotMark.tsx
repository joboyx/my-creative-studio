import type { Connection } from '../data/live.js';

/*
 * The time a snapshot was made, as the reader's local date and time, short.
 */
function updatedText(at: string): string {
  return new Date(at).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/**
 * The mark of a read-only snapshot, under the top bar: what this page is and when its copy was
 * made. When the last check for a newer copy failed, it says so; the page keeps the copy it has.
 */
export function SnapshotMark(props: { at: string; connection: Connection }) {
  const gone = props.connection.kind === 'gone';
  return (
    <div
      className={`strip snapshot${gone ? ' gone' : ''}`}
      role="status"
      data-testid="snapshot-mark"
    >
      <strong>Read-only snapshot</strong>
      <span>
        updated <time dateTime={props.at}>{updatedText(props.at)}</time>
      </span>
      {gone && <span>· could not check for a newer copy; it tries again in 15 s</span>}
    </div>
  );
}
