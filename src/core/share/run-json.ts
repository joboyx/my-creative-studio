import { extname } from 'node:path';
import { playablePath } from '../playable.js';
import type { AssetRecord } from '../schema/asset.js';
import type { EventDataOf, StudioEvent } from '../schema/event.js';
import { fold } from '../projection.js';
import { isFreeRun } from '../rules/gates.js';
import { sourceIds } from '../sources.js';
import { type WrapReport, wrapReport } from '../wrap.js';

/**
 * What a snapshot says about itself in `run.json`: the run it shows, when it was made, and whether
 * the internals (prompts, costs, local file paths) were kept.
 */
export interface SnapshotInfo {
  /**
   * The run id.
   */
  run: string;
  /**
   * When the snapshot was made, as an ISO time.
   */
  at: string;
  /**
   * True when the snapshot keeps prompts, costs and local file paths (`--include-internals`).
   */
  internals: boolean;
  /**
   * The asset ids whose file the snapshot leaves out: the sources the user brought in, unless
   * `--include-sources`, and the motion preview bundles, unless `--include-internals`. The page
   * shows a source without a player, and a motion preview as the render that follows it.
   */
  left_out: string[];
}

/**
 * The tool whose output is a motion preview bundle: code for the live preview on the studio
 * page, which a snapshot leaves out.
 */
export const MOTION_PREVIEW_TOOL = 'motion.preview';

/**
 * The content of a snapshot's `run.json`: the same shape as the page bootstrap of the studio
 * server, for one run, plus `snapshot`. The page reads it in snapshot mode.
 */
export interface RunJson {
  /**
   * The project name, and a key in place of the local folder path.
   */
  project: { name: string; dir: string };
  /**
   * The events of the run, oldest first.
   */
  events: StudioEvent[];
  /**
   * The asset records the run uses, with each path pointing at the snapshot's media copy.
   */
  assets: AssetRecord[];
  /**
   * The page layout of the run's workflow.
   */
  workflows: Record<string, { layout?: string }>;
  /**
   * The studio version that made the snapshot.
   */
  version: string;
  /**
   * What the snapshot is.
   */
  snapshot: SnapshotInfo;
  /**
   * The wrap report of the run, computed from the full logs when the snapshot was made (the
   * tools' settings that a snapshot leaves out still name their encoders and devices here).
   * Without internals it has no spend and no local path.
   */
  wrap: WrapReport;
}

/**
 * One media file of a snapshot: the asset's file in the project and its place in the snapshot.
 */
export interface SnapshotMedia {
  /**
   * The asset id.
   */
  asset: string;
  /**
   * The file path relative to the project folder, as the asset record names it.
   */
  source: string;
  /**
   * The path in the snapshot: `media/<sha256 hex><extension>`, so one content uploads once.
   */
  path: string;
}

/**
 * What `buildRunJson` needs.
 */
export interface RunJsonInput {
  /**
   * Every event of the project.
   */
  events: readonly StudioEvent[];
  /**
   * Every asset record of the project.
   */
  assets: readonly AssetRecord[];
  /**
   * The run to show.
   */
  run: string;
  /**
   * The project folder name.
   */
  projectName: string;
  /**
   * Keep prompts, costs and local file paths.
   */
  internals: boolean;
  /**
   * Ship the files of the sources too (`--include-sources`).
   */
  includeSources: boolean;
  /**
   * Local folders whose paths are taken out of every text when the internals are left out: the
   * project folder and the studio home.
   */
  localDirs: readonly string[];
  /**
   * The page layout of each workflow, by name.
   */
  workflows: Record<string, { layout?: string }>;
  /**
   * The studio version.
   */
  version: string;
  /**
   * The time of the snapshot, as an ISO time.
   */
  at: string;
}

/*
 * Event types left out of a snapshot without internals: spend is cost, a budget is cost, and a
 * share push is the studio's own plumbing.
 */
const COST_TYPES = new Set(['spend.reserve', 'spend.settle', 'spend.release', 'budget.set']);

/**
 * The text that stands in for a local file path in a snapshot without internals.
 */
