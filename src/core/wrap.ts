import { TEST_CERTIFICATE_NOTICE, signedWithTestCertificate } from './c2pa.js';
import { roundUsd, usdText } from './money.js';
import { type PromiseItem, type PromiseState, promiseItems, versionOf } from './review.js';
import { fileRights } from './rights.js';
import { ACCEPT_NOT_RUN, liveChecks } from './rules/delivery.js';
import { isPassingAnswer } from './rules/gates.js';
import {
  type RunState,
  currentDeliveries,
  deliveryFilePath,
  servedPlatforms,
} from './run-state.js';
import type { AssetRecord } from './schema/asset.js';
import type {
  CheckVerdict,
  CraftLayerName,
  LessonSource,
  Size,
  Stage,
  StudioEvent,
} from './schema/event.js';

/**
 * The wrap report of a run (W7): what was promised against what was finished and delivered, the checks, the
 * review rounds, the spend per provider, the time per stage, the tools and the devices and
 * encoders they ran on, the rights of the delivered files, the files, and the lessons. It is a
 * derived view: computed from the run's events and asset records only, so the page, the static
 * file `wrap/<run>.md` and a snapshot all show the same report. Browser-safe: `pure.ts` exports it.
 *
 * @module
 */

/**
 * One delivered file of a promised deliverable.
 */
export interface WrapPromiseFile {
  /**
   * The project path of the file.
   */
  path: string;
  /**
   * The promised platforms it serves; empty when the brief names none.
   */
  platforms: string[];
  /**
   * The measured length of the file, or null when it was not measured.
   */
  delivered_s: number | null;
}

/**
 * One promised deliverable with its platforms, against its finished version and its delivered
 * files: one file can serve several platforms (`deliver.platform --platform tiktok,reels,shorts`).
 */
export interface WrapPromiseItem {
  /**
   * The deliverable: its id in the plan.
   */
  deliverable: string;
  /**
   * Its title in the plan, or the deliverable id when the plan does not name it.
   */
  title: string;
  /**
   * The platforms of the brief it is promised for; empty when the brief names none.
   */
  platforms: string[];
  /**
   * Whether the plan names the deliverable; false for a legacy plan of shots (see `promiseItems`).
   */
  planned: boolean;
  /**
   * The planned length in seconds, or null when the plan gives none.
   */
  promised_s: number | null;
  /**
   * The current delivered files of the deliverable for its platforms, each once.
   */
  files: WrapPromiseFile[];
  /**
   * How far it came: `delivered` with a file for at least one platform, `finished` with a version
   * that is not rejected and no platform file, else `missing`.
   */
  state: PromiseState;
  /**
   * The number of its finished version, or null when it has none.
   */
  version: number | null;
  /**
   * The measured length of its finished version, or null when it was not measured.
   */
  finished_s: number | null;
  /**
   * The promised platforms no file was exported for.
   */
  not_exported: string[];
}

/**
 * The reviewer's work, read from the `reviewed` checks of the run.
 */
export interface ReviewerWork {
  /**
   * The review rounds: the most versions (or takes) of one deliverable (or slot) that got a
   * `reviewed` check. A version that a finding sent back and its fix reviewed again are two
   * rounds.
   */
  rounds: number;
  /**
   * The `reviewed` checks that failed at some point: the reviewer's findings.
   */
  findings: number;
  /**
   * The findings fixed later: the check passes now, or a later version passes it.
   */
  fixed: number;
}

/**
 * The spend of one provider in the run.
 */
export interface WrapProvider {
  /**
   * The provider, or `unknown` for a call settled with no reservation.
   */
  provider: string;
  /**
   * The paid calls.
   */
  calls: number;
  /**
   * The sum of the reservations (the worst cases) in US dollars.
   */
  reserved_usd: number;
  /**
   * The sum of the settled amounts in US dollars.
   */
  settled_usd: number;
  /**
   * The calls released without a charge.
   */
  released: number;
}

/**
 * The time of one stage: from its `stage.enter` to the next one, or to the end of the run.
 */
export interface WrapStage {
  /**
   * The stage.
   */
  stage: Stage;
  /**
   * When the run entered it.
   */
  entered_at: string;
  /**
   * The seconds spent in it, or null while the run is still in it.
   */
  seconds: number | null;
}

/**
 * One tool of the run: how many assets it made and what it ran on.
 */
