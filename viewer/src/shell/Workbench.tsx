import { PanelRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RunState, Stage } from '../../../src/core/pure.js';
import { Centre } from '../centre/index.js';
import { boardColumns, stagedTake } from '../centre/model.js';
import { type Bootstrap, type ControlAction, postControl, postGateAnswer } from '../data/api.js';
import { type Connection, type DataStore, useLive } from '../data/live.js';
import {
  type CentreMode,
  type RunSummary,
  STAGES,
  authorName,
  clockText,
  defaultMode,
  defaultRun,
  gateView,
  latestLine,
  positionOfFeedLine,
  replayState,
  runEvents,
  runSummaries,
  seenKey,
  sinceView,
  spendRing,
  stageMarks,
  stateChip,
  stepPosition,
} from '../model/run-view.js';
import { NowView } from '../now/NowView.js';
import { useNow } from '../now/useNow.js';
import { pinnedNotesText, roundNoteCount } from '../review/model.js';
import { useReview } from '../review/useReview.js';
import { PlanView } from '../plan/PlanView.js';
import { ResultsView } from '../results/ResultsView.js';
import { resultsText } from '../results/model.js';
import { useResults } from '../results/useResults.js';
import { PAGE_TABS, type PageTab, type RunViewName, nameView } from '../route.js';
import { THEME_CHOICES, THEME_LABEL, setThemeChoice, useThemeChoice } from '../theme/theme.js';
import type { Selection } from './centre-slot.js';
import { type Command, MAC, SINGLE_KEYS, keyLabel } from './commands.js';
import { FeedDrawer } from './FeedDrawer.js';
import { SnapshotMark } from './SnapshotMark.js';
import { GateBanner } from './GateBanner.js';
import { useAction, useCommandKeys, useMedia, useStored } from './hooks.js';
import { Inspector } from './Inspector.js';
import { Palette, StopConfirm } from './Palette.js';
import { StageList } from './StageList.js';
import { EmptyIcon } from './parts.js';
import { ThemePicker, TopBar } from './TopBar.js';

const PALETTE_KEY = keyLabel('mod+k', MAC);
const PAGE_TITLE: Record<PageTab, string> = {
  now: 'Show Now',
  results: 'Show Results',
  plan: 'Show the plan',
  hood: 'Show under the hood',
};
const SAFE_ZONES = 'mycs:safe-zones';
const STAGE_ONLY = 'mycs:media-stage-only';

/**
 * The studio page: loads the project, then shows the run named in the address (or the newest
 * run) at the tab the address names. With none, an ended run opens on Results and any other on Now.
 * Switching runs starts the run
 * view fresh.
 * `onLibrary` opens the library; a snapshot has none.
 */
export function Workbench(props: {
  store: DataStore;
  run: string | undefined;
  view?: RunViewName;
  onRun: (run: string) => void;
  onLibrary?: () => void;
}) {
  const { connection, data } = useLive(props.store);
  const runs = useMemo(() => (data === null ? [] : runSummaries(data.events)), [data]);
  if (data === null) {
    return (
      <div className="wb">
        <PlainTopBar project="my-creative-studio" />
        {connection.kind === 'failed' ? (
          <div className="empty failed" role="alert">
            <EmptyIcon kind="failed" />
            <b>Could not load the project</b>
            <span>{connection.message}</span>
            {connection.hint !== undefined && <span>{connection.hint}</span>}
            <button type="button" className="btn" onClick={() => void props.store.start()}>
              Try again
            </button>
          </div>
        ) : (
          <div className="empty loading" role="status">
            <EmptyIcon kind="loading" />
            <b>Loading the project…</b>
          </div>
        )}
      </div>
    );
  }
  const named = runs.some((entry) => entry.id === props.run) ? props.run : undefined;
  const run = named ?? defaultRun(runs);
  if (run === null) {
    return <NoRuns data={data} connection={connection} onLibrary={props.onLibrary} />;
  }
  return (
    <RunView
      key={run}
      data={data}
      connection={connection}
      runs={runs}
      run={run}
      view={props.view}
      onRun={props.onRun}
      onLibrary={props.onLibrary}
    />
  );
}

/*
 * Under the top bar: the read-only mark of a snapshot, or the strip that says the studio server
 * stopped answering.
 */
