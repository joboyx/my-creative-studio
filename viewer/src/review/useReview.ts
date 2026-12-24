import { useRef, useState } from 'react';
import type { RunState } from '../../../src/core/pure.js';
import { SNAPSHOT_MODE } from '../data/mode.js';
import type { Command } from '../shell/commands.js';
import { pinnedNotesText, reviewDeliverables, reviewFocus, roundNoteCount } from './model.js';

/**
 * How the review room shows the version: alone, as a wipe over the version before, or side by
 * side with it. A phone shows one version only and toggles between them.
 */
export type CompareMode = 'single' | 'wipe' | 'side';

/**
 * What the player of the review room offers to the page commands.
 */
export interface PlayerApi {
  /**
   * Pauses the video and opens the note form at the playhead.
   */
  pinAtPlayhead: () => void;
  /**
   * Starts the media, if it has a playhead.
   */
  play: () => void;
  /**
   * Pauses the media.
   */
  pause: () => void;
  /**
   * The playhead in seconds, or undefined when the shown version has none (a picture).
   */
  playhead: () => number | undefined;
}

/**
 * The state of the review room that the page commands and the room share.
 */
export interface ReviewControl {
  /**
   * The deliverable and version the user picked, or null for the newest.
   */
  pick: { deliverable: string | null; version: number | null };
  /**
   * Shows a version of a deliverable; with `seekS`, the player jumps to that time once it loads.
   */
  show: (deliverable: string, version: number, seekS?: number) => void;
  /**
   * A time the player jumps to when the picked version has loaded, then clears.
   */
  seekS: number | null;
  /**
   * Clears `seekS` after the player used it.
   */
  seeked: () => void;
  /**
   * The compare mode (never `side` on a narrow screen).
   */
  compare: CompareMode;
  /**
   * Sets the compare mode.
   */
  setCompare: (mode: CompareMode) => void;
  /**
   * The compare modes this screen offers: all three on a wide screen; one version or a wipe on
   * a narrow screen, where two versions side by side are too small to judge.
   */
  compareModes: readonly CompareMode[];
  /**
   * True on a narrow screen.
   */
  narrow: boolean;
  /**
   * The player registers itself while it is on the page, and clears itself with null.
   */
  register: (api: PlayerApi | null) => void;
  /**
   * The playhead of the shown video in seconds, or undefined when no video is shown.
   */
  playhead: () => number | undefined;
  /**
   * Marks a note the server just wrote; until its event reaches the page, `saving` is true.
   */
  pinned: (note: string) => void;
  /**
   * True while the last pinned note has not reached the page yet: the round's note count would
   * miss it, so Send notes waits.
   */
  saving: boolean;
}

const COMPARE_TITLE: Record<CompareMode, string> = {
  single: 'Compare: show one version',
  wipe: 'Compare: wipe over the version before',
  side: 'Compare: side by side with the version before',
};

/**
 * The review room's state and its page commands: switch versions (V), pin a note at the playhead
 * (P), the compare modes, open the room, and send the pinned notes as the final gate's `notes`
 * answer. `shown` is true while the room is on the page.
 */
