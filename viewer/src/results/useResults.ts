import { useRef, useState } from 'react';
import type { Command } from '../shell/commands.js';
import type { Draft } from '../review/model.js';
import type { PlayerApi } from '../review/useReview.js';
import type { ResultFile, ResultVersion } from './model.js';

/**
 * What Results shows and lets the user pick.
 */
export interface ResultsControl {
  /**
   * The finished files.
   */
  files: readonly ResultFile[];
  /**
   * The opened file, or null when nothing is finished.
   */
  file: ResultFile | null;
  /**
   * The version on the player, or null when nothing is finished.
   */
  version: ResultVersion | null;
  /**
   * The newest version when it came while the note form held text, else null: the page keeps the
   * version the note is about, and offers the new one.
   */
  newer: ResultVersion | null;
  /**
   * The text of the half-written note on the open file; empty when there is none.
   */
  text: string;
  /**
   * Hears the text of the note form.
   */
  writing: (text: string) => void;
  /**
   * Where the player stands on the shown version, which is where a note goes.
   */
  place: Draft;
  /**
   * Changes the place; the same object back changes nothing.
   */
  setPlace: (next: (now: Draft) => Draft) => void;
  /**
   * Puts the player back at the time of a half-written note, when Results shows its file again.
   */
  comeBack: () => void;
  /**
   * Opens a file at its newest version and plays it.
   */
  open: (id: string) => void;
  /**
   * Opens the file that is `by` places after the open one and plays it; past the ends, nothing.
   */
  step: (by: -1 | 1) => void;
  /**
   * Goes back to the card of the open file.
   */
  showCard: () => void;
  /**
   * Shows a version of a file; with `seekS`, the player jumps to that time once it loads.
   */
  show: (id: string, version: number, seekS?: number) => void;
  /**
   * A time the player jumps to when the version has loaded, then clears.
   */
  seekS: number | null;
  /**
   * Clears `seekS` after the player used it.
   */
  seeked: () => void;
  /**
   * True after the user opened a file, until the player has started it.
   */
  starts: boolean;
  /**
   * Hears that the player started the file.
   */
  started: () => void;
  /**
   * The player registers itself while it is on the page, and clears itself with null.
   */
  register: (api: PlayerApi | null) => void;
  /**
   * Pauses the player.
   */
  pause: () => void;
  /**
   * The panel of the opened file registers itself, to be scrolled to.
   */
  registerPanel: (element: HTMLElement | null) => void;
  /**
   * The card of the open file registers itself, to be scrolled to.
   */
  registerCard: (element: HTMLElement | null) => void;
}

/*
 * The half-written note of a file: its text, the version it is about, and the version that was the
 * newest when the user came to it. It stays while the user looks at another file or page.
 */
interface Held {
  text: string;
  version: ResultVersion;
  newest: string;
}

/**
 * The state of the Results view of one run and its commands: every file by name, its versions, and
 * a note on the opened file. A command that shows something in Results opens Results first.
 */