export interface WrapTool {
  /**
   * The tool id (`video.cut`), or `asset.add` for files brought in.
   */
  tool: string;
  /**
   * The assets it made in the run.
   */
  assets: number;
  /**
   * The video encoders it used (`h264_videotoolbox`, `libx264`).
   */
  encoders: string[];
  /**
   * The devices its models ran on (`mps`, `cuda`, `cpu`).
   */
  devices: string[];
  /**
   * The model backends (`mlx-whisper`).
   */
  backends: string[];
  /**
   * The paid models it called.
   */
  models: string[];
}

/**
 * One delivered file.
 */
export interface WrapFile {
  /**
   * The deliverable.
   */
  deliverable: string;
  /**
   * The `deliver/` folder: the platform preset, the presets of `platforms` joined with `+`, or
   * the folder of a file with no preset.
   */
  platform: string;
  /**
   * The platform presets the file serves (`platform` alone for a file of one preset or folder).
   */
  platforms: string[];
  /**
   * The project path of the file (`deliver/<platform>/<deliverable><ext>`, or its path under
   * `deliver/superseded/` when a later delivery replaced it).
   */
  path: string;
  /**
   * The asset of the later delivery that replaced it, or null while it is part of the delivered
   * set.
   */
  superseded_by: string | null;
  /**
   * The asset id.
   */
  asset: string;
  /**
   * The media type, or null when its record is missing.
   */
  type: AssetRecord['type'] | null;
  /**
   * The licence its media sources give it, read as the rights log reads them (`fileRights`), or
   * null when its record is missing.
   */
  licence: string | null;
  /**
   * True when AI made it or any file it was made from.
   */
  ai_made: boolean;
  /**
   * Its checks per latest verdict.
   */
  checks: Record<CheckVerdict, number>;
}

/**
 * A lesson the wrap proposes: something that went wrong or that the user asked for, for the
 * agent to write as a rule with `mycs learn add`.
 */
export interface ProposedLesson {
  /**
   * What it would be learned from; `mycs learn add --from-note` or `--from-check` takes its id.
   */
  from: Exclude<LessonSource, { kind: 'agent' }>;
  /**
   * What happened, in the words of the records.
   */
  about: string;
}

/**
 * A lesson written in the run.
 */
export interface WrapLesson {
  /**
   * The lesson id.
   */
  lesson: string;
  /**
   * The craft note it joins.
   */
  note: string;
  /**
   * The layer it was written to.
   */
  layer: CraftLayerName;
  /**
   * The rule.
   */
  text: string;
  /**
   * True after the user moved it to the studio home.
   */
  promoted: boolean;
}

/**
 * The wrap report of one run.
 */
export interface WrapReport {
  /**
   * The run id.
   */
  run: string;
  /**
   * The run title.
   */
  title: string | null;
  /**
   * The workflow, or null.
   */
  workflow: string | null;
  /**
   * The job size.
   */
  size: Size | null;
  /**
   * `ended` after `mycs end`, `stopped` after `mycs stop`, else `open`.
   */
  state: 'ended' | 'stopped' | 'open';
  /**
   * When the run started.
   */
  started_at: string | null;
  /**
   * When the run ended or stopped, or null while it is open.
   */
  ended_at: string | null;
  /**
   * The seconds from start to end, without the time it was ended before a note opened it again, or
   * null while it is open.
   */
  seconds: number | null;
  /**
   * The promise locked at W1 and the plan approved at the storyboard gate, against what was made:
   * one item per deliverable with its platforms. `items` is empty when no plan was approved.
   * `finished`, `delivered` and `missing` count deliverables, and a delivered one is finished too:
   * `finished` and `missing` add up to all of them.
   */
  promise: {
    locked: {
      provider: string;
      model: string;
      length_s: number;
      format: string;
      motion: string;
    } | null;
    swaps: number;
    planned: boolean;
    items: WrapPromiseItem[];
    finished: number;
    delivered: number;
    missing: number;
  };
  /**
   * The checks per latest verdict, the checks that failed on the way and were fixed (passed
   * when recorded again, or on a later version of the same deliverable), and whether the user
   * accepted checks that did not run. `information_only` holds the part of each count that
   * blocks nothing: checks on an asset that does not ship (a source, a transcript that is not
   * picked) or that was rejected.
   */
  checks: Record<CheckVerdict, number> & {
    information_only: Record<CheckVerdict, number>;
    fixed: number;
    accepted_not_run: boolean;
  };
  /**
   * The review rounds at the final gate (each answer that sends it back with notes or a reject
   * ends one, and so does the answer that passes it; an `accept-not-run` right after an approve
   * is the same round), the notes and their answers, the versions per deliverable, and the
   * reviewer's work recorded as `reviewed` checks (`reviewerWork`).
   */
  review: {
    rounds: number;
    notes: number;
    answered: number;
    addressed: number;
    versions: Record<string, number>;
    reviewer: ReviewerWork;
  };
  /**
   * The spend: the budget, the reserved worst cases and the settled amounts, in total and per
   * provider; `open_usd` is what is still reserved and not settled. Null in a snapshot that
   * leaves the costs out.
   */
  spend: {
    budget_usd: number | null;
    reserved_usd: number;
    settled_usd: number;
    open_usd: number;
    providers: WrapProvider[];
  } | null;
  /**
   * The time per stage, in the order the run entered them.
   */
  stages: WrapStage[];
  /**
   * The tools the run used, by tool id.
   */
  tools: WrapTool[];
  /**
   * The rights of the delivered files: how many, how many AI-made, how many carry a C2PA label
   * signed with c2patool's test certificate, their licences, and the people and sources they
   * name.
   */
  rights: {
    files: number;
    ai_made: number;
    c2pa_test_signed: number;
    licences: { licence: string; files: number }[];
    people: string[];
    sources: string[];
  };
  /**
   * The delivered files.
   */
  delivered: WrapFile[];
  /**
   * The lessons written in the run, and the ones the wrap proposes from its records.
   */
  lessons: { recorded: WrapLesson[]; proposed: ProposedLesson[] };
}

