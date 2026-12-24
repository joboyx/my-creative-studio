import {
  ACCEPT_NOT_RUN,
  type AnswerChannel,
  type Author,
  type FeedItem,
  GATES,
  GATE_STAGE,
  type Gate,
  NOTES,
  type OpenGate,
  REJECT,
  type RunState,
  type Stage,
  type StudioEvent,
  addedSincePass,
  allowedAnswers,
  answerChannelText,
  countsAsAnswer,
  deliveryBlockers,
  effectiveGateMode,
  finalPassChanges,
  fold,
  isGatePassed,
  isPassingAnswer,
  stateAt,
  usdText,
} from '../../../src/core/pure.js';

/**
 * The production stages in order, with the names the page shows.
 */
export const STAGES: readonly { stage: Stage; name: string }[] = [
  { stage: 'W0', name: 'Brief' },
  { stage: 'W1', name: 'Concept' },
  { stage: 'W2', name: 'Pre-production' },
  { stage: 'W3', name: 'Production' },
  { stage: 'W4', name: 'Post' },
  { stage: 'W5', name: 'Review rounds' },
  { stage: 'W6', name: 'Delivery' },
  { stage: 'W7', name: 'Wrap' },
];

/**
 * A colour tone of a chip, a dot or a feed line.
 */
export type Tone = 'ok' | 'risk' | 'decide' | 'info' | 'warn' | 'neutral';

/**
 * One run of the project, for the run picker.
 */
export interface RunSummary {
  /**
   * The run id.
   */
  id: string;
  /**
   * The run title, or null when the run has no `run.start`.
   */
  title: string | null;
  /**
   * The run state chip.
   */
  chip: StateChip;
}

/**
 * Lists the runs of a log in the order they first appear.
 */
export function runSummaries(events: readonly StudioEvent[]): RunSummary[] {
  const ids = [...new Set(events.map((event) => event.run))];
  return ids.map((id) => {
    const state = fold(events, id);
    return { id, title: state.title, chip: stateChip(state) };
  });
}

/**
 * The run the page opens with no run named: the newest one.
 */
export function defaultRun(runs: readonly RunSummary[]): string | null {
  return runs.at(-1)?.id ?? null;
}

/**
 * The run state as a chip: label and tone.
 */
export interface StateChip {
  /**
   * The text.
   */
  label: string;
  /**
   * The tone.
   */
  tone: Tone;
}

/**
 * The state of a run in one chip. An ended or stopped run says so first; then a pause; then an
 * open gate (the run waits on the user); else the run is running.
 */
export function stateChip(state: RunState): StateChip {
  if (state.ended) return { label: 'ended', tone: 'ok' };
  if (state.stopped) return { label: 'stopped', tone: 'risk' };
  if (state.paused) {
    return { label: state.pausedBy === 'user' ? 'paused by you' : 'paused', tone: 'warn' };
  }
  if (state.openGates.length > 0) return { label: 'waiting on you', tone: 'decide' };
  return { label: 'running', tone: 'info' };
}

/**
 * The spend ring: settled and reserved money against the budget.
 */
export interface SpendRing {
  /**
   * Settled dollars.
   */
  settledUsd: number;
  /**
   * Reserved dollars of the calls still open.
   */
  reservedUsd: number;
  /**
   * The budget, or null when the run has no budget.
   */
  budgetUsd: number | null;
  /**
   * The settled share of the budget, 0 to 100.
   */
  settledPct: number;
  /**
   * The settled plus reserved share of the budget, 0 to 100.
   */
  committedPct: number;
  /**
   * True when settled plus reserved is over the budget.
   */
  over: boolean;
  /**
   * The settled amount, for example `$4.80`; the ring adds the reserved part.
   */
  amount: string;
  /**
   * The reserved amount of the calls still open, for example `+$1.20`, or null when no call is
   * open. It shows beside the settled amount, in the reserved colour.
   */
  held: string | null;
  /**
   * The budget text: `/ $12.00`, or `no budget`.
   */
  ofBudget: string;
  /**
   * The full sentence for the tooltip and screen readers.
   */
  label: string;
}

