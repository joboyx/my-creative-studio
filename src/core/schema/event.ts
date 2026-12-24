import { z } from 'zod';
import { craftNoteId } from './craft.js';
import { assetId, checkId, eventId, lessonId, noteId, workId } from './ids.js';

/**
 * The run format version. Every event and asset line carries it as `v`.
 */
export const FORMAT_VERSION = 1;

/**
 * Who wrote an event: the agent, the user, or the studio itself (the CLI or the server, for
 * example a tool result).
 */
export const author = z.enum(['agent', 'user', 'studio']);

/**
 * The production stages W0 (brief) to W7 (wrap).
 */
export const stage = z.enum(['W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7']);

/**
 * The job sizes. A size picks the stages a run goes through.
 */
export const size = z.enum(['quick', 'standard', 'full']);

/**
 * The autonomy presets over the gates.
 */
export const gatePreset = z.enum(['steer', 'checkpoints', 'autopilot']);

/**
 * The mode of one gate: the run waits for the user (`ask`) or goes on (`auto`).
 */
export const gateMode = z.enum(['ask', 'auto']);

/**
 * Where a gate answer was given: on the studio page (`page`), or with `mycs gate resolve`
 * (`cli`), where the agent relays the user's answer or answers a gate in `auto` mode itself.
 */
export const answerChannel = z.enum(['page', 'cli']);

/**
 * The composed block types that the agent writes with `doc.put`.
 */
export const blockType = z.enum([
  'brief',
  'concepts',
  'script',
  'storyboard',
  'look',
  'cast',
  'sound',
  'card',
  'html',
]);

/**
 * The status of an asset in a run.
 */
export const assetStatus = z.enum(['draft', 'picked', 'rejected']);

/**
 * The kind of a check: measured by code, looked at by the working agent, reviewed by an
 * independent reviewer, or judged by the user.
 */
export const checkKind = z.enum(['measured', 'looked', 'reviewed', 'human']);

/**
 * The verdict of a check. A check that did not run is `not_run`, never `pass`.
 */
export const checkVerdict = z.enum(['pass', 'fail', 'not_run']);

/**
 * Who wrote an event.
 */
export type Author = z.infer<typeof author>;

/**
 * A production stage.
 */
export type Stage = z.infer<typeof stage>;

/**
 * A job size.
 */
export type Size = z.infer<typeof size>;

/**
 * An autonomy preset.
 */
export type GatePreset = z.infer<typeof gatePreset>;

/**
 * The mode of one gate.
 */
export type GateMode = z.infer<typeof gateMode>;

/**
 * Where a gate answer was given (`answerChannel`).
 */
export type AnswerChannel = z.infer<typeof answerChannel>;

/**
 * A composed block type.
 */
export type BlockType = z.infer<typeof blockType>;

/**
 * The status of an asset.
 */
export type AssetStatus = z.infer<typeof assetStatus>;

/**
 * The kind of a check.
 */
export type CheckKind = z.infer<typeof checkKind>;

/**
 * The verdict of a check.
 */
export type CheckVerdict = z.infer<typeof checkVerdict>;

/*
 * A gate name in an event. It stays an open string, not the enum of today's gates, for forward
 * compatibility: a newer writer can add a gate within format v1 and an older reader keeps the
 * event. The CLI and the settings accept only the known gates (`GATES` in the rules).
 */
const gateName = z
  .string()
  .min(1)
  .describe(
    'A gate name. Today: brief, concept-and-budget, storyboard, pilot-take, version, final. An open string, so a newer version can add gates within format v1.',
  );

const fraction = z.number().min(0).max(1);
const usd = z.number().nonnegative();

// An earlier delivery that a delivered file replaced, and where the studio moved its file.
const supersededDelivery = z.object({ asset: assetId, path: z.string().min(1) });

/**
 * A craft layer a lesson can be written to: the project (`.my-creative-studio/craft/`) or the
 * studio home (`<home>/craft/`). The shipped notes change only by pull request.
 */
export const craftLayer = z.enum(['project', 'home']);

/**
 * A craft layer a lesson can be written to.
 */
export type CraftLayerName = z.infer<typeof craftLayer>;

/**
 * What a lesson was learned from: a review note of the run, a check of the run (a reviewer
 * finding is a `reviewed` check), or the agent's own finding in the run.
 */
export const lessonSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('note'), note: noteId }),
  z.object({ kind: z.literal('check'), check: checkId }),
  z.object({ kind: z.literal('agent') }),
]);

/**
 * What a lesson was learned from.
 */
export type LessonSource = z.infer<typeof lessonSource>;