/**
 * What `wrapReport` reads.
 */
export interface WrapInput {
  /**
   * The state of the run.
   */
  state: RunState;
  /**
   * The events of the run, oldest first (events of other runs are skipped).
   */
  events: readonly StudioEvent[];
  /**
   * The asset records of the project, as the rights read them (`readRightsRecords` in Node), so
   * the licences match the rights log.
   */
  assets: readonly AssetRecord[];
}

/**
 * A time the run was ended before a note of the user opened it again, in milliseconds.
 */
interface ClosedSpan {
  from: number;
  to: number;
}

function closedSpans(events: readonly StudioEvent[]): ClosedSpan[] {
  const spans: ClosedSpan[] = [];
  let from: number | null = null;
  for (const event of events) {
    if (event.type === 'run.end') from ??= Date.parse(event.at);
    if (event.type === 'run.reopen' && event.by !== 'agent' && from !== null) {
      spans.push({ from, to: Date.parse(event.at) });
      from = null;
    }
  }
  return spans;
}

/*
 * The seconds from one time to another in which the run was open.
 */
function seconds(from: string, to: string, closed: readonly ClosedSpan[]): number {
  const start = Date.parse(from);
  const end = Date.parse(to);
  const away = closed.reduce(
    (sum, span) => sum + Math.max(0, Math.min(end, span.to) - Math.max(start, span.from)),
    0,
  );
  return Math.round((end - start - away) / 100) / 10;
}

function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