/**
 * Computes the spend ring of a run. With no budget the ring stays empty and says so. A budget of
 * $0 (a run with local tools only) shows a full ring as soon as anything is committed.
 */
export function spendRing(state: RunState): SpendRing {
  const settled = state.spend.settledUsd;
  const reserved = state.spend.reservedUsd;
  const committed = settled + reserved;
  const budget = state.budgetUsd;
  const share = (value: number): number => {
    if (budget === null) return 0;
    if (budget === 0) return value > 0 ? 100 : 0;
    return Math.min(100, (value / budget) * 100);
  };
  const over = budget !== null && committed > budget;
  const parts = `${usdText(settled)} settled, ${usdText(reserved)} reserved`;
  return {
    settledUsd: settled,
    reservedUsd: reserved,
    budgetUsd: budget,
    settledPct: share(settled),
    committedPct: share(committed),
    over,
    amount: usdText(settled),
    held: reserved > 0 ? `+${usdText(reserved)}` : null,
    ofBudget: budget === null ? 'no budget' : `/ ${usdText(budget)}`,
    label:
      budget === null
        ? `${parts}, no budget`
        : `${parts} of a ${usdText(budget)} budget${over ? ', over budget' : ''}`,
  };
}

/**
 * Where a stage is in the run.
 *
 * - `signed`: its gate passed;
 * - `waiting`: its gate is open and waits on the user;
 * - `now`: the run is in it;
 * - `done`: the run entered it and moved on (a stage with no gate, W6 and W7);
 * - `skipped`: the run moved past it without entering it (a Quick job skips W1 and W2);
 * - `todo`: not reached.
 */
export type StageStatus = 'signed' | 'waiting' | 'now' | 'done' | 'skipped' | 'todo';

/**
 * One row of the stage list.
 */
export interface StageMark {
  /**
   * The stage.
   */
  stage: Stage;
  /**
   * The stage name.
   */
  name: string;
  /**
   * Where the stage is.
   */
  status: StageStatus;
  /**
   * The gate that closes the stage, or null for W6 and W7.
   */
  gate: Gate | null;
  /**
   * When the passing answer came, or null (not signed, or passed in `auto` mode with no answer).
   */
  signedAt: string | null;
  /**
   * Who gave the passing answer, or null.
   */
  signedBy: Author | null;
  /**
   * Where the passing answer was given (the page or the CLI), or null when the log does not say.
   */
  signedVia: AnswerChannel | null;
  /**
   * The gates the agent opened in this stage (open now or answered), oldest first. A gate that
   * passed on its own (`auto`) with no `gate.open` is not in it.
   */
  asked: string[];
}

const STAGE_ORDER = STAGES.map((entry) => entry.stage);

/*
 * The gates opened in a stage: an answered gate counts only when an open gate matched its
 * answer (its `title` is known), so an auto gate that passed unasked is left out.
 */
function askedGates(state: RunState, stage: Stage): string[] {
  const answered = state.resolvedGates
    .filter((entry) => entry.stage === stage && entry.title !== null)
    .map((entry) => entry.gate);
  const open = state.openGates.filter((entry) => entry.stage === stage).map((entry) => entry.gate);
  return [...new Set([...answered, ...open])];
}

function isGate(name: string): name is Gate {
  return (GATES as readonly string[]).includes(name);
}

/**
 * The stage an open gate shows under: the stage the run was in when the gate opened, or null
 * (the run level) for a gate opened before the first stage.
 */
export function stageOfGate(open: OpenGate): Stage | null {
  return open.stage;
}

/*
 * The gate of a stage: the latest known gate asked in that stage (open or answered), else the
 * gate that closes the stage by the rules (`GATE_STAGE`), or null for W6 and W7.
 */
function gateOfStage(state: RunState, stage: Stage): Gate | null {
  const asked = [...state.resolvedGates, ...state.openGates]
    .filter((entry) => entry.stage === stage && isGate(entry.gate))
    .at(-1)?.gate;
  if (asked !== undefined && isGate(asked)) return asked;
  return GATES.find((candidate) => GATE_STAGE[candidate] === stage) ?? null;
}