function GoneStrip({ connection, data }: { connection: Connection; data: Bootstrap }) {
  if (data.snapshot !== undefined) {
    return <SnapshotMark at={data.snapshot.at} connection={connection} />;
  }
  if (connection.kind !== 'gone') return null;
  return (
    <div className="strip gone" role="alert" data-testid="server-gone">
      <strong>The studio server stopped answering.</strong>
      <span>
        The page tries again on its own. If the server stopped, start it with{' '}
        <code>mycs serve</code>.
      </span>
    </div>
  );
}

/*
 * The top bar of a page with no run yet: the project name, the library when there is one, and
 * the theme picker.
 */
function PlainTopBar({ project, onLibrary }: { project: string; onLibrary?: () => void }) {
  const theme = useThemeChoice();
  return (
    <header className="top">
      <span className="proj">{project}</span>
      <span className="grow" />
      {onLibrary !== undefined && (
        <button type="button" className="btn sm" onClick={onLibrary}>
          Library
        </button>
      )}
      <ThemePicker theme={theme} onTheme={setThemeChoice} everywhere />
    </header>
  );
}

function NoRuns({
  data,
  connection,
  onLibrary,
}: {
  data: Bootstrap;
  connection: Connection;
  onLibrary: (() => void) | undefined;
}) {
  return (
    <div className="wb">
      <PlainTopBar project={data.project.name} onLibrary={onLibrary} />
      <GoneStrip connection={connection} data={data} />
      <div className="empty" data-testid="no-runs">
        <EmptyIcon kind="media" />
        <b>No runs yet</b>
        <span>
          This is the studio page of this project. Ask your agent for a video, an image or a sound;
          when it starts a run (<code>mycs run start</code>), you watch it here as it happens and
          answer its questions.
        </span>
      </div>
    </div>
  );
}

/*
 * The tab a run opens on when its address names none.
 */
function firstTab(state: RunState, underHood: boolean): PageTab {
  if (underHood) return 'hood';
  return state.ended ? 'results' : 'now';
}

