import { useState } from 'react';
import { type CheckDiff, checkDiff, deliveryBlockers } from '../../../src/core/pure.js';
import { blockerText } from '../centre/decisions.js';
import { durationOf } from '../centre/model.js';
import { SNAPSHOT_MODE } from '../data/mode.js';
import { stageOfGate } from '../model/run-view.js';
import type { CentreProps } from '../shell/centre-slot.js';
import { CheckSummary, EmptyIcon } from '../shell/parts.js';
import { Composer, NoteList, VersionButtons } from './Notes.js';
import { Player } from './Player.js';
import { usePinWords, useSendNote } from './useNotes.js';
import {
  CHANGE_TEXT,
  type Draft,
  deliverableNotes,
  firstVersionText,
  pinnedNotesText,
  reviewDeliverables,
  reviewFocus,
  roundNoteCount,
} from './model.js';
import { motionMeta, shownMedia } from './motion.js';
import type { CompareMode, ReviewControl } from './useReview.js';
import './review.css';

const COMPARE_LABEL: Record<CompareMode, string> = {
  single: 'One',
  wipe: 'Wipe',
  side: 'Side by side',
};

/*
 * Scrolls a row of buttons sideways to the pressed one, and nothing else on the page.
 */
function showInRow(button: HTMLElement | null): void {
  const row = button?.parentElement;
  if (!button || !row) return;
  const box = row.getBoundingClientRect();
  const own = button.getBoundingClientRect();
  if (own.left < box.left) row.scrollLeft -= box.left - own.left;
  if (own.right > box.right) row.scrollLeft += own.right - box.right;
}

/**
 * A short line of the check diff: how many checks changed in each way.
 */
