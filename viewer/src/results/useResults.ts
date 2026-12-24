import { useRef, useState } from 'react';
import type { Command } from '../shell/commands.js';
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
   * Opens a file at its newest version and plays it.
   */
  open: (id: string) => void;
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
}

/**
 * The state of the Results view of one run and its commands: every file by name, its versions, and
 * a note on the opened file. A command that shows something in Results opens Results first.
 */
export function useResults(props: {
  files: readonly ResultFile[];
  shown: boolean;
  /**
   * Why no note can be written here, or undefined.
   */
  noNotes: string | undefined;
  showResults: () => void;
}): { control: ResultsControl; commands: Command[] } {
  const { files, shown } = props;
  const [pick, setPick] = useState<{ id: string | null; version: number | null }>({
    id: null,
    version: null,
  });
  const [seekS, setSeekS] = useState<number | null>(null);
  const [starts, setStarts] = useState(false);
  const player = useRef<PlayerApi | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  const file = files.find((entry) => entry.id === pick.id) ?? files[0] ?? null;
  const version =
    file === null
      ? null
      : (file.versions.find((entry) => entry.version === pick.version) ?? file.newest);

  const show = (id: string, version: number | null, seek?: number) => {
    setStarts(false);
    setPick({ id, version });
    setSeekS(seek ?? null);
  };
  const open = (id: string) => {
    const onPlayer = shown && id === file?.id && version === file.newest;
    show(id, null);
    // The player is there already, so it does not load again.
    if (onPlayer) player.current?.play();
    else setStarts(true);
    panel.current?.scrollIntoView({ block: 'nearest' });
  };
  const here = () => {
    if (!shown) props.showResults();
  };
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
      open,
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
    },
    commands,
  };
}