function stringSetting(record: AssetRecord, key: string): string | null {
  const value = record.made.settings?.[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

function stagesOf(events: readonly StudioEvent[], closedAt: string | null): WrapStage[] {
  const entered = events.flatMap((event) =>
    event.type === 'stage.enter'
      ? [{ stage: (event.data as { stage: Stage }).stage, at: event.at }]
      : [],
  );
  const closed = closedSpans(events);
  return entered.map((entry, index) => {
    const next = entered[index + 1]?.at ?? closedAt;
    return {
      stage: entry.stage,
      entered_at: entry.at,
      seconds: next === null ? null : seconds(entry.at, next, closed),
    };
  });
}

function toolsOf(state: RunState, byId: Map<string, AssetRecord>): WrapTool[] {
  const tools = new Map<string, AssetRecord[]>();
  for (const id of Object.keys(state.assets)) {
    const record = byId.get(id);
    if (record === undefined) continue;
    tools.set(record.made.tool, [...(tools.get(record.made.tool) ?? []), record]);
  }
  return [...tools.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([tool, records]) => ({
      tool,
      assets: records.length,
      encoders: sorted(records.flatMap((record) => stringSetting(record, 'encoder') ?? [])),
      devices: sorted(records.flatMap((record) => stringSetting(record, 'device') ?? [])),
      backends: sorted(records.flatMap((record) => stringSetting(record, 'backend') ?? [])),
      models: sorted(records.flatMap((record) => record.made.model ?? [])),
    }));
}

function spendOf(state: RunState): WrapReport['spend'] {
  const providers = new Map<string, WrapProvider>();
  for (const call of Object.values(state.spend.byCall)) {
    const name = call.provider ?? 'unknown';
    const entry = providers.get(name) ?? {
      provider: name,
      calls: 0,
      reserved_usd: 0,
      settled_usd: 0,
      released: 0,
    };
    entry.calls += 1;
    entry.reserved_usd = roundUsd(entry.reserved_usd + call.reservedUsd);
    entry.settled_usd = roundUsd(entry.settled_usd + (call.settledUsd ?? 0));
    if (call.state === 'released') entry.released += 1;
    providers.set(name, entry);
  }
  const list = [...providers.values()].sort((a, b) => a.provider.localeCompare(b.provider));
  return {
    budget_usd: state.budgetUsd,
    reserved_usd: roundUsd(list.reduce((sum, entry) => sum + entry.reserved_usd, 0)),
    settled_usd: state.spend.settledUsd,
    open_usd: state.spend.reservedUsd,
    providers: list,
  };
}

// The checks per latest verdict that block nothing: the ones `liveChecks` leaves out.
function informationOnly(state: RunState): Record<CheckVerdict, number> {
  const live = new Set(liveChecks(state).map((check) => check.id));
  const counts: Record<CheckVerdict, number> = { pass: 0, fail: 0, not_run: 0 };
  for (const check of Object.values(state.checks)) {
    if (!live.has(check.id)) counts[check.verdict] += 1;
  }
  return counts;
}

function countVerdicts(state: RunState, asset: string): Record<CheckVerdict, number> {
  const counts: Record<CheckVerdict, number> = { pass: 0, fail: 0, not_run: 0 };
  for (const check of Object.values(state.checks)) {
    if (check.asset === asset) counts[check.verdict] += 1;
  }
  return counts;
}

/*
 * The checks that failed at some point, by id, with the text of their first failure.
 */
function failures(events: readonly StudioEvent[]): Map<string, string> {
  const failed = new Map<string, string>();
  for (const event of events) {
    if (event.type !== 'check') continue;
    const data = event.data as { id: string; name: string; verdict: string; evidence?: string };
    if (data.verdict !== 'fail' || failed.has(data.id)) continue;
    failed.set(data.id, data.evidence === undefined ? data.name : `${data.name}: ${data.evidence}`);
  }
  return failed;
}

/*
 * The ids of the checks that failed and were fixed: the same check passes now (recorded again
 * under its id), or a later version of the same deliverable passes a check of the same kind and
 * name, as the version check diff of the page shows it (`checkDiff`).
 */
function fixedChecks(state: RunState, failed: Map<string, string>): Set<string> {
  const checks = Object.values(state.checks);
  const passes = (asset: string, kind: string, name: string) =>
    checks.some(
      (check) =>
        check.asset === asset &&
        check.kind === kind &&
        check.name === name &&
        check.verdict === 'pass',
    );
  const fixed = new Set<string>();
  for (const id of failed.keys()) {
    const check = state.checks[id];
    if (check === undefined) continue;
    if (check.verdict === 'pass') {
      fixed.add(id);
      continue;
    }
    for (const versions of Object.values(state.versions)) {
      const at = versions.findIndex((entry) => entry.asset === check.asset);
      if (at === -1) continue;
      if (versions.slice(at + 1).some((entry) => passes(entry.asset, check.kind, check.name))) {
        fixed.add(id);
      }
    }
  }
  return fixed;
}

/*
 * The review rounds at the final gate. A round ends at each answer that sends the gate back
 * (`notes`, `reject`) and at the first answer that passes it after such an answer or at the
 * start; a passing answer right after another (`accept-not-run` after `approve`) is the same
 * round.
 */
function reviewRounds(state: RunState): number {
  let rounds = 0;
  let passed = false;
  for (const gate of state.resolvedGates) {
    if (gate.gate !== 'final') continue;
    if (!isPassingAnswer(gate.answer)) {
      rounds += 1;
      passed = false;
    } else if (!passed) {
      rounds += 1;
      passed = true;
    }
  }
  return rounds;
}

/*
 * The reviewer's work from the `reviewed` checks (see `ReviewerWork`). A reviewed asset counts
 * for the deliverable it is a version of, or the slot it is a take of, else for itself.
 */
function reviewerWork(
  state: RunState,
  events: readonly StudioEvent[],
  failed: Map<string, string>,
  fixed: Set<string>,
): ReviewerWork {
  const groupOf = (asset: string): string => {
    const version = versionOf(state, asset);
    if (version !== null) return `deliverable:${version.deliverable}`;
    const slot = Object.entries(state.slots).find(([, takes]) => takes.includes(asset));
    return slot === undefined ? `asset:${asset}` : `slot:${slot[0]}`;
  };
  const reviewed = new Map<string, Set<string>>();
  const findings = new Set<string>();
  for (const event of events) {
    if (event.type !== 'check') continue;
    const data = event.data as { id: string; kind: string; verdict: string; asset?: string };
    // A reviewer check that did not run is no review.
    if (data.kind !== 'reviewed' || data.verdict === 'not_run') continue;
    if (failed.has(data.id)) findings.add(data.id);
    if (data.asset === undefined) continue;
    const group = groupOf(data.asset);
    reviewed.set(group, (reviewed.get(group) ?? new Set()).add(data.asset));
  }
  return {
    rounds: Math.max(0, ...[...reviewed.values()].map((assets) => assets.size)),
    findings: findings.size,
    fixed: [...findings].filter((id) => fixed.has(id)).length,
  };
}

/*
 * The promise items grouped per deliverable: its platforms, and each current file once with the
 * platforms it serves.
 */
function promiseByDeliverable(
  items: readonly PromiseItem[],
  pathOf: (asset: string) => string | null,
): WrapPromiseItem[] {
  const grouped = new Map<string, WrapPromiseItem>();
  for (const item of items) {
    const entry = grouped.get(item.deliverable) ?? {
      deliverable: item.deliverable,
      title: item.title,
      platforms: [],
      planned: item.planned,
      promised_s: item.promisedS,
      files: [],
      state: item.state,
      version: item.finished?.version ?? null,
      finished_s: item.finishedS,
      not_exported: [],
    };
    grouped.set(item.deliverable, entry);
    if (item.platform !== null) entry.platforms.push(item.platform);
    const path = item.delivery === null ? null : pathOf(item.delivery.asset);
    if (path === null) {
      if (item.platform !== null) entry.not_exported.push(item.platform);
      continue;
    }
    entry.state = 'delivered';
    const file = entry.files.find((known) => known.path === path);
    if (file === undefined) {
      entry.files.push({
        path,
        platforms: item.platform === null ? [] : [item.platform],
        delivered_s: item.deliveredS,
      });
    } else if (item.platform !== null) {
      file.platforms.push(item.platform);
    }
  }
  return [...grouped.values()];
}

/**
 * What the plan promised of a deliverable: its length, or why there is none.
 */
export function promisedText(item: Pick<WrapPromiseItem, 'planned' | 'promised_s'>): string {
  if (!item.planned) return 'not in the plan';
  return item.promised_s === null ? 'in the plan' : `${item.promised_s} s`;
}

/**
 * `count` and the noun for it, singular for one: `1 note`, `2 notes`.
 */
function counted(count: number, noun: string, plural = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : plural}`;
}

function proposedLessons(
  state: RunState,
  failed: Map<string, string>,
  fixed: Set<string>,
): ProposedLesson[] {
  const learned = new Set(
    state.lessons.map((lesson) =>
      lesson.from.kind === 'note'
        ? lesson.from.note
        : lesson.from.kind === 'check'
          ? lesson.from.check
          : '',
    ),
  );
  const proposed: ProposedLesson[] = [];
  for (const note of Object.values(state.notes)) {
    if (note.by !== 'user' || learned.has(note.note)) continue;
    const answer = note.answers.at(-1);
    proposed.push({
      from: { kind: 'note', note: note.note },
      about:
        answer === undefined
          ? `review note: ${note.text}`
          : `review note: ${note.text} (answer: ${answer.text})`,
    });
  }
  for (const check of Object.values(state.checks)) {
    if (learned.has(check.id)) continue;
    // A check that did not run found nothing; one that failed at any point did.
    const first = failed.get(check.id);
    if (first === undefined) continue;
    const what = check.kind === 'reviewed' ? 'reviewer finding' : 'check failed';
    proposed.push({
      from: { kind: 'check', check: check.id },
      about: fixed.has(check.id) ? `${what}, fixed later: ${first}` : `${what}: ${first}`,
    });
  }
  return proposed;
}

/**
 * Computes the wrap report of a run from its state, events and the project's asset records.
 */
export function wrapReport(input: WrapInput): WrapReport {
  const { state, assets } = input;
  const run = state.run ?? '';
  const events = input.events.filter((event) => event.run === run);
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const start = events.find((event) => event.type === 'run.start');
  const close = events.findLast((event) => event.type === 'run.end' || event.type === 'run.stop');
  const closedAt = state.ended || state.stopped ? (close?.at ?? null) : null;
  const items = promiseItems(state) ?? [];
  const failed = failures(events);
  const fixed = fixedChecks(state, failed);
  // A delivered file's licence is the one its media sources give it, as the rights log reads it.
  const licenceOf = (record: AssetRecord): string => fileRights(record, byId).licence;
  const delivered = state.deliveries.map((entry): WrapFile => {
    const record = byId.get(entry.asset);
    const ext = record === undefined ? '' : (/\.[^./]+$/.exec(record.path)?.[0] ?? '');
    return {
      deliverable: entry.deliverable,
      platform: entry.platform,
      platforms: servedPlatforms(entry),
      path: deliveryFilePath(entry, ext),
      superseded_by: entry.superseded?.by ?? null,
      asset: entry.asset,
      type: record?.type ?? null,
      licence: record === undefined ? null : licenceOf(record),
      ai_made: record?.rights.ai_made ?? false,
      checks: countVerdicts(state, entry.asset),
    };
  });
  // The rights summary is about what the client gets: the files a later version replaced are out.
  const records = currentDeliveries(state).flatMap((entry) => byId.get(entry.asset) ?? []);
  const licences = new Map<string, number>();
  for (const record of records) {
    const licence = licenceOf(record);
    licences.set(licence, (licences.get(licence) ?? 0) + 1);
  }
  const promised = promiseByDeliverable(
    items,
    (asset) => delivered.find((file) => file.asset === asset)?.path ?? null,
  );
  const notes = Object.values(state.notes);
  const lock = state.promise;
  return {
    run,
    title: state.title,
    workflow: state.workflow,
    size: state.size,
    state: state.ended ? 'ended' : state.stopped ? 'stopped' : 'open',
    started_at: start?.at ?? null,
    ended_at: closedAt,
    seconds:
      start === undefined || closedAt === null
        ? null
        : seconds(start.at, closedAt, closedSpans(events)),
    promise: {
      locked:
        lock === null
          ? null
          : {
              provider: lock.provider,
              model: lock.model,
              length_s: lock.lengthS,
              format: lock.format,
              motion: lock.motion,
            },
      swaps: state.promiseSwaps,
      planned: state.plan !== null,
      items: promised,
      finished: promised.filter((item) => item.state !== 'missing').length,
      delivered: promised.filter((item) => item.state === 'delivered').length,
      missing: promised.filter((item) => item.state === 'missing').length,
    },
    checks: {
      ...state.checkCounts,
      information_only: informationOnly(state),
      fixed: fixed.size,
      accepted_not_run: state.resolvedGates.some(
        (gate) => gate.gate === 'final' && gate.answer === ACCEPT_NOT_RUN,
      ),
    },
    review: {
      rounds: reviewRounds(state),
      notes: notes.length,
      answered: notes.filter((note) => note.answers.length > 0).length,
      addressed: notes.filter((note) => note.addressedIn !== undefined).length,
      versions: Object.fromEntries(
        Object.entries(state.versions).map(([deliverable, list]) => [deliverable, list.length]),
      ),
      reviewer: reviewerWork(state, events, failed, fixed),
    },
    spend: spendOf(state),
    stages: stagesOf(events, closedAt),
    tools: toolsOf(state, byId),
    rights: {
      files: records.length,
      ai_made: records.filter((record) => record.rights.ai_made).length,
      c2pa_test_signed: records.filter((record) =>
        signedWithTestCertificate(record.made.settings?.['c2pa']),
      ).length,
      licences: [...licences.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([licence, files]) => ({ licence, files })),
      people: sorted(records.flatMap((record) => record.rights.people)),
      sources: sorted(records.flatMap((record) => record.rights.source ?? [])),
    },
    delivered,
    lessons: {
      recorded: state.lessons.map(({ lesson, note, layer, text, promoted }) => ({
        lesson,
        note,
        layer,
        text,
        promoted,
      })),
      proposed: proposedLessons(state, failed, fixed),
    },
  };
}

/**
 * A duration as `1 h 02 min`, `3 min 05 s`, `42 s`, or `0.4 s` under 10 seconds.
 */
export function durationText(total: number): string {
  if (total < 10) return `${Math.round(total * 10) / 10} s`;
  const whole = Math.round(total);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  if (m > 0) return `${m} min ${String(s).padStart(2, '0')} s`;
  return `${s} s`;
}

// ` (n information only)` after a count, or nothing when none of it is information only.
function informationOnlyText(count: number): string {
  return count === 0 ? '' : ` (${count} information only)`;
}

function cell(text: string): string {
  return text.replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function table(head: string[], rows: string[][]): string[] {
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ];
}

/**
 * The headline of the promise: how many deliverables are finished, how many of them were exported
 * for a platform, and how many are missing when some are.
 */
export function promiseCountsText(promise: WrapReport['promise']): string {
  const { finished, delivered, missing, items } = promise;
  return (
    `${finished} of ${items.length} finished, ${delivered} exported for a platform` +
    (missing === 0 ? '' : `, ${missing} missing`)
  );
}

/**
 * What was made of a promised deliverable as one line: each delivered file with its length, and
 * with its platforms when there is more than one, then the platforms it was not exported for; the
 * finished version and its length when nothing was delivered; `missing` when it has no version.
 */
export function promiseFilesText(item: WrapPromiseItem): string {
  if (item.state === 'missing') return 'missing';
  if (item.files.length === 0) {
    const length = item.finished_s === null ? '' : ` (${item.finished_s} s)`;
    return `finished v${item.version}${length}, not exported for a platform`;
  }
  const files = item.files.map(
    (file) =>
      `${file.path}${file.delivered_s === null ? '' : ` (${file.delivered_s} s)`}` +
      (item.files.length > 1 && file.platforms.length > 0
        ? ` for ${file.platforms.join(', ')}`
        : ''),
  );
  return (
    files.join('; ') +
    (item.not_exported.length === 0 ? '' : `; not exported for ${item.not_exported.join(', ')}`)
  );
}

/**
 * The reviewer's part of the review line, or an empty string when no `reviewed` check was
 * recorded: `4 reviewer rounds with 8 findings (8 fixed)`.
 */
export function reviewerText(reviewer: ReviewerWork): string {
  if (reviewer.rounds === 0) return '';
  return `${counted(reviewer.rounds, 'reviewer round')} with ${counted(reviewer.findings, 'finding')} (${reviewer.fixed} fixed)`;
}

/**
 * The wrap report as a Markdown page: the static file `wrap/<run>.md`.
 */
export function wrapMarkdown(report: WrapReport): string {
  const lines: string[] = [
    `# Wrap: ${report.title ?? report.run}`,
    '',
    `Run ${report.run} · ${report.workflow ?? 'no workflow'} · ${report.size ?? 'no size'} · ${report.state}` +
      (report.seconds === null ? '' : ` · ${durationText(report.seconds)}`),
    '',
    '## Promised and made',
    '',
  ];
  const lock = report.promise.locked;
  if (lock !== null) {
    lines.push(
      `Promise: ${lock.provider}/${lock.model}, ${lock.length_s} s, ${lock.format}, ${lock.motion}` +
        (report.promise.swaps === 0 ? '' : ` (${counted(report.promise.swaps, 'swap')})`),
      '',
    );
  }
  if (!report.promise.planned) {
    lines.push('No plan was approved at the storyboard gate.', '');
  } else {
    lines.push(
      ...table(
        ['Deliverable', 'Platforms', 'Promised', 'Made'],
        report.promise.items.map((item) => [
          item.title,
          item.platforms.length === 0 ? 'any' : item.platforms.join(', '),
          promisedText(item),
          promiseFilesText(item),
        ]),
      ),
      '',
      `${promiseCountsText(report.promise)}.` +
        (report.promise.items.some((item) => !item.planned)
          ? ' The approved plan lists shots and names no deliverables, so these are the files the run delivered.'
          : ''),
      '',
    );
  }
  const { checks, review } = report;
  lines.push(
    '## Checks and review',
    '',
    `Checks: ${checks.pass} pass, ${checks.fail} fail${informationOnlyText(checks.information_only.fail)}, ${checks.not_run} not run${informationOnlyText(checks.information_only.not_run)}; ${checks.fixed} fixed after a failure` +
      (checks.accepted_not_run ? '; the user accepted the checks that did not run.' : '.'),
    '',
    `Review: ${review.reviewer.rounds === 0 ? '' : `${reviewerText(review.reviewer)}; `}${counted(review.rounds, 'final gate round')}, ${counted(review.notes, 'note')} (${review.answered} answered, ${review.addressed} addressed in a later version).` +
      (Object.keys(review.versions).length === 0
        ? ''
        : ` Versions: ${Object.entries(review.versions)
            .map(([deliverable, count]) => `${deliverable} ${count}`)
            .join(', ')}.`),
    '',
    '## Spend',
    '',
  );
  if (report.spend === null) {
    lines.push('Not in this copy.', '');
  } else {
    const spend = report.spend;
    lines.push(
      `Budget ${spend.budget_usd === null ? 'none' : usdText(spend.budget_usd)} · reserved ${usdText(spend.reserved_usd)} · settled ${usdText(spend.settled_usd)}` +
        (spend.open_usd > 0 ? ` · still reserved ${usdText(spend.open_usd)}` : ''),
      '',
    );
    if (spend.providers.length > 0) {
      lines.push(
        ...table(
          ['Provider', 'Calls', 'Reserved', 'Settled', 'Released'],
          spend.providers.map((entry) => [
            entry.provider,
            String(entry.calls),
            usdText(entry.reserved_usd),
            usdText(entry.settled_usd),
            String(entry.released),
          ]),
        ),
        '',
      );
    }
  }
  lines.push('## Time per stage', '');
  lines.push(
    ...(report.stages.length === 0
      ? ['No stage was entered.']
      : table(
          ['Stage', 'Entered', 'Time'],
          report.stages.map((entry) => [
            entry.stage,
            entry.entered_at,
            entry.seconds === null ? 'open' : durationText(entry.seconds),
          ]),
        )),
    '',
    '## Tools, devices and encoders',
    '',
  );
  lines.push(
    ...(report.tools.length === 0
      ? ['No tool made an asset.']
      : table(
          ['Tool', 'Assets', 'Ran on'],
          report.tools.map((tool) => [
            tool.tool,
            String(tool.assets),
            [...tool.encoders, ...tool.devices, ...tool.backends, ...tool.models].join(', ') || '—',
          ]),
        )),
    '',
    '## Rights',
    '',
    `${counted(report.rights.files, 'delivered file')}, ${report.rights.ai_made} AI-made. Licences: ${
      report.rights.licences.map((entry) => `${entry.licence} (${entry.files})`).join(', ') ||
      'none'
    }.` +
      (report.rights.people.length === 0 ? '' : ` People: ${report.rights.people.join(', ')}.`) +
      (report.rights.sources.length === 0 ? '' : ` Sources: ${report.rights.sources.join(', ')}.`) +
      (report.rights.c2pa_test_signed === 0
        ? ''
        : ` ${TEST_CERTIFICATE_NOTICE} (${counted(report.rights.c2pa_test_signed, 'file')}).`),
    '',
    '## Files delivered',
    '',
  );
  lines.push(
    ...(report.delivered.length === 0
      ? ['Nothing was delivered.']
      : table(
          ['File', 'Type', 'Licence', 'AI-made', 'Checks'],
          report.delivered.map((file) => [
            file.superseded_by === null
              ? file.path
              : `~~${file.path}~~ superseded by ${file.superseded_by}, not delivered`,
            file.type ?? 'unknown',
            file.licence ?? 'unknown',
            file.ai_made ? 'yes' : 'no',
            `${file.checks.pass} pass, ${file.checks.fail} fail, ${file.checks.not_run} not run`,
          ]),
        )),
    '',
    '## Lessons',
    '',
  );
  const { recorded, proposed } = report.lessons;
  if (recorded.length === 0 && proposed.length === 0) lines.push('No lessons yet.', '');
  for (const lesson of recorded) {
    const where = lesson.promoted
      ? 'studio home'
      : lesson.layer === 'home'
        ? 'studio home'
        : 'project';
    lines.push(`- ${lesson.text} (${lesson.note}, ${where}, ${lesson.lesson})`);
  }
  if (recorded.length > 0) lines.push('');
  if (proposed.length > 0) {
    lines.push('Proposed from the records (write each as a rule with mycs learn add):', '');
    for (const lesson of proposed) {
      const id = lesson.from.kind === 'note' ? lesson.from.note : lesson.from.check;
      lines.push(`- ${lesson.about} (${id})`);
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