export function useReview(args: {
  state: RunState;
  narrow: boolean;
  shown: boolean;
  replaying: boolean;
  /**
   * Why no gate answer can be sent now (the studio server stopped answering, or an answer is on
   * its way), or undefined.
   */
  answerBlocked?: string;
  openRoom: () => void;
  sendNotes: () => void;
}): { control: ReviewControl; commands: Command[] } {
  const { state, narrow, shown, replaying } = args;
  const [pick, setPick] = useState<ReviewControl['pick']>({ deliverable: null, version: null });
  const [seekS, setSeekS] = useState<number | null>(null);
  const [compareMode, setCompare] = useState<CompareMode>('single');
  const player = useRef<PlayerApi | null>(null);
  const [lastPin, setLastPin] = useState<string | null>(null);
  const saving = lastPin !== null && state.notes[lastPin] === undefined;
  // Side by side on a wide screen becomes a wipe on a narrow one, so the compare stays on.
  const compare = narrow && compareMode === 'side' ? 'wipe' : compareMode;
  const compareModes: readonly CompareMode[] = narrow
    ? ['single', 'wipe']
    : ['single', 'wipe', 'side'];

  const deliverables = reviewDeliverables(state);
  const focus = reviewFocus(deliverables, pick);
  const show = (deliverable: string, version: number, seek?: number) => {
    setPick({ deliverable, version });
    setSeekS(seek ?? null);
  };
  const notShown = shown ? undefined : 'Open the review room first (W5, media mode)';
  const noVersion = focus === null ? 'No version to review yet' : undefined;
  const other =
    focus === null
      ? null
      : (focus.before ??
        (focus.version !== focus.deliverable.versions.at(-1)
          ? focus.deliverable.versions.at(-1)!
          : null));
  const finalOpen = state.openGates.some((gate) => gate.gate === 'final');
  const pinned = roundNoteCount(state);
  // A snapshot shows the notes and their answers; notes are pinned and sent on the studio page.
  const readOnly = SNAPSHOT_MODE ? 'This is a read-only snapshot' : undefined;

  const commands: Command[] = [
    {
      id: 'review.open',
      group: 'Review',
      title: 'Go to the review room',
      unavailable: shown ? 'The review room is open' : undefined,
      run: args.openRoom,
    },
    {
      id: 'review.version.toggle',
      group: 'Review',
      title: 'Switch to the other version',
      key: 'v',
      unavailable: notShown ?? noVersion ?? (other === null ? 'Only one version' : undefined),
      run: () => {
        if (focus !== null && other !== null) show(focus.deliverable.name, other.version);
      },
    },
    {
      id: 'review.pin',
      group: 'Review',
      title: 'Pin a note at the playhead',
      key: 'p',
      unavailable:
        readOnly ??
        notShown ??
        noVersion ??
        (replaying ? 'Notes are off while you replay the run' : undefined),
      run: () => player.current?.pinAtPlayhead(),
    },
    {
      id: 'review.send',
      group: 'Review',
      title: `Send ${pinnedNotesText(pinned)} to the agent`,
      key: 's',
      unavailable:
        readOnly ??
        (!finalOpen
          ? 'The final gate is not open'
          : replaying
            ? 'Answers are off while you replay the run'
            : (args.answerBlocked ??
              (saving
                ? 'Your last note is still saving'
                : pinned === 0
                  ? 'Pin a note first'
                  : undefined))),
      run: args.sendNotes,
    },
    ...(['single', 'wipe', 'side'] as const).map((mode): Command => ({
      id: `review.compare.${mode}`,
      group: 'Review',
      title: COMPARE_TITLE[mode],
      unavailable:
        notShown ??
        noVersion ??
        (compare === mode
          ? 'This view is on'
          : !compareModes.includes(mode)
            ? 'Needs a wider screen; use the wipe'
            : mode !== 'single' && focus?.before === null
              ? 'Only one version'
              : undefined),
      run: () => setCompare(mode),
    })),
    ...deliverables.flatMap(({ name, versions }) =>
      versions.map((entry): Command => ({
        id: `review.show.${name}.${entry.version}`,
        group: 'Review',
        title: `Show ${name} v${entry.version}`,
        unavailable:
          notShown ??
          (focus?.deliverable.name === name && focus.version.version === entry.version
            ? 'This version is shown'
            : undefined),
        run: () => show(name, entry.version),
      })),
    ),
  ];

  return {
    control: {
      pick,
      show,
      seekS,
      seeked: () => setSeekS(null),
      compare,
      setCompare,
      compareModes,
      narrow,
      register: (api) => {
        player.current = api;
      },
      playhead: () => player.current?.playhead(),
      pinned: setLastPin,
      saving,
    },
    commands,
  };
}