export const PATH_MARK = '[local path]';

/*
 * An absolute local path: a Windows drive path, a home-relative path, or a POSIX path under one of
 * the folders that hold user or machine files. A project-relative path (`assets/video/a.mp4`)
 * names nothing on the machine and stays.
 */
const LOCAL_PATH =
  /(?:\b[A-Za-z]:\\|~\/|\/(?:Users|home|private|tmp|var|Volumes|mnt|opt|srv|root|media|data)\/)[^\s"'`<>()]*/g;

/**
 * Takes the local folders and every absolute local path out of a text.
 */
export function scrubPaths(text: string, localDirs: readonly string[]): string {
  let out = text;
  for (const dir of [...localDirs].sort((a, b) => b.length - a.length)) {
    if (dir !== '') out = out.split(dir).join(PATH_MARK);
  }
  return out.replace(LOCAL_PATH, PATH_MARK);
}

function scrubValue(value: unknown, localDirs: readonly string[]): unknown {
  if (typeof value === 'string') return scrubPaths(value, localDirs);
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, localDirs));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, scrubValue(item, localDirs)]),
    );
  }
  return value;
}

/*
 * The event without its internals: no budget amount, no cost estimate in a concept card, and no
 * local path in any text. The budget field stays (the schema needs it) at 0; the snapshot says
 * the internals are out, so the page hides spend instead of showing $0. A run that is not free
 * says that its budget is hidden, so the page does not read its gates as those of a free run.
 */
function stripEvent(event: StudioEvent, localDirs: readonly string[], free: boolean): StudioEvent {
  let data = event.data;
  if (event.type === 'run.start') {
    data = {
      ...(data as Record<string, unknown>),
      budget_usd: 0,
      ...(free ? {} : { budget_hidden: true }),
    };
  }
  if (event.type === 'doc.put') {
    const put = data as { block: string; body: unknown };
    if (put.block === 'concepts' && typeof put.body === 'object' && put.body !== null) {
      const body = put.body as { concepts?: unknown };
      if (Array.isArray(body.concepts)) {
        const concepts = body.concepts.map((concept: unknown) => {
          if (typeof concept !== 'object' || concept === null) return concept;
          const rest = { ...(concept as Record<string, unknown>) };
          delete rest.cost_usd;
          return rest;
        });
        data = { ...put, body: { ...body, concepts } };
      }
    }
  }
  return { ...event, data: scrubValue(data, localDirs) } as StudioEvent;
}

/*
 * The event with no trace of the process that held it: a process id and a machine hash say
 * nothing to a reader of a snapshot, also when it keeps the internals.
 */
function withoutOwner(event: StudioEvent): StudioEvent {
  if (event.type !== 'work.start' && event.type !== 'spend.reserve') return event;
  const data = { ...(event.data as { owner?: unknown }) };
  delete data.owner;
  return { ...event, data } as StudioEvent;
}

/*
 * The end of a tool's work without its reason: that is the text of an error, which can be the
 * provider's, as in the spend events that a snapshot without internals leaves out. The outcome
 * stays, so the page still says that it failed.
 */
function withoutToolReason(event: StudioEvent, toolWork: ReadonlySet<string>): StudioEvent {
  if (event.type !== 'work.end') return event;
  const data = { ...(event.data as EventDataOf<'work.end'>) };
  if (!toolWork.has(data.work)) return event;
  delete data.reason;
  return { ...event, data } as StudioEvent;
}

/*
 * The record without its internals: no prompt, no tool settings (they can hold paths and prompt
 * text), cost 0 (the page hides it), and no local path in its source.
 */
function stripAsset(record: AssetRecord, localDirs: readonly string[]): AssetRecord {
  const made = { ...record.made };
  delete made.prompt;
  delete made.settings;
  return {
    ...record,
    made,
    cost_usd: 0,
    rights: {
      ...record.rights,
      source: record.rights.source === null ? null : scrubPaths(record.rights.source, localDirs),
      people: record.rights.people.map((person) => scrubPaths(person, localDirs)),
    },
  };
}