function RunView(props: {
  data: Bootstrap;
  connection: Connection;
  runs: readonly RunSummary[];
  run: string;
  view: RunViewName | undefined;
  onRun: (run: string) => void;
  onLibrary: (() => void) | undefined;
}) {
  const { data, connection, runs, run } = props;
  const events = useMemo(() => runEvents(data.events, run), [data.events, run]);
  const [position, setPosition] = useState<number | null>(null);
  const live = useMemo(() => replayState(events, null), [events]);
  const state = useMemo(
    () => (position === null ? live : replayState(events, position)),
    [events, live, position],
  );
  const replaying = position !== null;

  // An address can also name a place under the hood: the review room or the wrap report.
  const opened: { stage: Stage; mode: CentreMode } | null =
    props.view === 'review'
      ? { stage: 'W5', mode: 'media' }
      : props.view === 'wrap'
        ? { stage: 'W7', mode: 'document' }
        : null;
  // Set once: the page stays where the user is when the run ends or a note opens it again.
  const [tab, setTab] = useState<PageTab>(
    () => PAGE_TABS.find((name) => name === props.view) ?? firstTab(live, opened !== null),
  );
  const onHood = tab === 'hood';
  // Every tab but the hood shows the run as it is, so opening one ends a replay.
  const showTab = (next: PageTab) => {
    if (next !== 'hood') {
      setPosition(null);
      setSheetOpen(false);
    }
    setTab(next);
    nameView(run, next);
  };
  const showNow = () => showTab('now');
  const showHood = () => showTab('hood');
  const showResults = () => showTab('results');
  const [stagePick, setStagePick] = useState<Stage | null>(opened?.stage ?? null);
  const [modePick, setModePick] = useState<{ stage: Stage; mode: CentreMode } | null>(opened);
  const [inspectorOn, setInspectorOn] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [singleKeys, setSingleKeys] = useStored(SINGLE_KEYS);
  const [safeZones, setSafeZones] = useStored(SAFE_ZONES);
  const toggleSafeZones = () => setSafeZones(safeZones === 'on' ? 'off' : 'on');
  const [stageOnly, setStageOnly] = useStored(STAGE_ONLY);
  const toggleStageOnly = () => setStageOnly(stageOnly === 'on' ? 'off' : 'on');
  const shown = useMemo(
    () => (position === null ? events : events.slice(0, position)),
    [events, position],
  );
  const narrow = useMedia('(max-width: 820px)');
  const theme = useThemeChoice();

  // "Since you last looked": with no record yet, the newest event at first sight is the baseline.
  const key = seenKey(data.project.dir, run);
  const [seen, setSeen] = useStored(key);
  const [baseline] = useState(() => seen ?? events.at(-1)?.id ?? null);
  useEffect(() => {
    if (window.localStorage.getItem(key) === null && baseline !== null) {
      window.localStorage.setItem(key, baseline);
    }
  }, [key, baseline]);
  const since = sinceView(events, seen ?? baseline);

  const marks = stageMarks(state);
  const gate = gateView(state);
  const chip = stateChip(state);
  // A snapshot without its internals holds no spend: no meter, rather than $0.
  const spend = data.snapshot?.internals === false ? null : spendRing(state);
  // An ended run opens at its wrap report.
  const stage = stagePick ?? (state.ended ? 'W7' : (state.stage ?? 'W0'));
  const mark = marks.find((entry) => entry.stage === stage) ?? marks[0]!;
  const mode = modePick?.stage === stage ? modePick.mode : defaultMode(stage);
  const layout = state.workflow === null ? null : (data.workflows[state.workflow]?.layout ?? null);
  const latest = latestLine(state);
  const at = position === null ? null : events[position - 1];
  // A snapshot is not live: its newest line shows its time, not "now".
  const when =
    latest === null
      ? 'No feed lines yet.'
      : `${at === null || at === undefined ? (data.snapshot === undefined ? 'now' : clockText(latest.at)) : `${clockText(at.at)} · replay`} · ${latest.named ?? latest.text}`;

  const primaryRef = useRef<HTMLButtonElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const stagesRef = useRef<HTMLElement>(null);
  const gateAction = useAction();
  const controlAction = useAction();

  useEffect(() => {
    document.title = `${state.title ?? run} · ${data.project.name}`;
  }, [state.title, run, data.project.name]);

  // The gate bar and the gate in the centre send answers through the same action.
  // The answer names the last event the page showed, so a pass covers only what the user saw.
  const answerGate = (name: string, value: string, note?: string) =>
    gateAction.send(() => postGateAnswer(run, name, value, note, live.lastEventId ?? undefined));
  const answer = (value: string, note?: string) => answerGate(gate?.gate ?? '', value, note);
  const control = (action: ControlAction) =>
    void controlAction.send(() => postControl(run, action));
  const step = (delta: number) => setPosition(stepPosition(events.length, position, delta));
  const toggleDetails = () =>
    narrow ? setSheetOpen((open) => !open) : setInspectorOn((on) => !on);
  // A snapshot is read-only: no gate answers and no run controls.
  const readOnly = data.snapshot !== undefined ? 'This is a read-only snapshot' : undefined;
  // While the live server does not answer, an answer or a control could not be written.
  const offline =
    readOnly === undefined && connection.kind === 'gone'
      ? 'The studio server is not answering: answers wait until it is back.'
      : null;
  const noGate =
    readOnly ??
    offline ??
    (gate === null ? 'No gate is open' : replaying ? 'Replaying a past event' : undefined);
  // The filmstrip of media mode, for the next and previous take commands and the video tools.
  const board = useMemo(
    () =>
      // W5 media mode is the review room, which has versions, not takes.
      mode === 'media' && stage !== 'W5'
        ? boardColumns(state, shown, data.assets, stageOnly === 'on' ? stage : null)
        : [],
    [mode, stage, state, shown, data.assets, stageOnly],
  );
  const takeOrder = board.flatMap((column) => column.takes.map((take) => take.id));
  // H and L step from the take on stage, which is the first picked one until the user picks.
  const stepTake = (delta: number) => {
    const staged = stagedTake(board, selection?.kind === 'asset' ? selection.asset : null);
    if (staged === null) return;
    const next = takeOrder.indexOf(staged.take.id) + delta;
    const take = takeOrder[Math.max(0, Math.min(takeOrder.length - 1, next))];
    if (take !== undefined) setSelection({ kind: 'asset', asset: take });
  };
  const noTakes = takeOrder.length === 0 ? 'No takes in this view' : undefined;
  const noVideo = board.some((column) => column.takes.some((take) => take.record?.type === 'video'))
    ? undefined
    : 'Safe zones frame a video take; this view has none';
  // Review notes pinned this round and not sent: the dock offers to send them from any view.
  const pinnedNotes = roundNoteCount(state);
  const sendPinned = () => void answerGate('final', 'notes', pinnedNotesText(pinnedNotes));
  const openStage = (entry: Stage, view: CentreMode) => {
    showHood();
    setStagePick(entry);
    setModePick({ stage: entry, mode: view });
  };
  const review = useReview({
    state,
    narrow,
    shown: onHood && stage === 'W5' && mode === 'media',
    replaying,
    answerBlocked: offline ?? (gateAction.pending ? 'An answer is on its way' : undefined),
    openRoom: () => openStage('W5', 'media'),
    sendNotes: sendPinned,
  });
  const now = useNow({ state: live, events, assets: data.assets, shown: tab === 'now', showNow });
  const { model } = now.control;
  const results = useResults({
    files: model.results,
    shown: tab === 'results',
    narrow,
    noNotes: readOnly,
    showResults,
  });
  const over =
    readOnly ??
    offline ??
    (live.ended ? 'The run has ended' : live.stopped ? 'The run is stopped' : undefined);

  // These act on the screens under the hood: elsewhere they would change something out of sight.
  const hoodOnly = onHood ? undefined : 'Show under the hood first';
  const commands: Command[] = [
    ...PAGE_TABS.map((entry): Command => ({
      id: `page.${entry}`,
      group: 'Pages',
      title: PAGE_TITLE[entry],
      unavailable: tab === entry ? 'It is open' : undefined,
      run: () => showTab(entry),
    })),
    ...now.commands,
    ...results.commands,
    {
      id: 'gate.answer',
      group: 'Gate',
      title: 'Answer the gate',
      key: 'a',
      unavailable: noGate,
      run: () => primaryRef.current?.focus(),
    },
    {
      id: 'gate.notes',
      group: 'Gate',
      title: 'Send notes to the gate',
      key: 'n',
      unavailable: noGate,
      run: () => setNotesOpen(true),
    },
    ...(gate?.answers ?? [])
      .filter((entry) => !entry.needsNote)
      .map((entry): Command => ({
        id: `gate.answer.${entry.answer}`,
        group: 'Gate',
        title: `${entry.label} (${gate?.gate ?? ''})`,
        unavailable: noGate,
        run: () => void answer(entry.answer),
      })),
    ...review.commands,
    {
      id: 'palette',
      group: 'Commands',
      title: 'Open the command palette',
      key: 'mod+k',
      run: () => setPaletteOpen((open) => !open),
    },
    {
      id: 'feed.next',
      group: 'Commands',
      title: 'Next event',
      key: 'j',
      repeats: true,
      unavailable: hoodOnly,
      run: () => step(1),
    },
    {
      id: 'feed.previous',
      group: 'Commands',
      title: 'Previous event',
      key: 'k',
      repeats: true,
      unavailable: hoodOnly,
      run: () => step(-1),
    },
    {
      id: 'feed.live',
      group: 'Commands',
      title: 'Back to the live run',
      unavailable: hoodOnly ?? (replaying ? undefined : 'The page shows the live run'),
      run: () => setPosition(null),
    },
    {
      id: 'feed.toggle',
      group: 'Commands',
      title: 'Open or close the feed',
      key: 'f',
      unavailable: hoodOnly,
      run: () => setFeedOpen((open) => !open),
    },
    {
      id: 'mode.document',
      group: 'Commands',
      title: 'Show as document',
      key: 'd',
      unavailable: hoodOnly,
      run: () => setModePick({ stage, mode: 'document' }),
    },
    {
      id: 'mode.media',
      group: 'Commands',
      title: 'Show as media',
      key: 'm',
      unavailable: hoodOnly,
      run: () => setModePick({ stage, mode: 'media' }),
    },
    {
      id: 'take.next',
      group: 'Commands',
      title: 'Show the next take',
      key: 'l',
      repeats: true,
      unavailable: hoodOnly ?? noTakes,
      run: () => stepTake(1),
    },
    {
      id: 'take.previous',
      group: 'Commands',
      title: 'Show the previous take',
      key: 'h',
      repeats: true,
      unavailable: hoodOnly ?? noTakes,
      run: () => stepTake(-1),
    },
    {
      id: 'media.safe-zones',
      group: 'Commands',
      title: safeZones === 'on' ? 'Hide safe zones on takes' : 'Show safe zones on takes',
      unavailable: hoodOnly ?? noVideo,
      run: toggleSafeZones,
    },
    {
      id: 'media.stage-only',
      group: 'Commands',
      title:
        stageOnly === 'on'
          ? 'Show the takes of the whole run'
          : 'Show the takes of this stage only',
      unavailable: hoodOnly,
      run: toggleStageOnly,
    },
    {
      id: 'details.toggle',
      group: 'Commands',
      title: 'Show or hide details',
      key: 'i',
      unavailable: hoodOnly,
      run: toggleDetails,
    },
    {
      id: 'since.read',
      group: 'Commands',
      title: 'Mark events read',
      key: 'e',
      unavailable: hoodOnly ?? (since.count === 0 ? 'No new events' : undefined),
      run: () => {
        const last = events.at(-1);
        if (last !== undefined) setSeen(last.id);
      },
    },
    {
      id: 'stages.focus',
      group: 'Commands',
      title: 'Go to the stage list',
      key: 'w',
      unavailable: hoodOnly,
      run: () => stagesRef.current?.querySelector<HTMLElement>('.sg.sel')?.focus(),
    },
    {
      id: 'close',
      group: 'Commands',
      title: 'Close, or go back to the live run',
      key: 'Escape',
      run: () => {
        if (sheetOpen) setSheetOpen(false);
        else if (notesOpen) setNotesOpen(false);
        else if (!onHood) now.control.setPart(null);
        else if (replaying) setPosition(null);
        else setSelection(null);
      },
    },
    live.paused
      ? {
          id: 'run.resume',
          group: 'Commands',
          title: 'Resume the run',
          unavailable: over,
          run: () => control('resume'),
        }
      : {
          id: 'run.pause',
          group: 'Commands',
          title: 'Pause after this step',
          unavailable: over,
          run: () => control('pause'),
        },
    {
      id: 'run.stop',
      group: 'Commands',
      title: 'Stop the run…',
      unavailable: over,
      run: () => setStopOpen(true),
    },
    ...THEME_CHOICES.map((entry): Command => ({
      id: `theme.${entry}`,
      group: 'Commands',
      title: `Theme: ${THEME_LABEL[entry].toLowerCase()}`,
      unavailable: theme === entry ? 'This theme is on' : undefined,
      run: () => setThemeChoice(entry),
    })),
    {
      id: 'keys.toggle',
      group: 'Commands',
      title:
        singleKeys === 'off' ? 'Turn single-key shortcuts on' : 'Turn single-key shortcuts off',
      run: () => setSingleKeys(singleKeys === 'off' ? 'on' : 'off'),
    },
    {
      id: 'library.open',
      group: 'Commands',
      title: 'Open the library',
      unavailable: props.onLibrary === undefined ? 'A snapshot has no library' : undefined,
      run: () => props.onLibrary?.(),
    },
    {
      id: 'wrap.open',
      group: 'Commands',
      title: 'Show the wrap report',
      run: () => openStage('W7', 'document'),
    },
    ...STAGES.map(({ stage: entry, name }): Command => ({
      id: `stage.${entry}`,
      group: 'Stages',
      title: `Go to ${entry} ${name}`,
      run: () => {
        showHood();
        setStagePick(entry);
      },
    })),
    ...(runs.length > 1
      ? runs.map((entry): Command => ({
          id: `run.open.${entry.id}`,
          group: 'Runs',
          title: `Open ${entry.title ?? entry.id} (${entry.chip.label})`,
          unavailable: entry.id === run ? 'This run is open' : undefined,
          run: () => props.onRun(entry.id),
        }))
      : []),
  ];
  useCommandKeys(commands, singleKeys !== 'off');

  const controls = (
    <span className="controls">
      {live.paused ? (
        <button
          type="button"
          className="btn sm"
          disabled={over !== undefined || controlAction.pending}
          onClick={() => control('resume')}
        >
          Resume
        </button>
      ) : (
        <button
          type="button"
          className="btn sm"
          disabled={over !== undefined || controlAction.pending}
          onClick={() => control('pause')}
        >
          Pause
        </button>
      )}
      <button
        type="button"
        className="btn sm danger"
        disabled={over !== undefined || controlAction.pending}
        onClick={() => setStopOpen(true)}
      >
        Stop
      </button>
    </span>
  );

  const classes = ['wb', inspectorOn ? '' : 'noinsp', sheetOpen ? 'sheet' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes}>
      <TopBar
        project={data.project.name}
        runs={runs}
        run={run}
        title={state.title}
        chip={chip}
        replaying={replaying}
        spend={spend}
        paletteKey={PALETTE_KEY}
        theme={theme}
        onRun={props.onRun}
        onPalette={() => setPaletteOpen(true)}
        onTheme={setThemeChoice}
        tab={tab}
        onTab={showTab}
        results={model.results.length}
        onLibrary={props.onLibrary}
      />
      <GoneStrip connection={connection} data={data} />
      {controlAction.message !== null && (
        <div className="strip refusal" role="alert">
          <span className="grow">{controlAction.message}</span>
          {controlAction.retry !== null && (
            <button type="button" className="btn sm" onClick={controlAction.retry}>
              Try again
            </button>
          )}
          <button type="button" className="btn sm" onClick={controlAction.clear}>
            Dismiss
          </button>
        </div>
      )}
      {gate !== null && (
        <GateBanner
          gate={gate}
          replaying={replaying}
          offline={offline}
          pinned={
            // Send waits while a note is still saving, as the review room's Send does.
            gate.gate === 'final' &&
            pinnedNotes > 0 &&
            readOnly === undefined &&
            !review.control.saving
              ? { count: pinnedNotes, onSend: sendPinned }
              : null
          }
          pending={gateAction.pending}
          message={gateAction.message}
          onRetry={gateAction.retry}
          notesOpen={notesOpen}
          primaryRef={primaryRef}
          notesRef={notesRef}
          onNotes={setNotesOpen}
          onAnswer={answer}
        />
      )}
      {tab === 'results' && (
        <ResultsView
          control={results.control}
          text={resultsText(live, model, model.results)}
          state={live}
          events={events}
          assets={data.assets}
          project={data.project.dir}
          run={run}
          quietMinutes={data.quiet_minutes ?? 0}
          canNote={readOnly === undefined}
          offline={
            offline === null ? null : 'The studio server is not answering: your note waits here.'
          }
          onSent={review.control.pinned}
          narrow={narrow}
          onNow={showNow}
        />
      )}
      {tab === 'plan' && (
        <PlanView state={live} model={model} assets={data.assets} onNow={showNow} />
      )}
      {tab === 'now' && (
        <NowView
          control={now.control}
          state={live}
          events={events}
          project={data.project.dir}
          assets={data.assets}
          gate={gate}
          controls={readOnly === undefined ? controls : null}
          quietMinutes={data.quiet_minutes ?? 0}
          onReview={(deliverable, version) => {
            // The review room takes over, so the part is not open again on the way back.
            now.control.setPart(null);
            review.control.show(deliverable, version);
            openStage('W5', 'media');
          }}
          onGate={() => openStage(live.openGates[0]?.stage ?? stage, 'document')}
          onResults={showResults}
        />
      )}
      {onHood && (
        <>
          {/*
           * The now line: the newest feed line, in the place the dock takes when a gate opens, so the
           * page under it never moves.
           */}
          <div className="latest" data-testid="latest">
            <span className="lbl">Latest</span>
            {/* Keyed by its text, so a new latest line fades in. */}
            <span key={when}>{when}</span>
          </div>
          {replaying && (
            <div className="strip replay" data-testid="replay">
              <strong>
                Replay · event {position} of {events.length}
              </strong>
              <span className="grow">The page shows the run as it was then.</span>
              <button type="button" className="btn sm" onClick={() => setPosition(null)}>
                Back to live <span className="kbd">Esc</span>
              </button>
            </div>
          )}
          {since.count > 0 && (
            <div className="strip since" data-testid="since">
              <span>
                <strong>
                  {since.count} {since.count === 1 ? 'event' : 'events'} since you last looked
                </strong>
                {since.lastBy !== null && since.lastAt !== null && (
                  <>
                    {' '}
                    · last by {since.lastBy === 'user'
                      ? 'you'
                      : `the ${authorName(since.lastBy)}`}{' '}
                    at {clockText(since.lastAt)}
                  </>
                )}
              </span>
              <button
                type="button"
                className="btn sm"
                aria-keyshortcuts="E"
                onClick={() => setSeen(events.at(-1)!.id)}
              >
                Mark read <span className="kbd">E</span>
              </button>
            </div>
          )}
          <div className="panes">
            <StageList
              marks={marks}
              selected={stage}
              waitingGate={gate?.gate ?? null}
              paletteKey={PALETTE_KEY}
              listRef={stagesRef}
              onSelect={(entry) => setStagePick(entry)}
            />
            <main className="centre">
              <div className="chead">
                <h2>
                  <span className="code">{mark.stage}</span> {mark.name}
                </h2>
                <span className="chip shape">
                  {mode === 'media' && layout !== null ? layout : mode}
                </span>
                <span className="grow" />
                <div className="seg" role="group" aria-label="Centre mode">
                  <button
                    type="button"
                    className={mode === 'document' ? 'on' : ''}
                    aria-pressed={mode === 'document'}
                    aria-keyshortcuts="D"
                    onClick={() => setModePick({ stage, mode: 'document' })}
                  >
                    Document <span className="kbd">D</span>
                  </button>
                  <button
                    type="button"
                    className={mode === 'media' ? 'on' : ''}
                    aria-pressed={mode === 'media'}
                    aria-keyshortcuts="M"
                    onClick={() => setModePick({ stage, mode: 'media' })}
                  >
                    Media <span className="kbd">M</span>
                  </button>
                </div>
                <button
                  type="button"
                  className="btn ghost sm"
                  title="Show or hide details"
                  aria-label="Show or hide details"
                  aria-keyshortcuts="I"
                  onClick={toggleDetails}
                >
                  <PanelRight size={14} aria-hidden="true" />
                  <span className="wd">Details</span> <span className="kbd">I</span>
                </button>
              </div>
              <div className="cbody" data-testid="centre">
                <Centre
                  state={state}
                  events={shown}
                  assets={data.assets}
                  stage={stage}
                  mode={mode}
                  layout={layout}
                  replaying={replaying}
                  selection={selection}
                  select={(next) => {
                    setSelection(next);
                    // On a phone a take goes on stage; its details open only on request (I).
                    if (next?.kind === 'block' && narrow) setSheetOpen(true);
                  }}
                  safeZones={safeZones === 'on'}
                  toggleSafeZones={toggleSafeZones}
                  stageOnly={stageOnly === 'on'}
                  toggleStageOnly={toggleStageOnly}
                  openStage={(entry) => {
                    setStagePick(entry);
                    setModePick({ stage: entry, mode: 'document' });
                  }}
                  answer={answerGate}
                  answering={gateAction}
                  offline={offline}
                  review={review.control}
                  wrap={replaying ? undefined : data.wrap}
                />
              </div>
            </main>
            <Inspector
              state={state}
              events={shown}
              mark={mark}
              layout={layout}
              selection={selection}
              assets={data.assets}
              review={review.control}
              onClose={() => setSheetOpen(false)}
            />
          </div>
          <FeedDrawer
            feed={live.feed}
            shownLines={state.feed.length}
            events={events}
            position={position}
            open={feedOpen}
            when={when}
            controls={readOnly === undefined ? controls : null}
            onToggle={() => setFeedOpen((open) => !open)}
            onScrub={setPosition}
            onLine={(line) => {
              const next = positionOfFeedLine(events, line);
              setPosition(next === null || next >= events.length ? null : next);
            }}
          />
        </>
      )}
      <Palette open={paletteOpen} commands={commands} mac={MAC} onOpenChange={setPaletteOpen} />
      <StopConfirm open={stopOpen} onOpenChange={setStopOpen} onStop={() => control('stop')} />
    </div>
  );
}
