import { LIBRARY_STATES, type LibraryAsset, type LibraryRun } from '../../../src/core/pure.js';
import type { Command } from '../shell/commands.js';
import type { RunViewName } from '../shell/Workbench.js';
import { THEME_CHOICES, THEME_LABEL, setThemeChoice } from '../theme/theme.js';

/**
 * The time choices of the date filter, as the first day a run may have started.
 */
export const SINCE: Record<string, { label: string; days: number | null }> = {
  any: { label: 'Any time', days: null },
  week: { label: 'Last 7 days', days: 7 },
  month: { label: 'Last 30 days', days: 30 },
  year: { label: 'Last 365 days', days: 365 },
};

/**
 * What the library commands read and change: the runs on screen, the filters and their setters,
 * the open file list, the reuse in flight, and the page moves.
 */
export interface LibraryCommandArgs {
  /**
   * The runs that pass the search and the filters.
   */
  shown: readonly LibraryRun[];
  /**
   * The key of the project this server serves, or null before the library loads.
   */
  served: string | null;
  /**
   * The workflows of every known run, for the workflow filter.
   */
  workflows: readonly string[];
  /**
   * The search text and the value of each filter (`''` for none; `any` for the date filter).
   */
  filters: { text: string; workflow: string; state: string; since: string; aiMade: string };
  /**
   * The setters of the search text and of each filter.
   */
  set: {
    setText: (value: string) => void;
    setWorkflow: (value: string) => void;
    setState: (value: string) => void;
    setSince: (value: string) => void;
    setAiMade: (value: string) => void;
  };
  /**
   * The key of the run whose file list is open, or null.
   */
  openFiles: string | null;
  /**
   * Opens the file list of a run, or closes it with null.
   */
  setOpenFiles: (key: string | null) => void;
  /**
   * The asset whose reuse is in flight, or null.
   */
  pending: string | null;
  /**
   * Reuses a file of a run in this project's current run.
   */
  reuse: (entry: LibraryRun, asset: LibraryAsset) => void;
  /**
   * The theme choice that is on.
   */
  theme: string;
  /**
   * Puts the focus in the search field.
   */
  focusSearch: () => void;
  /**
   * Opens or closes the palette.
   */
  togglePalette: () => void;
  /**
   * Opens a run of this project on the run page: at its current stage, or at a named view.
   */
  onOpen: (run: string, view?: RunViewName) => void;
  /**
   * Goes back to the run page.
   */
  onBack: () => void;
}

/**
 * Every action of the library page as a palette command: a waiting gate of this project, the
 * search and each filter, then per run on screen its review room, wrap report, files and the
 * reuse of each file, and the page commands. A run of another project lists its open commands
 * with the reason they cannot run here.
 */
export function libraryCommands(args: LibraryCommandArgs): Command[] {
  const { filters, set } = args;
  const filtered =
    filters.text.trim() !== '' ||
    filters.workflow !== '' ||
    filters.state !== '' ||
    filters.since !== 'any' ||
    filters.aiMade !== '';
  const choice = (
    id: string,
    title: string,
    value: string,
    current: string,
    apply: (value: string) => void,
  ): Command => ({
    id,
    group: 'Library',
    title,
    unavailable: value === current ? 'This filter is on' : undefined,
    run: () => apply(value),
  });
  return [
    ...args.shown
      .filter((entry) => entry.project.key === args.served && entry.state === 'waiting')
      .map((entry): Command => ({
        id: `gate.${entry.project.key}-${entry.run}`,
        group: 'Gate',
        title: `Go to the waiting gate: ${entry.title ?? entry.run}`,
        run: () => args.onOpen(entry.run),
      })),
    {
      id: 'library.search',
      group: 'Library',
      title: 'Search the library',
      key: '/',
      run: args.focusSearch,
    },
    {
      id: 'library.clear',
      group: 'Library',
      title: 'Clear the search and filters',
      unavailable: filtered ? undefined : 'No search or filter is set',
      run: () => {
        set.setText('');
        set.setWorkflow('');
        set.setState('');
        set.setSince('any');
        set.setAiMade('');
      },
    },
    ...['', ...args.workflows].map((name) =>
      choice(
        `library.workflow.${name === '' ? 'all' : name}`,
        name === '' ? 'Show all workflows' : `Show workflow: ${name}`,
        name,
        filters.workflow,
        set.setWorkflow,
      ),
    ),
    ...['', ...LIBRARY_STATES].map((name) =>
      choice(
        `library.state.${name === '' ? 'any' : name}`,
        name === '' ? 'Show any state' : `Show state: ${name}`,
        name,
        filters.state,
        set.setState,
      ),
    ),
    ...Object.entries(SINCE).map(([key, entry]) =>
      choice(
        `library.since.${key}`,
        `Started: ${entry.label.toLowerCase()}`,
        key,
        filters.since,
        set.setSince,
      ),
    ),
    choice('library.ai.any', 'Show AI-made or not', '', filters.aiMade, set.setAiMade),
    choice('library.ai.yes', 'Show AI-made runs only', 'yes', filters.aiMade, set.setAiMade),
    choice('library.ai.no', 'Show runs not AI-made', 'no', filters.aiMade, set.setAiMade),
    ...args.shown.flatMap((entry): Command[] => {
      const key = `${entry.project.key}-${entry.run}`;
      const title = entry.title ?? entry.run;
      const elsewhere =
        entry.project.key === args.served
          ? undefined
          : `Open with mycs serve in ${entry.project.name}`;
      return [
        {
          id: `run.review.${key}`,
          group: 'Runs',
          title: `Open in the review room: ${title}`,
          unavailable: elsewhere,
          run: () => args.onOpen(entry.run, 'review'),
        },
        {
          id: `run.wrap.${key}`,
          group: 'Runs',
          title: `Open the wrap report: ${title}`,
          unavailable: elsewhere,
          run: () => args.onOpen(entry.run, 'wrap'),
        },
        ...(entry.assets.length === 0
          ? []
          : [
              {
                id: `run.files.${key}`,
                group: 'Runs' as const,
                title: `${args.openFiles === key ? 'Hide' : 'Show'} the files of ${title}`,
                run: () => args.setOpenFiles(args.openFiles === key ? null : key),
              },
            ]),
        ...entry.assets.map((asset): Command => ({
          id: `run.reuse.${key}.${asset.id}`,
          group: 'Runs',
          title: `Reuse here: ${asset.label ?? asset.id} from ${title}`,
          unavailable: args.pending === null ? undefined : 'A file is being added',
          run: () => {
            // The result shows in the run's file list.
            args.setOpenFiles(key);
            args.reuse(entry, asset);
          },
        })),
      ];
    }),
    {
      id: 'library.back',
      group: 'Commands',
      title: 'Back to the run page',
      run: args.onBack,
    },
    {
      id: 'palette',
      group: 'Commands',
      title: 'Open the command palette',
      key: 'mod+k',
      run: args.togglePalette,
    },
    ...THEME_CHOICES.map((entry): Command => ({
      id: `theme.${entry}`,
      group: 'Commands',
      title: `Theme: ${THEME_LABEL[entry].toLowerCase()}`,
      unavailable: args.theme === entry ? 'This theme is on' : undefined,
      run: () => setThemeChoice(entry),
    })),
  ];
}
