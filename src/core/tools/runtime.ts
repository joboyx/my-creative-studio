import { constants, copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { z } from 'zod';
import { readAssets, readEvents } from '../log.js';
import { previewPath } from '../playable.js';
import { processOwner } from '../process-owner.js';
import { fold } from '../projection.js';
import { checkToolHold } from '../rules/gate-hold.js';
import { checkStoppedTool } from '../rules/stops.js';
import { deliveredPath, servedPlatforms, supersededPath } from '../run-state.js';
import type { AssetRecord } from '../schema/asset.js';
import { type EventDataOf, eventData } from '../schema/event.js';
import { newAssetId, newCheckId, newWorkId } from '../schema/ids.js';
import { toolEntry } from '../schema/registry.js';
import { redactText } from '../secrets.js';
import { releaseCall, reserveCall, settleCall } from '../spend-calls.js';
import { addVersion } from '../versions.js';
import { closeDeadWork, endToolWork } from '../work.js';
import { type Refused, type WriterContext, refused, writeEvent } from '../writer.js';
import { addAsset, checkIntermediate, derivedRights, findAsset, valid } from './assets.js';
import {
  type ContractCheck,
  PaidCallError,
  type PaidQuote,
  type Tool,
  type ToolContract,
  type ToolQuote,
  type ToolRun,
  type ToolRunInput,
  type ToolRunOutput,
  type ToolValue,
} from './contract.js';
import { workPart } from './work-part.js';

/**
 * One run of a tool: the tool, its inputs and the slot of the output.
 */
export interface ToolRunRequest {
  /**
   * The run the output is added to.
   */
  run: string;
  /**
   * The tool to run.
   */
  tool: Tool;
  /**
   * The inputs that are not assets, by input name.
   */
  values: Record<string, ToolValue>;
  /**
   * The asset inputs, by input name. They become the parents of the output.
   */
  assets: Record<string, AssetRecord>;
  /**
   * The shot or output the new asset is a take for.
   */
  slot?: string;
  /**
   * The part the run works on (a deliverable or a slot), when the rest of the call does not say
   * it (see `workPart`). It is shown on the page and changes nothing about the output.
   */
  part?: string;
  /**
   * Called once a paid call is reserved, before the provider request: the announcement.
   */
  onReserve?: (paid: PaidQuote & { call: string }) => void;
}

/**
 * Runs a tool and records what it made: the output file goes to
 * `assets/<capability>/<asset_id>.<ext>`, then its asset record, one `asset.add` and one `check`
 * event per check of the registry entry are written. A check the tool did not report is recorded as
 * `not_run`. A tool that asks for it also gets its output recorded as the next version of a
 * deliverable, or copied to `deliver/<platform>/` when all its checks pass (otherwise it is
 * recorded, not copied, and the run is refused with `delivery_blocked`). While a gate waits for the
 * user, while the user paused the run, and on a stopped run, only a tool that informs runs
 * (`checkToolHold`, else `gate_open` or `run_paused`; `checkStoppedTool`, else `run_stopped`),
 * checked before the tool starts and again before its first write. What a tool made when the user
 * paused the run meanwhile is kept, as a plain asset that the refusal names. An input whose ProRes
 * file `mycs end` removed is refused with `asset_changed` (`checkIntermediate`). A tool that throws
 * or refuses records no output; the error goes to the caller. A run that got as far as the tool
 * also writes a `work.start` and, however it ends, a `work.end`, so the page can say what is being
 * worked on; a run refused before that writes neither. Returns the tool contract, or a refusal of
 * the tool or the writer.
 */
export async function runTool(
  context: WriterContext,
  request: ToolRunRequest,
): Promise<ToolContract | Refused> {
  const { entry } = request.tool;
  // A stop, the user's pause and a gate that waits hold every tool but the ones that only inform.
  const held = (): Refused | null => {
    const state = fold(readEvents(context.projectDir), request.run);
    const stopped = checkStoppedTool(state, request.run, entry, request.slot);
    if (!stopped.ok) return refused(stopped.code, stopped.message);
    const hold = checkToolHold(state, request.run, entry, request.slot);
    return hold.ok ? null : refused(hold.code, hold.message);
  };
  const before = held();
  if (before !== null) return before;
  for (const record of Object.values(request.assets)) {
    const removed = checkIntermediate(context.projectDir, record);
    if (removed !== null) return refused(removed.code, removed.message);
  }
  closeDeadWork(context);
  const assets = Object.fromEntries(
    Object.entries(request.assets).map(([name, record]) => [
      name,
      { record, file: join(context.projectDir, record.path) },
    ]),
  );
  const base = {
    projectDir: context.projectDir,
    run: request.run,
    values: request.values,
    assets,
    settings: context.settings,
    home: context.home,
  };
  const paid = reservePaid(context, request, base);
  if (paid !== undefined && 'refused' in paid) return paid;
  if (paid !== undefined) request.onReserve?.(paid);
  let work: string;
  try {
    work = startToolWork(context, request);
  } catch (error) {
    // The provider was not asked, so a start that cannot be recorded must free the money again.
    if (paid !== undefined) closeFailedCall(context, request.run, paid, error);
    throw error;
  }
  // Filled in as soon as the output is an asset of the run, so an end after that can name it.
  const made: { asset?: string } = {};
  try {
    const result = await produce(context, request, { base, paid, held, made });
    endToolWork(context, request.run, { work, ...made, ...endOf(result, made.asset) });
    return result;
  } catch (error) {
    const reason = plainOptions(error instanceof Error ? error.message : String(error));
    endToolWork(context, request.run, { work, ...made, outcome: 'failed', reason });
    throw error;
  }
}

/*
 * Records that the tool of a request starts: what it does in plain words, the part it is for and
 * this process. Returns the work id.
 */
function startToolWork(context: WriterContext, request: ToolRunRequest): string {
  const { entry } = request.tool;
  const state = fold(readEvents(context.projectDir), request.run);
  const part = workPart(state, readAssets(context.projectDir), request);
  const work = newWorkId();
  const written = writeEvent(context, {
    run: request.run,
    by: 'studio',
    type: 'work.start',
    data: {
      work,
      tool: entry.id,
      title: entry.doing,
      ...(part === undefined ? {} : { part }),
      owner: processOwner(),
    },
  });
  // Only work by hand is refused, on a stopped run (`checkStoppedRun`).
  if ('refused' in written) throw new Error(written.message);
  return work;
}

/*
 * The refusals that a tool can meet after its start with nothing wrong in its work: it waits for
 * the user or for another step. Each with its reason in words for the user, since the message of a
 * refusal tells the agent which command to run.
 */
const HELD_BACK: Readonly<Record<string, string>> = {
  gate_open: 'a question waits for your answer',
  run_paused: 'the job was paused while this ran, so the file is kept and not used yet',
  run_stopped: 'the job was stopped',
  final_missing: 'it waits for your final approval',
  final_stale: 'something changed after your final approval, so it needs a new one',
  already_delivered: 'a delivered file has this name already',
  delivery_blocked: 'a check or a rejected file holds the delivery back',
};

/*
 * How a tool run that returned ended: a refusal of `HELD_BACK` is dropped work, not failed work.
 * `asset` is what it made: a delivery that is blocked with a file in hand made a bad file.
 */
function endOf(
  result: ToolContract | Refused,
  asset: string | undefined,
): Pick<EventDataOf<'work.end'>, 'outcome' | 'reason'> {
  if (!('refused' in result)) return { outcome: 'done' };
  if (result.code === 'delivery_blocked' && asset !== undefined) {
    return { outcome: 'failed', reason: 'the file it made did not pass its checks' };
  }
  const held = HELD_BACK[result.code];
  if (held !== undefined) return { outcome: 'dropped', reason: held };
  const changed = result.code === 'asset_changed';
  return {
    outcome: 'failed',
    reason: changed ? 'a file changed on disk after it was recorded' : 'a studio rule refused it',
  };
}

/*
 * An error text with the command options as plain words: `--crop-x 2 is not between 0 and 1` reads
 * `crop x 2 is not between 0 and 1`.
 */
function plainOptions(text: string): string {
  return text.replace(/(?<![\w-])--([a-z][a-z0-9-]*)/g, (_, name: string) =>
    name.replaceAll('-', ' '),
  );
}

/*
 * What `runTool` prepared for the run of the tool: its input, the reservation of a paid call, the
 * hold question to ask again before the first write, and where to note the asset it made.
 */
interface Prepared {
  base: RunBase;
  paid: (PaidQuote & { call: string }) | undefined;
  held: () => Refused | null;
  made: { asset?: string };
}

// Starts the tool and records what it made (see `runTool`).
async function produce(
  context: WriterContext,
  request: ToolRunRequest,
  { base, paid, held, made }: Prepared,
): Promise<ToolContract | Refused> {
  const { entry } = request.tool;
  const outDir = mkdtempSync(join(tmpdir(), 'mycs-tool-'));
  try {
    let output: ToolRunOutput | Refused;
    try {
      output = await request.tool.run({ ...base, outDir, ...(paid === undefined ? {} : { paid }) });
    } catch (error) {
      if (paid !== undefined) closeFailedCall(context, request.run, paid, error);
      throw error;
    }
    if ('refused' in output) {
      if (paid !== undefined) releaseCall(context, request.run, paid.call, output.message);
      return output;
    }
    /*
     * The provider made the file, so the money is spent whatever happens next: settle first, so
     * a gate that opened meanwhile or a failed write still leaves the spend log right.
     */
    const spend = paid === undefined ? undefined : settlePaid(context, request.run, paid, output);
    /*
     * A gate can open while a long tool runs, and the user can pause or stop the run. Ask again
     * before anything is written: a refusal now leaves no file in deliver/ or renders/, no record
     * and no event (the output stays in outDir, which is removed below). Two outputs are not
     * thrown away: a paid one, and any that a pause caught, since the user paused the job and did
     * not reject its work. They are recorded with no slot, delivery or version (which the hold
     * covers), and the refusal names the asset and the steps that put it in its place later.
     */
    const after = held();
    if (after !== null && paid === undefined && after.code !== 'run_paused') return after;
    const keepOnly = after !== null;
    const named = (output.parents ?? []).map((id) => {
      const record = findAsset(context.projectDir, id);
      if (record === undefined) throw new Error(`tool ${entry.id} named no asset ${id}`);
      return record;
    });
    const parentRecords = [
      ...new Map([...Object.values(request.assets), ...named].map((r) => [r.id, r])).values(),
    ];
    const parents = parentRecords.map((record) => record.id);
    const assetId = newAssetId();
    /*
     * Every check event is built and checked before the asset is written: a malformed result
     * from the tool throws here and leaves no file, record or event. A check the tool did not
     * report is not_run. The output is always a new asset, so no earlier check shares its id.
     */
    const checkData = entry.checks.map((declared) =>
      valid(eventData.check, `check "${declared.name}" from tool ${entry.id}`, {
        ...(output.checks.find((check) => check.name === declared.name) ?? {
          name: declared.name,
          verdict: 'not_run',
          evidence: `${entry.id} did not report this check`,
        }),
        id: newCheckId(),
        asset: assetId,
        kind: declared.kind,
      }),
    );
    /*
     * Only a file whose checks all pass goes to a platform folder; a failed one is still recorded,
     * so its checks show, but as a plain asset that ships nowhere. The platform copy goes first:
     * a name that is taken fails before anything is recorded.
     */
    const shipping =
      !keepOnly &&
      output.deliver !== undefined &&
      checkData.every((data) => data.verdict === 'pass')
        ? output.deliver
        : undefined;
    const deliver =
      shipping === undefined
        ? undefined
        : {
            platform: shipping.platform,
            deliverable: shipping.deliverable,
            ...(shipping.platforms === undefined ? {} : { platforms: shipping.platforms }),
          };
    const copied =
      shipping === undefined ? undefined : deliverCopy(context.projectDir, output.file, shipping);
    const delivered = copied?.path;
    const supersedes = copied?.supersedes;
    const preview =
      output.preview === undefined
        ? undefined
        : { file: output.preview, path: previewPath(entry.capability, assetId) };
    const { record, added } = addAsset(context, {
      id: assetId,
      run: request.run,
      file: output.file,
      ...(preview === undefined ? {} : { preview: preview.file }),
      capability: entry.capability,
      type: output.type ?? entry.output,
      parents,
      made: {
        tool: entry.id,
        ...output.made,
        settings: {
          ...request.values,
          ...paid?.settings,
          ...output.settings,
          ...(preview === undefined ? {} : { preview: preview.path }),
        },
        deterministic: entry.deterministic,
        ...(paid === undefined ? {} : { call: paid.call }),
      },
      cost_usd: spend?.settled_usd ?? entry.cost_usd,
      rights: output.rights ?? derivedRights(parentRecords, entry.generative),
      ...(request.slot === undefined || keepOnly ? {} : { slot: request.slot }),
      ...(deliver === undefined ? {} : { deliver }),
      ...(supersedes === undefined ? {} : { supersedes }),
    });
    if ('refused' in added) return added;
    made.asset = record.id;
    const checks: ContractCheck[] = [];
    for (const data of checkData) {
      const written = writeEvent(context, { run: request.run, by: 'studio', type: 'check', data });
      if ('refused' in written) return written;
      const { id, kind, name, verdict } = written.event.data;
      checks.push({ id, kind, name, verdict });
    }
    if (after !== null) {
      const what = paid === undefined ? 'output of this tool' : 'paid output of this call';
      const later = placeSteps(record.id, request, output);
      const when = after.code === 'run_paused' ? 'the user resumes the run' : 'the gate passes';
      const steps = later.length === 0 ? '' : `; once ${when}, ${later.join(', then ')}`;
      return refused(
        after.code,
        `${after.message} The ${what} is kept: ${record.id} at ${record.path}, recorded with no slot${steps}.`,
      );
    }
    if (output.deliver !== undefined && deliver === undefined) {
      return undeliveredRefusal(record.id, entry.id, output.file, output.deliver, checks);
    }
    let version: ToolContract['version'];
    if (output.version !== undefined) {
      const next = addVersion(context, {
        run: request.run,
        deliverable: output.version,
        asset: record,
        by: 'studio',
      });
      if ('refused' in next.written) return next.written;
      version = { deliverable: output.version, version: next.version, path: next.path };
    }
    return {
      asset_id: record.id,
      path: record.path,
      type: record.type,
      cost_usd: record.cost_usd,
      parents,
      checks,
      ...(version === undefined ? {} : { version }),
      ...(delivered === undefined ? {} : { delivered }),
      ...(supersedes === undefined ? {} : { superseded: supersedes }),
      ...(spend === undefined ? {} : { spend }),
      ...(output.notices === undefined || output.notices.length === 0
        ? {}
        : { notices: output.notices }),
    };
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

/*
 * The steps that put an output kept without its place (see `produce`) where the call meant it to go.
 * They name the run, since a newer one can start before the hold is over.
 */
function placeSteps(asset: string, request: ToolRunRequest, output: ToolRunOutput): string[] {
  return [
    ...(request.slot === undefined
      ? []
      : [`put it in its slot: mycs asset slot ${asset} ${request.slot} --run ${request.run}`]),
    ...(output.version === undefined
      ? []
      : [
          `record it as a version: mycs version add ${output.version} --asset ${asset} --run ${request.run}`,
        ]),
    ...(output.deliver === undefined
      ? []
      : [`run ${request.tool.entry.id} again to deliver ${output.deliver.deliverable}`]),
  ];
}

type RunBase = Omit<ToolRunInput, 'outDir' | 'paid'>;

/*
 * For a paid tool: quote the call (inputs, key, worst case), then reserve it under the spend
 * rules. Returns undefined for a local tool, the reservation, or the refusal of the rules.
 */
function reservePaid(
  context: WriterContext,
  request: ToolRunRequest,
  base: RunBase,
): (PaidQuote & { call: string }) | Refused | undefined {
  const { entry, quote } = request.tool;
  if (!entry.paid) return undefined;
  if (quote === undefined) throw new Error(`paid tool ${entry.id} has no quote step`);
  const state = fold(readEvents(context.projectDir), request.run);
  const promise = state.promise === null ? null : state.promise;
  const quoted = quote({ ...base, promise });
  const reserved = reserveCall(context, {
    run: request.run,
    provider: quoted.provider,
    model: quoted.model,
    usd: quoted.usd,
    owned: true,
    generation: {
      capability: quoted.capability,
      models: [quoted.modelId, quoted.model],
      promiseCapability: quoted.promiseCapability,
    },
  });
  if ('refused' in reserved) return reserved;
  return { ...quoted, call: reserved.data.call };
}

/*
 * A paid call that threw: release the reservation when the provider never took the job or said
 * it failed; settle the worst case when it took the job and its outcome is unknown.
 */
function closeFailedCall(
  context: WriterContext,
  run: string,
  paid: PaidQuote & { call: string },
  error: unknown,
): void {
  const message = redactText(error instanceof Error ? error.message : String(error));
  const job = error instanceof PaidCallError ? error.job : undefined;
  const where = job === undefined ? '' : ` (${paid.provider} job ${job})`;
  if (error instanceof PaidCallError && error.billedUsd !== undefined) {
    settleCall(context, run, {
      call: paid.call,
      usd: error.billedUsd,
      basis: 'provider',
      reason: `${message}${where}; the provider bills the usage it reported for it`,
    });
    return;
  }
  if (error instanceof PaidCallError && error.accepted) {
    settleCall(context, run, {
      call: paid.call,
      usd: paid.usd,
      basis: 'reserved',
      reason: `the outcome is unknown (${message}); check the ${paid.provider} dashboard${where}, where the output can be found`,
    });
    return;
  }
  releaseCall(context, run, paid.call, `${message}${where}`);
}

function settlePaid(
  context: WriterContext,
  run: string,
  paid: PaidQuote & { call: string },
  output: ToolRunOutput,
): NonNullable<ToolContract['spend']> {
  const cost = output.cost ?? { usd: paid.usd, basis: 'reserved' as const };
  settleCall(context, run, { call: paid.call, usd: cost.usd, basis: cost.basis });
  return { call: paid.call, reserved_usd: paid.usd, settled_usd: cost.usd, basis: cost.basis };
}

/**
 * Copies a tool output to `deliver/<platform>/<deliverable>.<ext>` and returns that path,
 * relative to the project folder. It never replaces or deletes a file: when the delivery rules
 * let this delivery supersede earlier ones (`deliver.supersedes`: at that path, or in another
 * folder that serves one of the same platforms), each earlier file first moves to
 * `deliver/superseded/<deliverable>.<asset><ext>`, and those moves are returned as `supersedes`
 * for the `asset.add`.
 */
function deliverCopy(
  projectDir: string,
  file: string,
  deliver: NonNullable<ToolRunOutput['deliver']>,
): { path: string; supersedes?: { asset: string; path: string }[] } {
  const path = deliveredPath(deliver, extname(file));
  const supersedes = (deliver.supersedes ?? []).map(({ asset, delivered }) => {
    const moved = supersededPath({ deliverable: deliver.deliverable, asset }, extname(delivered));
    // The asset id makes the name unique: only a current delivery is superseded, and only once.
    mkdirSync(dirname(join(projectDir, moved)), { recursive: true });
    renameSync(join(projectDir, delivered), join(projectDir, moved));
    return { asset, path: moved };
  });
  mkdirSync(join(projectDir, 'deliver', deliver.platform), { recursive: true });
  copyFileSync(file, join(projectDir, path), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  return supersedes.length === 0 ? { path } : { path, supersedes };
}

/**
 * The `delivery_blocked` refusal for a file to deliver that failed its own checks: it names the
 * recorded asset and the checks, and says that nothing went to the `deliver/` folder.
 */
function undeliveredRefusal(
  asset: string,
  tool: string,
  file: string,
  deliver: NonNullable<ToolRunOutput['deliver']>,
  checks: readonly ContractCheck[],
): Refused {
  const platforms = servedPlatforms(deliver);
  const platform = platforms.join(', ');
  const failed = checks
    .filter((check) => check.verdict !== 'pass')
    .map((check) => `${check.name} ${check.id} (${check.verdict})`)
    .join(', ');
  const path = deliveredPath(deliver, extname(file));
  const override = platforms.length === 1 ? platform : '<name>';
  const fix =
    tool === 'deliver.platform'
      ? `the source, or a platform.${override}.<field> override in the checks setting`
      : 'the source';
  return refused(
    'delivery_blocked',
    `The file made for ${platform} failed its checks, so it was not delivered to ${path}: ${failed}. It is recorded as ${asset}, which ships nowhere. Fix what a check found (${fix}) and run ${tool} again.`,
  );
}

/**
 * Pairs the registry entries with their implementations, by tool id, and each paid entry with
 * its quote step. Throws when an entry does not match the registry schema, when an entry has no
 * implementation or an implementation no entry, or when a paid entry has no quote step or a
 * local one has one: the CLI must not offer a tool it cannot run.
 */
export function pairTools(
  entries: readonly unknown[],
  runs: Record<string, ToolRun>,
  quotes: Record<string, ToolQuote> = {},
): Tool[] {
  const tools = entries.map((raw) => {
    const parsed = toolEntry.safeParse(raw);
    if (!parsed.success) {
      const id = (raw as { id?: unknown }).id;
      throw new Error(`invalid tool entry ${String(id)}: ${z.prettifyError(parsed.error)}`);
    }
    const run = runs[parsed.data.id];
    if (run === undefined) throw new Error(`tool ${parsed.data.id} has no implementation`);
    const quote = quotes[parsed.data.id];
    if (parsed.data.paid !== (quote !== undefined)) {
      throw new Error(
        `tool ${parsed.data.id}: a paid tool needs a quote step, and only a paid tool has one`,
      );
    }
    return { entry: parsed.data, run, ...(quote === undefined ? {} : { quote }) };
  });
  const listed = new Set(tools.map((tool) => tool.entry.id));
  const unlisted = Object.keys(runs).filter((id) => !listed.has(id));
  if (unlisted.length > 0) throw new Error(`tools with no registry entry: ${unlisted.join(', ')}`);
  return tools;
}