/*
 * The process that holds a paid reservation or a piece of work: its process id and a hash of the
 * machine name, so a later command on that machine can tell that it was killed or crashed.
 */
const owner = z.object({ pid: z.number().int().positive(), host: z.string().min(1) }).optional();

/**
 * The process that holds a paid reservation or a piece of work.
 */
export type ProcessOwner = NonNullable<z.infer<typeof owner>>;

/**
 * How a piece of work ended: `done`; `failed`; `dropped`, given up with nothing wrong; or `lost`,
 * its process ended without a word (it was killed or crashed) and the studio closed it.
 */
export const workOutcome = z.enum(['done', 'failed', 'dropped', 'lost']);

/**
 * How a piece of work ended.
 */
export type WorkOutcome = z.infer<typeof workOutcome>;

// What work or a shown result is for: the id of a deliverable or a slot. No plan has to name it.
const part = z.string().min(1).optional();

const partName = z.object({ one: z.string().min(1), many: z.string().min(1) });

/**
 * What the parts of a job are called, for one and for many: `clip`, `clips`.
 */
export type PartName = z.infer<typeof partName>;

/**
 * The `data` schema of each known event type, by type.
 */
export const eventData = {
  'run.start': z.object({
    title: z.string(),
    size,
    budget_usd: usd,
    // Set only in a snapshot without internals: the run has a budget, and `budget_usd` is not it.
    budget_hidden: z.literal(true).optional(),
    gates: gatePreset,
    workflow: z.string().optional(),
    // What the workflow calls one part of the job, and several: clip, clips.
    part_name: partName.optional(),
  }),
  /*
   * `name` and `expect` are the words of the workflow for this step of the job: what it is, and
   * what the user sees from it. `nothing_to_show` is the reason the agent gives when it leaves a
   * step from which nothing can be seen (see `checkNothingShown` in rules/nothing-shown.ts).
   */
  'stage.enter': z.object({
    stage,
    name: z.string().min(1).optional(),
    expect: z.string().min(1).optional(),
    nothing_to_show: z.string().min(1).optional(),
  }),
  'run.pause': z.object({ reason: z.string().optional() }),
  'run.resume': z.object({}),
  'run.stop': z.object({ reason: z.string().optional() }),
  'run.end': z.object({}),
  /*
   * The user's review note opened an ended run again, so the run goes on as it was (its files,
   * versions, picks and answers stay). It follows its `note.add` in the same step; a note from
   * before the end opens the run when `mycs wait` returns it. Only the user causes one, and a
   * stopped run takes none. An optional event within format v1: a reader from before it shows the
   * run as ended.
   */
  'run.reopen': z.object({ note: noteId }),
  // A new budget for the run: a user decision, for example to unblock an over-budget refusal.
  'budget.set': z.object({ usd }),
  warn: z.object({ source: z.string(), message: z.string() }),
  'gate.open': z.object({
    gate: gateName,
    title: z.string(),
    detail: z.string().optional(),
    asset: assetId.optional(),
    options: z.array(z.string()),
  }),
  // `via` is absent on answers written before it was recorded, and on the studio's own `auto` pass.
  'gate.resolve': z.object({
    gate: gateName,
    answer: z.string(),
    note: z.string().optional(),
    via: answerChannel.optional(),
  }),
  // One gate's mode, or a preset over all gates; never both in one event.
  'gates.set': z.union([
    z.object({ gate: gateName, mode: gateMode }).strict(),
    z.object({ preset: gatePreset }).strict(),
  ]),
  'doc.put': z.object({
    block: blockType,
    id: z.string().min(1),
    title: z.string().optional(),
    body: z.unknown(),
  }),
  say: z.object({ text: z.string(), why: z.string().optional() }),
  // The promise fixed at W1. A later lock with any different field is a swap.
  'promise.lock': z.object({
    provider: z.string().min(1),
    model: z.string().min(1),
    length_s: z.number().positive(),
    format: z.string().min(1),
    motion: z.string().min(1),
  }),
  /*
   * `slot` is the shot or output the take is for; the takes of one slot are compared. `deliver`
   * marks the final file of a deliverable for a platform (`deliver/<platform>/<deliverable>`),
   * which ships, so its checks block delivery. `deliver.platforms` lists the presets one file
   * serves when it serves more than one; `platform` is then their folder (`reels+shorts+tiktok`).
   * An optional field within format v1: a reader from before it sees the folder as the platform.
   */
  /*
   * `hash` is the SHA-256 of the file as recorded (`sha256:<hex>`). It is in the log as well as
   * in `assets.jsonl`, so a rewritten record does not match the log. The first `asset.add` of an
   * asset holds it; a later one (`asset slot`) has none. Logs from before it have none either.
   */
  'asset.add': z.object({
    asset: assetId,
    slot: z.string().min(1).optional(),
    deliver: z
      .object({
        platform: z.string().min(1),
        deliverable: z.string().min(1),
        platforms: z.array(z.string().min(1)).min(2).optional(),
      })
      .optional(),
    hash: z
      .string()
      .regex(/^sha256:[0-9a-f]{64}$/)
      .optional(),
    /*
     * The SHA-256 of the preview the page plays in place of the file (a ProRes intermediate's
     * H.264 copy), when the asset has one.
     */
    preview_hash: z
      .string()
      .regex(/^sha256:[0-9a-f]{64}$/)
      .optional(),
    /*
     * On a delivered file that replaces earlier deliveries of the same deliverable (a later
     * version the user passed at the final gate): for each, the asset of that earlier delivery
     * and the path the studio moved its file to (`deliver/superseded/<deliverable>.<asset><ext>`).
     * One file can replace several, as one file for `reels,shorts` replaces a file for `reels`
     * and one for `shorts`. A log from before the list holds one object (legacy form, still
     * read). An optional field within format v1: a reader from before it shows both deliveries.
     */
    supersedes: z.union([z.array(supersededDelivery).min(1), supersededDelivery]).optional(),
  }),
  'asset.status': z.object({ asset: assetId, status: assetStatus }),
  'version.add': z.object({
    deliverable: z.string().min(1),
    version: z.number().int().positive(),
    asset: assetId,
  }),
  check: z.object({
    id: checkId,
    asset: assetId.optional(),
    kind: checkKind,
    name: z.string(),
    metric: z.string().optional(),
    value: z.union([z.number(), z.string()]).optional(),
    threshold: z.union([z.number(), z.string()]).optional(),
    verdict: checkVerdict,
    evidence: z.string().optional(),
  }),
  /*
   * `capability` names what a paid tool call makes (`video.generate`). `owner` marks a
   * reservation that a running tool holds: its process id and a hash of the machine name, so a
   * later command can tell a reservation whose process died (killed or crashed) from one in
   * flight. A reservation the agent makes with `mycs spend reserve` has no owner.
   */
  'spend.reserve': z.object({
    call: z.string().min(1),
    provider: z.string(),
    model: z.string().optional(),
    capability: z.string().min(1).optional(),
    owner,
    usd,
  }),
  /*
   * `basis` says where the amount comes from: the provider's reported cost, the cost model of
   * `data/models.json` applied to what was made, or the reserved worst case when the outcome of
   * the call is unknown (its process died, or the provider took the job and then stopped
   * answering).
   */
  'spend.settle': z.object({
    call: z.string().min(1),
    usd,
    basis: z.enum(['provider', 'cost_model', 'reserved']).optional(),
    reason: z.string().optional(),
  }),
  'spend.release': z.object({ call: z.string().min(1), reason: z.string().optional() }),
  /*
   * A review note from the user, pinned to an asset (a version or a take): a time (`at_s`), a
   * time range (`at_s` to `end_s`), and a region of the frame or image in fractions of its size.
   */
  'note.add': z.object({
    note: noteId,
    asset: assetId.optional(),
    at_s: z.number().nonnegative().optional(),
    end_s: z.number().nonnegative().optional(),
    region: z.object({ x: fraction, y: fraction, w: fraction, h: fraction }).optional(),
    text: z.string(),
  }),
  /*
   * An answer to a note. `addressed_in` names the version of the same deliverable that resolves
   * the note (`addressed in v2`).
   */
  'note.answer': z.object({
    note: noteId,
    text: z.string(),
    addressed_in: z.number().int().positive().optional(),
  }),
  'share.push': z.object({ target: z.string(), url: z.string().optional() }),
  /*
   * A lesson written to a craft layer (`mycs learn add`): the craft note it joins, the layer
   * (`project` is `.my-creative-studio/craft/`, `home` the studio home's `craft/`), the rule, and
   * what it was learned from: a review note, a check (a reviewer finding is a `reviewed` check),
   * or the agent's own finding in this run.
   */
  'lesson.add': z.object({
    lesson: lessonId,
    note: craftNoteId,
    layer: craftLayer,
    text: z.string().min(1),
    from: lessonSource,
  }),
  // A project lesson moved to the studio home's craft layer (`mycs learn promote`).
  'lesson.promote': z.object({ lesson: lessonId, note: craftNoteId, to: z.literal('home') }),
  /*
   * The user's go to post a delivered file to a platform in their name (the upload add-on, `mycs
   * upload`), with the privacy it is posted at. It comes before the upload, so the log shows the
   * go even when the upload then fails.
   */
  'upload.start': z.object({
    asset: assetId,
    platform: z.string().min(1),
    privacy: z.string().min(1),
  }),
  // The platform took the file: its id for the post and the address where it can be seen.
  'upload.done': z.object({
    asset: assetId,
    platform: z.string().min(1),
    id: z.string().min(1),
    url: z.string().min(1),
  }),
  /*
   * A piece of work starts and ends, so the page can say what is being worked on. The tool runtime
   * writes both for every tool run (`tool`, its plain words in `title`, and the process that holds
   * it in `owner`); `mycs work` writes them for work by hand, which has no owner. They are
   * information: no rule reads them. A log from before them has none.
   */
  'work.start': z.object({
    work: workId,
    tool: z.string().min(1).optional(),
    title: z.string().min(1).optional(),
    part,
    owner,
  }),
  'work.end': z.object({
    work: workId,
    outcome: workOutcome,
    reason: z.string().optional(),
    asset: assetId.optional(),
  }),
  /*
   * An early result worth a look: a file of the run, or a short text. It is no take and no version.
   * One rule reads it: a step that showed something may be left (`checkNothingShown`).
   */
  'output.show': z.union([
    z.object({ asset: assetId, part, title: z.string().min(1).optional() }),
    z.object({ text: z.string().min(1), part, title: z.string().min(1).optional() }),
  ]),
} as const;