/**
 * Computes the stage list of a run from its events: one mark per stage W0 to W7. A stage the
 * run never entered is skipped (the run went past it) or not reached, whatever its gate says. An
 * open gate waits under the stage it was asked in. An entered stage is signed off when its gate
 * has passed, by the same rule the CLI uses (`isGatePassed`), and done when the run moved on.
 */
export function stageMarks(state: RunState): StageMark[] {
  const current = state.stage === null ? -1 : STAGE_ORDER.indexOf(state.stage);
  const furthest = Math.max(-1, ...state.stages.map((stage) => STAGE_ORDER.indexOf(stage)));
  return STAGES.map(({ stage, name }, index) => {
    const gate = gateOfStage(state, stage);
    const mark: StageMark = {
      stage,
      name,
      status: 'todo',
      gate,
      signedAt: null,
      signedBy: null,
      signedVia: null,
      asked: askedGates(state, stage),
    };
    // `mycs end` is the wrap: an ended run shows W7 done even when no W7 entry was written.
    if (stage === 'W7' && state.ended && !state.stages.includes(stage)) {
      return { ...mark, status: 'done' };
    }
    if (!state.stages.includes(stage)) {
      return index < furthest ? { ...mark, status: 'skipped' } : mark;
    }
    if (state.openGates.some((open) => stageOfGate(open) === stage)) {
      return { ...mark, status: 'waiting' };
    }
    // The run changed after the user passed the final gate: the pass covers it no more.
    if (gate === 'final' && finalPassChanges(state).length > 0) {
      return { ...mark, status: 'waiting' };
    }
    if (gate !== null && isGatePassed(state, gate)) {
      const mode = effectiveGateMode(state, gate);
      const answer = state.resolvedGates.findLast(
        (resolved) =>
          resolved.gate === gate &&
          countsAsAnswer(resolved, mode) &&
          isPassingAnswer(resolved.answer),
      );
      return {
        ...mark,
        status: 'signed',
        signedAt: answer?.at ?? null,
        signedBy: answer?.by ?? null,
        signedVia: answer?.via ?? null,
      };
    }
    if (index === current) return { ...mark, status: state.ended ? 'done' : 'now' };
    // Entered before: a stage the run went back from shows as done too.
    return { ...mark, status: 'done' };
  });
}

/**
 * What the user's pass of the final gate no longer covers, by the CLI's rules, or null when it
 * covers the run (or there is no pass that binds): the changes that make it stale (the final gate
 * waits again; `finalPassChanges`), else the files added since, which no delivery may read
 * until the user passes it again (`addedSincePass`).
 */
export function finalPassNote(state: RunState): string | null {
  const changes = finalPassChanges(state);
  if (changes.length > 0) {
    return `The run changed after your pass: ${changes.join('; ')}. Nothing ships until you pass the final gate again.`;
  }
  const added = addedSincePass(state);
  if (added.length === 0) return null;
  const them = added.length === 1 ? 'it' : 'them';
  return `Added after your pass: ${added.join(', ')}. No delivery can use ${them} until you pass the final gate again.`;
}

/**
 * Who signed a stage off and, when the log says, where: "you, answered on the page".
 */
export function signerText(mark: Pick<StageMark, 'signedBy' | 'signedVia'>): string {
  const who = mark.signedBy === null ? 'nobody' : authorName(mark.signedBy);
  return mark.signedVia === null ? who : `${who}, ${answerChannelText(mark.signedVia)}`;
}

/**
 * Says where a stage is, for the stage list and the details pane.
 */
export function statusText(mark: StageMark): string {
  switch (mark.status) {
    case 'signed':
      return mark.signedAt === null || mark.signedBy === null
        ? 'passed without asking'
        : `signed off ${clockText(mark.signedAt)} by ${signerText(mark)}`;
    case 'waiting':
      return 'waits on you';
    case 'now':
      return 'in progress';
    case 'done':
      return 'done';
    case 'skipped':
      return 'skipped';
    case 'todo':
      return 'not reached';
  }
}

/**
 * What the stage list and the details pane say about one stage, from one mark, so the two never
 * disagree.
 */