export function useResults(props: {
  files: readonly ResultFile[];
  shown: boolean;
  /**
   * True on a phone, where the open file is below the cards.
   */
  narrow: boolean;
  /**
   * Why no note can be written here, or undefined.
   */
  noNotes: string | undefined;
  showResults: () => void;
}): { control: ResultsControl; commands: Command[] } {
  const { files, shown, narrow } = props;
  const [pick, setPick] = useState<{ id: string | null; version: number | null }>({
    id: null,
    version: null,
  });
  const [held, setHeld] = useState<Readonly<Record<string, Held>>>({});
  // Per file, for the version it was on: another version starts with no place.
  const [places, setPlaces] = useState<Readonly<Record<string, Draft & { asset: string }>>>({});
  const [seekS, setSeekS] = useState<number | null>(null);
  const [starts, setStarts] = useState(false);
  const player = useRef<PlayerApi | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  const card = useRef<HTMLElement | null>(null);
  const file = files.find((entry) => entry.id === pick.id) ?? files[0] ?? null;
  const at = file === null ? -1 : files.indexOf(file);
  const versionOf = (of: ResultFile, version: number | null) =>
    of.versions.find((entry) => entry.version === version) ?? of.newest;
  const kept = file === null ? null : (held[file.id] ?? null);
  const version =
    file === null
      ? null
      : kept === null
        ? versionOf(file, pick.version)
        : // A version that was rejected since then is no longer in the list.
          (file.versions.find((entry) => entry.asset === kept.version.asset) ?? kept.version);
  const newer =
    kept !== null && file !== null && ![kept.newest, version?.asset].includes(file.newest.asset)
      ? file.newest
      : null;

  const placed = file === null ? undefined : places[file.id];
  const place: Draft =
    placed !== undefined && placed.asset === version?.asset ? placed : { atS: undefined };

  const writing = (text: string) => {
    if (file === null || version === null) return;
    const { id, newest } = file;
    if (text.trim() === '')
      setHeld((all) => Object.fromEntries(Object.entries(all).filter(([of]) => of !== id)));
    else {
      if (kept === null) setPick({ id, version: pick.version });
      setHeld((all) => ({
        ...all,
        [id]: { ...(all[id] ?? { version, newest: newest.asset }), text },
      }));
    }
  };
  const setPlace = (next: (now: Draft) => Draft) => {
    if (file === null || version === null) return;
    const { asset } = version;
    setPlaces((all) => {
      const had = all[file.id];
      const now = had?.asset === asset ? had : { atS: undefined };
      const then = next(now);
      return then === had ? all : { ...all, [file.id]: { ...then, asset } };
    });
  };

  const show = (id: string, version: number | null, seek?: number) => {
    setStarts(false);
    setPick({ id, version });
    // A note that is being written goes to the version the user turns to.
    if (kept !== null && file !== null && id === file.id) {
      setHeld((all) => ({
        ...all,
        [id]: { ...kept, version: versionOf(file, version), newest: file.newest.asset },
      }));
    }
    setSeekS(seek ?? null);
  };
  const open = (id: string) => {
    const onPlayer = shown && id === file?.id && version === file.newest;
    show(id, null);
    // The player is there already, so it does not load again.
    if (onPlayer) player.current?.play();
    // A file with a half-written note stands still at the time of the note.
    else if (id === file?.id || held[id] === undefined) setStarts(true);
    panel.current?.scrollIntoView({ block: narrow ? 'start' : 'nearest' });
  };
  const step = (by: -1 | 1) => {
    const next = files[at + by];
    if (next !== undefined) open(next.id);
  };
  const showCard = () => {
    card.current?.scrollIntoView({ block: 'center' });
    card.current?.focus({ preventScroll: true });
  };
  const here = () => {
    if (!shown) props.showResults();
  };
  const noOther = files.length < 2 ? 'There is no other file' : undefined;
  const commands: Command[] = [
    {
      id: 'results.note',
      group: 'Results',
      title: `Ask for a change${file === null ? '' : ` to ${file.name}`}`,
      unavailable: file === null ? 'No file is finished yet' : props.noNotes,
      run: () => {
        here();
        // After Results is on the page.
        requestAnimationFrame(() => panel.current?.querySelector('textarea')?.focus());
      },
    },
    {
      id: 'results.next',
      group: 'Results',
      title: 'Play the next file',
      unavailable: noOther ?? (at === files.length - 1 ? 'This is the last file' : undefined),
      run: () => {
        here();
        step(1);
      },
    },
    {
      id: 'results.previous',
      group: 'Results',
      title: 'Play the previous file',
      unavailable: noOther ?? (at === 0 ? 'This is the first file' : undefined),
      run: () => {
        here();
        step(-1);
      },
    },
    {
      id: 'results.all',
      group: 'Results',
      title: 'Show all files, at the open one',
      unavailable: noOther,
      run: () => {
        here();
        // After Results is on the page, and the palette gave the focus back.
        requestAnimationFrame(showCard);
      },
    },
    ...files.map((entry): Command => ({
      id: `results.open.${entry.id}`,
      group: 'Results',
      title: `Play ${entry.name}`,
      run: () => {
        here();
        open(entry.id);
      },
    })),
    ...(file === null || file.versions.length < 2 ? [] : file.versions).map((entry): Command => ({
      id: `results.version.${entry.version}`,
      group: 'Results',
      title: `Show ${file!.name}, ${entry.label}`,
      unavailable: shown && entry === version ? 'This version is shown' : undefined,
      run: () => {
        here();
        show(file!.id, entry.version);
      },
    })),
  ];
  return {
    control: {
      files,
      file,
      version,
      newer,
      text: kept?.text ?? '',
      writing,
      place,
      setPlace,
      comeBack: () => {
        if (kept !== null && place.atS !== undefined) setSeekS(place.atS);
      },
      open,
      step,
      showCard,
      show,
      seekS,
      seeked: () => setSeekS(null),
      starts,
      started: () => setStarts(false),
      register: (api) => {
        player.current = api;
      },
      pause: () => player.current?.pause(),
      registerPanel: (element) => {
        panel.current = element;
      },
      registerCard: (element) => {
        card.current = element;
      },
    },
    commands,
  };
}
