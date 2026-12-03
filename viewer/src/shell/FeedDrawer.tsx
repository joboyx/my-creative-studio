import { type ReactNode, useEffect, useRef } from 'react';
import type { FeedItem, StudioEvent } from '../../../src/core/pure.js';
import { authorName, authorTone, clockText } from '../model/run-view.js';

/*
 * One dot per event under the scrubber reads well up to this many events; past it the dots
 * would merge, so the strip is left out.
 */
const MAX_DOTS = 80;

/**
 * The feed drawer: the scrubber that replays the run at a past event, the newest line, the run
 * controls, and the feed list (lines after the scrubber position are dimmed).
 */
export function FeedDrawer(props: {
  feed: readonly FeedItem[];
  shownLines: number;
  events: readonly StudioEvent[];
  position: number | null;
  open: boolean;
  when: string;
  controls: ReactNode;
  onToggle: () => void;
  onScrub: (position: number | null) => void;
  onLine: (line: number) => void;
}) {
  const { feed, shownLines, events, position, open } = props;
  const total = events.length;
  const at = position ?? total;
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the newest shown line in view.
  useEffect(() => {
    if (!open) return;
    const current = listRef.current?.querySelector<HTMLElement>('.fr.cur');
    current?.scrollIntoView({ block: 'nearest' });
  }, [open, shownLines]);

  return (
    <section className="drawer" aria-label="Feed" data-testid="feed">
      <div className="dhead">
        <button
          type="button"
          className="dtoggle"
          aria-expanded={open}
          aria-keyshortcuts="F"
          onClick={props.onToggle}
        >
          <span className="lbl">Feed</span>
          <span className="kbd">F</span>
        </button>
        {total > 0 && (
          <div className="scrub">
            <input
              type="range"
              min={1}
              max={total}
              value={at}
              aria-label="Replay the run at a past event"
              aria-valuetext={`event ${at} of ${total}`}
              aria-keyshortcuts="J K"
              onChange={(event) => {
                const next = Number(event.target.value);
                props.onScrub(next >= total ? null : next);
              }}
            />
            {total <= MAX_DOTS && (
              <div className="who" aria-hidden="true">
                {events.map((event, index) => (
                  <i
                    key={event.id}
                    data-tone={authorTone(event.by)}
                    className={index >= at ? 'future' : undefined}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        {/* Keyed by its text, so a new latest line fades in. */}
        <span className="when num" key={props.when}>
          {props.when}
        </span>
        {props.controls}
      </div>
      {open && (
        <div className="dlist" ref={listRef}>
          {feed.length === 0 && <div className="empty">The run has no feed lines yet.</div>}
          {feed.map((item, line) => (
            <button
              type="button"
              key={line}
              data-tone={authorTone(item.by)}
              className={`fr${line >= shownLines ? ' future' : ''}${line === shownLines - 1 ? ' cur' : ''}`}
              title="Replay the run at this line"
              onClick={() => props.onLine(line)}
            >
              <span className="t num">{clockText(item.at)}</span>
              <span className="w">{authorName(item.by)}</span>
              <span>
                {item.named ?? item.text}
                {item.why !== undefined && <span className="why">{item.why}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