/*
 * The ids of the assets a run uses: every asset its events add, and their parents, to any depth.
 */
function runAssetIds(events: readonly StudioEvent[], assets: readonly AssetRecord[]): Set<string> {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const ids = new Set<string>();
  const visit = (id: string) => {
    if (ids.has(id)) return;
    ids.add(id);
    for (const parent of byId.get(id)?.parents ?? []) visit(parent);
  };
  for (const event of events) {
    if (event.type === 'asset.add') visit((event.data as { asset: string }).asset);
  }
  return ids;
}

/**
 * The media path of an asset in a snapshot: its content hash and the extension of the file the
 * page plays (`playablePath`: the H.264 preview of a ProRes intermediate), so a file with the same
 * content is stored and uploaded once.
 */
export function mediaPath(record: AssetRecord): string {
  const ext = extname(playablePath(record)).toLowerCase();
  const preview = playablePath(record) === record.path ? '' : '.preview';
  return `media/${record.hash.slice('sha256:'.length)}${preview}${ext}`;
}

/**
 * Builds the `run.json` of one run and the list of its media files. Without internals it leaves
 * out spend and budget events and share pushes, prompts, tool settings, the errors of tools, costs
 * and local file paths. Work that was under way is always left out, since a copy cannot say that something runs
 * now, and so are the processes. Every asset path points at its media copy (`media/<hash><ext>`).
 */
export function buildRunJson(input: RunJsonInput): { json: RunJson; media: SnapshotMedia[] } {
  const own = input.events.filter((event) => event.run === input.run);
  const state = fold(own);
  const underWay = (event: StudioEvent) =>
    event.type === 'work.start' && (event.data as { work: string }).work in state.work;
  const kept = own
    .filter(
      (event) =>
        event.type !== 'share.push' &&
        !underWay(event) &&
        (input.internals || !COST_TYPES.has(event.type)),
    )
    .map(withoutOwner);
  const free = isFreeRun(state);
  const toolWork = new Set(
    own.flatMap((event) => {
      if (event.type !== 'work.start') return [];
      const { work, tool } = event.data as EventDataOf<'work.start'>;
      return tool === undefined ? [] : [work];
    }),
  );
  const events = input.internals
    ? kept
    : kept.map((event) => stripEvent(withoutToolReason(event, toolWork), input.localDirs, free));
  const ids = runAssetIds(own, input.assets);
  const records = input.assets.filter((asset) => ids.has(asset.id));
  const sources = input.includeSources ? new Set<string>() : sourceIds(own, records);
  // A motion preview bundle (about 1 MB of code) never runs in a snapshot: the page shows the
  // render that follows it. It ships only with the internals, as the agent's own code.
  const previews = input.internals
    ? []
    : records.filter((record) => record.made.tool === MOTION_PREVIEW_TOOL).map(({ id }) => id);
  const leftOut = new Set([...sources, ...previews]);
  const media = records
    .filter((record) => !leftOut.has(record.id))
    .map((record) => ({
      asset: record.id,
      source: playablePath(record),
      path: mediaPath(record),
    }));
  const assets = records.map((record) => {
    const moved = { ...record, path: mediaPath(record) };
    return input.internals ? moved : stripAsset(moved, input.localDirs);
  });
  const full = wrapReport({ state, events: own, assets: input.assets });
  const wrap = input.internals
    ? full
    : (scrubValue({ ...full, spend: null }, input.localDirs) as WrapReport);
  const start = own.find((event) => event.type === 'run.start');
  const workflow = (start?.data as { workflow?: string } | undefined)?.workflow;
  const layout = workflow === undefined ? undefined : input.workflows[workflow];
  return {
    json: {
      project: { name: input.projectName, dir: `snapshot:${input.run}` },
      events,
      assets,
      workflows: workflow === undefined || layout === undefined ? {} : { [workflow]: layout },
      version: input.version,
      snapshot: {
        run: input.run,
        at: input.at,
        internals: input.internals,
        left_out: [...leftOut],
      },
      wrap,
    },
    media,
  };
}