/**
 * A known event type.
 */
export type EventType = keyof typeof eventData;

/**
 * Every known event type.
 */
export const EVENT_TYPES = Object.keys(eventData) as EventType[];

/**
 * The envelope fields every event line has, whatever its type.
 */
export const envelope = z.object({
  v: z.literal(FORMAT_VERSION),
  id: eventId,
  at: z.iso.datetime(),
  run: z.string().min(1),
  by: author,
  type: z.string().min(1),
  data: z.unknown(),
});

/**
 * The envelope of an event line.
 */
export type Envelope = z.infer<typeof envelope>;

function knownEventSchema<T extends EventType>(type: T) {
  return envelope.extend({ type: z.literal(type), data: eventData[type] });
}

type KnownEventSchemas = { [T in EventType]: ReturnType<typeof knownEventSchema<T>> };

const knownEventSchemas = Object.fromEntries(
  EVENT_TYPES.map((type) => [type, knownEventSchema(type)]),
) as KnownEventSchemas;

/**
 * One event line of a known type: the envelope and the `data` of that type.
 */
export const knownEvent = z.discriminatedUnion(
  'type',
  Object.values(knownEventSchemas) as [
    KnownEventSchemas[EventType],
    ...KnownEventSchemas[EventType][],
  ],
);

/**
 * An event of a known type.
 */