function diffSummary(diff: CheckDiff): string {
  const counts = new Map<string, number>();
  for (const row of diff.rows) {
    const text = CHANGE_TEXT[row.change].text;
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return [...counts].map(([text, count]) => `${count} ${text}`).join(' · ');
}

/*
 * The round bar while the final gate waits: the round, how many notes this round has, and Send
 * notes, the `notes` answer. The gate bar above holds the gate's other answers.
 */
function RoundBar(props: {
  centre: CentreProps;
  pinned: number;
  saving: boolean;
  onSend: () => void;
}) {
  const { centre, pinned } = props;
  const open = centre.state.openGates.find((gate) => gate.gate === 'final');
  if (open === undefined) return null;
  const off = centre.replaying || centre.answering.pending || (centre.offline ?? null) !== null;
  return (
    <div className="rv-round" data-testid="review-round">
      <span>
        <b>Round {centre.state.reviewRound}</b>{' '}
        <span className="meta">
          · {pinned} {pinned === 1 ? 'note' : 'notes'} pinned ·{' '}
          {pinned === 0
            ? 'pin a note on the video, or answer in the gate bar'
            : 'send them to the agent for the next version'}
        </span>
      </span>
      {SNAPSHOT_MODE ? (
        // A snapshot cannot answer the gate: notes are sent from the studio page.
        <span className="meta" data-testid="review-read-only">
          Read-only snapshot: notes are sent on the studio page.
        </span>
      ) : (
        <span className="rv-acts">
          <button
            type="button"
            className="btn primary"
            disabled={off || props.saving || pinned === 0}
            aria-keyshortcuts="S"
            onClick={props.onSend}
          >
            Send {pinned} {pinned === 1 ? 'note' : 'notes'}{' '}
            <span className="kbd" aria-hidden="true">
              S
            </span>
          </button>
        </span>
      )}
      {centre.answering.message !== null && (
        <span className="said" role="alert">
          {centre.answering.message}
        </span>
      )}
    </div>
  );
}

/**
 * The review room: W5 media mode in the rounds shape. The shown version plays with its note pins
 * on the timeline and in the frame; a click or tap pins a note at that time, a drag pins it to a
 * region; the agent's answers sit under each note; V switches versions; on a wide screen the
 * version before shows as a wipe or side by side. The details pane holds the check diff and the
 * promise against what was delivered.
 */
export function ReviewRoom({ centre, review }: { centre: CentreProps; review: ReviewControl }) {
  const { state, assets, replaying } = centre;
  // Send notes waits until the event of a new note reaches the page and counts it.
  const { action: noteAction, send } = useSendNote(state.run ?? '', review.pinned);
  const words = usePinWords();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const deliverables = reviewDeliverables(state);
  const focus = reviewFocus(deliverables, review.pick);

  if (focus === null) {
    return (
      <div className="empty" data-testid="review-empty">
        <EmptyIcon kind="review" />
        <b>No version to review yet</b>
        <span>
          The review room opens when the agent records a version (captions.burn or mycs version
          add). Then you pin notes on it here.
        </span>
      </div>
    );
  }
  const { deliverable, version, before } = focus;
  const find = (asset: string) => assets.find((record) => record.id === asset);
  const record = find(version.asset);
  const shown = shownMedia(record, version.version, deliverable.versions, assets);
  const live = motionMeta(record) !== null && shown.record === record;
  const notes = deliverableNotes(state, deliverable.name);
  const diff = checkDiff(state, deliverable.name, version.version);
  const checks = Object.values(state.checks).filter((check) => check.asset === version.asset);
  const blockers = deliveryBlockers(state).filter((check) => check.asset === version.asset);
  const pinned = roundNoteCount(state);
  const otherGate = state.openGates.find(
    (gate) => gate.gate !== 'final' && stageOfGate(gate) === 'W5',
  );
  const run = state.run ?? '';

  const sendNote = async (text: string) => {
    const done = await send(version.asset, text, draft ?? { atS: undefined });
    if (done) setDraft(null);
    return done;
  };

  return (
    <div className="review" data-testid="review-room">
      {otherGate !== undefined && (
        <p className="meta">The {otherGate.gate} gate waits: answer it in the gate bar above.</p>
      )}
      <div className="rv-bar">
        {deliverables.length > 1 && (
          <div className="seg rv-files" role="group" aria-label="Deliverable">
            {deliverables.map((entry) => (
              <button
                key={entry.name}
                type="button"
                className={entry.name === deliverable.name ? 'on' : ''}
                aria-pressed={entry.name === deliverable.name}
                ref={entry.name === deliverable.name ? showInRow : undefined}
                onClick={() => {
                  setDraft(null);
                  review.show(entry.name, entry.versions.at(-1)!.version);
                }}
              >
                {entry.name}
              </button>
            ))}
          </div>
        )}
        <VersionButtons
          versions={deliverable.versions.map(({ version: n }) => ({ version: n, label: `v${n}` }))}
          shown={version.version}
          shortcut="V"
          onShow={(n) => {
            setDraft(null);
            review.show(deliverable.name, n);
          }}
        />
        {before !== null && (
          <div className="seg" role="group" aria-label="Compare">
            {review.compareModes.map((mode) => (
              <button
                key={mode}
                type="button"
                className={review.compare === mode ? 'on' : ''}
                aria-pressed={review.compare === mode}
                onClick={() => review.setCompare(mode)}
              >
                {COMPARE_LABEL[mode]}
              </button>
            ))}
          </div>
        )}
        <span className="grow" />
        <span className="meta num">
          {deliverable.name} v{version.version}
          {live ? ' · live preview, not rendered' : ''} · {deliverable.versions.length}{' '}
          {deliverable.versions.length === 1 ? 'version' : 'versions'}
        </span>
      </div>
      <div className="rv-cols">
        <div className="rv-main">
          <Player
            key={`${deliverable.name}-${version.version}`}
            run={run}
            record={shown.record}
            standIn={shown}
            before={
              before === null
                ? null
                : {
                    record: shownMedia(
                      find(before.asset),
                      before.version,
                      deliverable.versions,
                      assets,
                    ).record,
                    version: before.version,
                  }
            }
            version={version.version}
            measuredS={durationOf(state, version.asset)}
            compare={review.compare}
            notes={notes}
            active={active}
            draft={draft}
            off={replaying || SNAPSHOT_MODE}
            review={review}
            onPin={(next) => {
              noteAction.clear();
              setDraft(next);
            }}
            onActive={setActive}
          />
          {draft !== null && !replaying && !SNAPSHOT_MODE && (
            <Composer
              draft={draft}
              words={words}
              pending={noteAction.pending}
              message={noteAction.message}
              range={{
                playhead: review.playhead,
                onRange: (endS) =>
                  setDraft({ ...draft, ...(endS === undefined ? { endS: undefined } : { endS }) }),
              }}
              onSend={sendNote}
              onCancel={() => setDraft(null)}
            />
          )}
          <div className="rv-checks" data-testid="review-checks">
            {diff === null ? (
              <span className="meta">{firstVersionText(deliverable.name, version.version)}</span>
            ) : (
              <span className="meta">
                Checks v{diff.from.version} → v{diff.to.version}: {diffSummary(diff)} (details pane)
              </span>
            )}
            <CheckSummary checks={checks} />
            {blockers.length > 0 && (
              <ul className="vblocks" data-tone="risk" aria-label="What blocks it">
                {blockers.map((check) => (
                  <li key={check.id}>{blockerText(check)}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {/* The round and its Send sit on top of the notes, where the user pins them. */}
        <div className="rv-side">
          <RoundBar
            centre={centre}
            pinned={pinned}
            saving={review.saving}
            onSend={() => void centre.answer('final', 'notes', pinnedNotesText(pinned))}
          />
          <NoteList
            name={deliverable.name}
            notes={notes}
            round={state.reviewRound}
            active={active}
            onOpen={(entry) => {
              setActive(entry.note.note);
              review.show(deliverable.name, entry.version, entry.note.atS);
            }}
          />
        </div>
      </div>
    </div>
  );
}
