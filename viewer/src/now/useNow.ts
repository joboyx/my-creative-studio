import { useMemo, useState } from 'react';
import type { AssetRecord, RunState, StudioEvent } from '../../../src/core/pure.js';
import { SNAPSHOT_MODE, inSnapshot } from '../data/mode.js';
import type { Command } from '../shell/commands.js';
import { type NowModel, buildNow } from './model.js';
import {
  type NowPart,
  type PartState,
  canOpen,
  fullName,
  stateFilters,
  statusText,
} from './parts.js';
import type { StepId } from './steps.js';

/**
 * What the Now view shows and lets the user pick.
 */
export interface NowControl {
  /**
   * The model of the run.
   */
  model: NowModel;
  /**
   * The state the grid is filtered by, or null for every part.
   */
  filter: PartState | null;
  /**
   * Filters the grid.
   */
  setFilter: (state: PartState | null) => void;
  /**
   * The part the user opened, or null.
   */
  part: NowPart | null;
  /**
   * Opens a part, or closes it with null.
   */
  setPart: (id: string | null) => void;
  /**
   * The steps whose results are open.
   */
  openSteps: ReadonlySet<StepId>;
  /**
   * Opens or closes a step.
   */
  toggleStep: (step: StepId) => void;
  /**
   * Whether the news shows every line in full.
   */
  allNews: boolean;
  /**
   * Shows every line of the news, or the newest.
   */
  toggleNews: () => void;
}

/**
 * The state of the Now view of one run and its commands: the two tabs, the filters, the steps
 * and every part by name. A command that shows something on Now opens Now first. While Now is
 * hidden, no steps and no news are built, so the commands that open those are there on Now only.
 */
export function useNow(props: {
  state: RunState;
  events: readonly StudioEvent[];
  assets: readonly AssetRecord[];
  shown: boolean;
  showNow: () => void;
  showHood: () => void;
}): { control: NowControl; commands: Command[] } {
  const { state, events, assets, shown } = props;
  const model = useMemo(
    () => buildNow({ state, events, assets, hasFile: inSnapshot, guest: SNAPSHOT_MODE }, shown),
    [state, events, assets, shown],
  );
  const [picked, setFilter] = useState<PartState | null>(null);
  const [partId, setPart] = useState<string | null>(null);
  const [openSteps, setOpenSteps] = useState<ReadonlySet<StepId>>(new Set());
  const [allNews, setAllNews] = useState(false);
  const toggleStep = (step: StepId) =>
    setOpenSteps((open) => {
      const next = new Set(open);
      if (!next.delete(step)) next.add(step);
      return next;
    });
  const toggleNews = () => setAllNews((all) => !all);

  const filters = stateFilters(model.files, state.ended);
  // The last part may leave the state the grid is filtered by: the grid then shows every part.
  const filter = filters.some((entry) => entry.state === picked) ? picked : null;
  const parts = [...model.files, ...model.pieces];
  const onNow = (run: () => void) => () => {
    if (!shown) props.showNow();
    run();
  };
  const now = (id: string, title: string, run: () => void, unavailable?: string): Command => ({
    id: `now.${id}`,
    group: 'Now',
    title,
    unavailable,
    run: onNow(run),
  });
  const commands: Command[] = [
    now('show', 'Show Now', () => {}, shown ? 'Now is open' : undefined),
    {
      id: 'now.hood',
      group: 'Now',
      title: 'Show under the hood',
      unavailable: shown ? undefined : 'It is open',
      run: props.showHood,
    },
    ...(filters.length > 1 && model.layout === 'many'
      ? [
          now('filter.all', `Show all ${model.fileNoun.many}`, () => setFilter(null)),
          ...filters.map(({ state: entry, label, count }) =>
            now(`filter.${entry}`, `Show ${model.fileNoun.many}: ${label} (${count})`, () =>
              setFilter(entry),
            ),
          ),
        ]
      : []),
    ...model.steps.map(({ id, name }) =>
      now(`step.${id}`, `${openSteps.has(id) ? 'Hide' : 'Show'} what came out of: ${name}`, () =>
        toggleStep(id),
      ),
    ),
    ...(model.news.length > 0
      ? [now('news', allNews ? 'Show only the newest news' : 'Show all news in full', toggleNews)]
      : []),
    ...parts.map((part) =>
      now(
        `part.${part.id}`,
        `Open ${fullName(part)}`,
        () => setPart(part.id),
        canOpen(part) ? undefined : statusText(part),
      ),
    ),
  ];
  return {
    control: {
      model,
      filter,
      setFilter,
      part: parts.find((part) => part.id === partId) ?? null,
      setPart,
      openSteps,
      toggleStep,
      allNews,
      toggleNews,
    },
    commands,
  };
}