export interface StageSummary {
  /**
   * Where the stage is: the class of the stage list row.
   */
  status: StageStatus;
  /**
   * The state in words: the row's tooltip and the details pane's `State`.
   */
  state: string;
  /**
   * The gates opened in the stage, or `none`: the details pane's `Gate`.
   */
  gates: string;
}

/**
 * Summarises one stage mark for the stage list and the details pane.
 */
export function stageSummary(mark: StageMark): StageSummary {
  return {
    status: mark.status,
    state: statusText(mark),
    gates: mark.asked.length === 0 ? 'none' : mark.asked.join(', '),
  };
}

/**
 * Splits the detail text of a gate into one line per item: at each `;` and line break, without
 * empty lines.
 */
export function detailLines(detail: string | null): string[] {
  if (detail === null) return [];
  return detail
    .split(/;|\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/**
 * One answer button of the gate banner.
 */
export interface GateAnswer {
  /**
   * The answer the server records.
   */
  answer: string;
  /**
   * The button text.
   */
  label: string;
  /**
   * True for the answer the page suggests, shown first: the one the A key focuses.
   */
  primary: boolean;
  /**
   * True for `notes`: the button opens a text field first.
   */
  needsNote: boolean;
}

/**
 * The gate the banner shows.
 */
export interface GateView {
  /**
   * The gate name.
   */
  gate: string;
  /**
   * The question.
   */
  title: string;
  /**
   * More detail, one line per item (`detailLines`); empty when the gate has none.
   */
  lines: string[];
  /**
   * When the gate opened.
   */
  at: string;
  /**
   * The answers the gate accepts (`gateAnswers`), the suggested one first.
   */
  answers: GateAnswer[];
  /**
   * Why the suggested answer is not the gate's first option, in one line, or null.
   */
  advice: string | null;
  /**
   * How many more gates wait after this one.
   */
  more: number;
}

/**
 * The button text of `accept-not-run`: ship although some checks did not run.
 */
export const ACCEPT_LABEL = 'Accept missing checks';

function answerLabel(answer: string): string {
  if (answer === NOTES) return 'Notes';
  if (answer === REJECT) return 'Reject';
  if (answer === ACCEPT_NOT_RUN) return ACCEPT_LABEL;
  return answer.charAt(0).toUpperCase() + answer.slice(1);
}

/*
 * The number of checks that did not run and are all that block delivery, when the open gate can
 * accept them (`accept-not-run` at the final gate); else 0. Then approve alone passes the gate
 * but leaves delivery blocked, and accepting them is the answer that lets the run ship. With a
 * failed check, no answer ships, so the gate keeps its own order.
 */
function acceptableNotRun(state: RunState, open: OpenGate): number {
  if (open.gate !== 'final' || !allowedAnswers(open).includes(ACCEPT_NOT_RUN)) return 0;
  const blockers = deliveryBlockers(state);
  return blockers.some((check) => check.verdict !== 'not_run') ? 0 : blockers.length;
}

/**
 * One button per answer an open gate accepts (`allowedAnswers`): the gate bar and the gate in the
 * centre show the same answers. The first is the suggested one (primary): the gate's first
 * option, or "Accept missing checks" when approving alone would leave delivery blocked.
 */
export function gateAnswers(state: RunState, open: OpenGate): GateAnswer[] {
  const answers = allowedAnswers(open);
  const ordered =
    acceptableNotRun(state, open) > 0
      ? [ACCEPT_NOT_RUN, ...answers.filter((answer) => answer !== ACCEPT_NOT_RUN)]
      : answers;
  return ordered.map((answer, index) => ({
    answer,
    label: answerLabel(answer),
    primary: index === 0,
    needsNote: answer === NOTES,
  }));
}

/**
 * Why `gateAnswers` suggests "Accept missing checks" over the gate's first option, in one line,
 * or null when it does not.
 */
export function gateAdvice(state: RunState, open: OpenGate): string | null {
  const count = acceptableNotRun(state, open);
  if (count === 0) return null;
  const checks = count === 1 ? '1 check did not run' : `${count} checks did not run`;
  return `${checks}: approve alone keeps delivery blocked; “${ACCEPT_LABEL}” lets it ship.`;
}

/**
 * The gate the banner shows: the oldest open gate, with one button per answer it accepts. Null
 * when no gate is open.
 */
export function gateView(state: RunState): GateView | null {
  const [open, ...rest] = state.openGates;
  if (open === undefined) return null;
  return {
    gate: open.gate,
    title: open.title,
    lines: detailLines(open.detail ?? null),
    at: open.at,
    answers: gateAnswers(state, open),
    advice: gateAdvice(state, open),
    more: rest.length,
  };
}

/**
 * The events of one run, oldest first.
 */
export function runEvents(events: readonly StudioEvent[], run: string): StudioEvent[] {
  return events.filter((event) => event.run === run);
}

/**
 * The "since you last looked" count.
 */
export interface SinceView {
  /**
   * The number of run events after the last one the user saw.
   */
  count: number;
  /**
   * Who wrote the newest event, or null when the run has no events.
   */
  lastBy: Author | null;
  /**
   * When the newest event was written, or null.
   */
  lastAt: string | null;
}

/**
 * Counts the events of a run after the one the user last saw. With no record yet, the user has
 * seen nothing to compare against, so the count is 0 (the page then records the newest event).
 */
export function sinceView(events: readonly StudioEvent[], seenId: string | null): SinceView {
  const last = events.at(-1);
  const head = { lastBy: last?.by ?? null, lastAt: last?.at ?? null };
  if (seenId === null) return { count: 0, ...head };
  const seen = events.findIndex((event) => event.id === seenId);
  return { count: events.length - (seen + 1), ...head };
}

/**
 * The localStorage key of the last event the user saw in one run of one project (keyed by the
 * project folder, so two projects with the same name stay apart).
 */
export function seenKey(project: string, run: string): string {
  return `mycs:seen:${project}:${run}`;
}

/**
 * The run at a scrubber position: the state after the first `position` events of the run, or the
 * live state when `position` is null.
 */
export function replayState(events: readonly StudioEvent[], position: number | null): RunState {
  return position === null ? fold(events) : stateAt(events, position);
}

/**
 * The scrubber position after a step of `delta` events, or null for live (the last event).
 * Positions run from 1 (the first event) to the number of events.
 */
export function stepPosition(total: number, position: number | null, delta: number): number | null {
  if (total === 0) return null;
  const next = Math.max(1, Math.min(total, (position ?? total) + delta));
  return next === total ? null : next;
}

/**
 * The smallest scrubber position whose run state has more than `line` feed lines: the position
 * that shows feed line `line` (0-based) as the newest. Null when the run never has that line. The
 * feed only grows, so this is a binary search over positions.
 */
export function positionOfFeedLine(events: readonly StudioEvent[], line: number): number | null {
  if (fold(events).feed.length <= line) return null;
  let low = 1;
  let high = events.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (stateAt(events, middle).feed.length > line) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * The tone of an author: the user, the agent, the studio.
 */
export function authorTone(by: Author): Tone {
  if (by === 'user') return 'info';
  if (by === 'agent') return 'decide';
  return 'ok';
}

/**
 * The name of an author as the page writes it.
 */
export function authorName(by: Author): string {
  return by === 'user' ? 'you' : by;
}

/**
 * The centre mode: a document of composed blocks, or a media board.
 */
export type CentreMode = 'document' | 'media';

/**
 * The centre mode a stage opens in: media for production, post and review rounds (W3 to W5),
 * where the takes are judged; a document for the rest.
 */
export function defaultMode(stage: Stage): CentreMode {
  return stage === 'W3' || stage === 'W4' || stage === 'W5' ? 'media' : 'document';
}

/**
 * The time of an ISO timestamp as HH:MM in the viewer's time zone.
 */
export function clockText(at: string): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

/**
 * The time of an ISO timestamp as HH:MM, with its day before it when that is not today.
 */
export function dayClockText(at: string, now = Date.now()): string {
  const day = (time: string | number) =>
    new Date(time).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const clock = clockText(at);
  if (day(at) === day(now)) return clock;
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  const short = new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `${sameYear ? short : day(at)} ${clock}`;
}

/**
 * The newest feed line of a run state, or null before any.
 */
export function latestLine(state: RunState): FeedItem | null {
  return state.feed.at(-1) ?? null;
}