export type KnownEvent = z.infer<typeof knownEvent>;

/**
 * An event of one known type.
 */
export type EventOf<T extends EventType> = Extract<KnownEvent, { type: T }>;

/**
 * The `data` of one known event type.
 */
export type EventDataOf<T extends EventType> = z.infer<(typeof eventData)[T]>;

/**
 * What a writer gives to `appendEvent` for one event type: the writer adds `v`, `id` and `at`.
 */
export type EventInputOf<T extends EventType> = Pick<EventOf<T>, 'run' | 'by'> & {
  type: T;
  data: EventDataOf<T>;
};

/**
 * What a writer gives to `appendEvent`.
 */
export type EventInput = { [T in EventType]: EventInputOf<T> }[EventType];

/**
 * An event with a valid envelope but a type this version does not know. A newer writer can add
 * types within format v1; an older reader keeps such events and does not fail on them.
 */
export type UnknownEvent = Envelope;

/**
 * An event read from a log: a known event or an unknown one.
 */
export type StudioEvent = KnownEvent | UnknownEvent;

/**
 * Tells whether an event read from a log has a known type. The readers validate the `data` of
 * every known type, so a known type here means valid `data`.
 */
export function isKnownEvent(event: StudioEvent): event is KnownEvent {
  return isEventType(event.type);
}

/**
 * Tells whether a type string names a known event type.
 */
export function isEventType(type: string): type is EventType {
  return Object.hasOwn(eventData, type);
}

/**
 * Returns the schema for one known event type.
 */
export function eventSchemaOf<T extends EventType>(type: T): KnownEventSchemas[T] {
  return knownEventSchemas[type];
}
