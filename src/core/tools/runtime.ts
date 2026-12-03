import { constants, copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { z } from 'zod';
import { readEvents } from '../log.js';
import { fold } from '../projection.js';
import { checkToolHold } from '../rules/gate-hold.js';
import { deliveredPath } from '../run-state.js';
import type { AssetRecord } from '../schema/asset.js';
import { eventData } from '../schema/event.js';
import { newAssetId, newCheckId } from '../schema/ids.js';
import { toolEntry } from '../schema/registry.js';
import { addVersion } from '../versions.js';
import { type Refused, type WriterContext, refused, writeEvent } from '../writer.js';
import { addAsset, derivedRights, valid } from './assets.js';
import type {
  ContractCheck,
  Tool,
  ToolContract,
  ToolRun,
  ToolRunOutput,
  ToolValue,
} from './contract.js';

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
}

/**
 * Runs a tool and records what it made: the output file goes to
 * `assets/<capability>/<asset_id>.<ext>`, then its asset record, one `asset.add` and one `check`
 * event per check of the registry entry are written. A check the tool did not report is recorded
 * as `not_run`. A tool that asks for it also gets its output recorded as the next version of a
 * deliverable, or copied to `deliver/<platform>/` when all its checks pass (otherwise it is
 * recorded, not copied, and the run is refused with `delivery_blocked`). While a gate waits for
 * the user, only a tool that informs runs (`checkToolHold`, else `gate_open`), checked before the
 * tool starts and again before its first write. A tool that throws or
 * refuses records nothing; the error goes to the caller. Returns the tool contract, or a refusal
 * of the tool or the writer.
 */
export async function runTool(
  context: WriterContext,
  request: ToolRunRequest,
): Promise<ToolContract | Refused> {
  const { entry } = request.tool;
  // A gate that waits for the user holds every tool but the ones that only inform.
  const held = (): Refused | null => {
    const state = fold(readEvents(context.projectDir), request.run);
    const hold = checkToolHold(state, entry, request.slot);
    return hold.ok ? null : refused(hold.code, hold.message);
  };
  const before = held();
  if (before !== null) return before;
  const outDir = mkdtempSync(join(tmpdir(), 'mycs-tool-'));
  try {
    const assets = Object.fromEntries(
      Object.entries(request.assets).map(([name, record]) => [
        name,
        { record, file: join(context.projectDir, record.path) },
      ]),
    );
    const output = await request.tool.run({
      projectDir: context.projectDir,
      run: request.run,
      values: request.values,
      assets,
      outDir,
      settings: context.settings,
    });
    if ('refused' in output) return output;
    /*
     * A gate can open while a long tool runs. Ask again before anything is written: a refusal now
     * leaves no file in deliver/ or renders/, no record and no event (the output stays in outDir,
     * which is removed below).
     */
    const after = held();
    if (after !== null) return after;
    const parentRecords = [
      ...new Map(Object.values(request.assets).map((r) => [r.id, r])).values(),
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
    const deliver =
      output.deliver !== undefined && checkData.every((data) => data.verdict === 'pass')
        ? output.deliver
        : undefined;
    const delivered =
      deliver === undefined ? undefined : deliverCopy(context.projectDir, output.file, deliver);
    const { record, added } = addAsset(context, {
      id: assetId,
      run: request.run,
      file: output.file,
      capability: entry.capability,
      type: entry.output,
      parents,
      made: {
        tool: entry.id,
        settings: { ...request.values, ...output.settings },
        deterministic: entry.deterministic,
      },
      cost_usd: entry.cost_usd,
      rights: derivedRights(parentRecords),
      ...(request.slot === undefined ? {} : { slot: request.slot }),
      ...(deliver === undefined ? {} : { deliver }),
    });
    if ('refused' in added) return added;
    const checks: ContractCheck[] = [];
    for (const data of checkData) {
      const written = writeEvent(context, { run: request.run, by: 'studio', type: 'check', data });
      if ('refused' in written) return written;
      const { id, kind, name, verdict } = written.event.data;
      checks.push({ id, kind, name, verdict });
    }
    if (output.deliver !== undefined && deliver === undefined) {
      return undeliveredRefusal(record.id, output.file, output.deliver, checks);
    }
    let version: ToolContract['version'];
    if (output.version !== undefined) {
      const made = addVersion(context, {
        run: request.run,
        deliverable: output.version,
        asset: record,
        by: 'studio',
      });
      if ('refused' in made.written) return made.written;
      version = { deliverable: output.version, version: made.version, path: made.path };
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
    };
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

/**
 * Copies a tool output to `deliver/<platform>/<deliverable>.<ext>` and returns that path,
 * relative to the project folder. It never replaces a file (the tool checks for one before its
 * work, so the user decides what happens to the old file).
 */
function deliverCopy(
  projectDir: string,
  file: string,
  deliver: NonNullable<ToolRunOutput['deliver']>,
): string {
  const path = deliveredPath(deliver, extname(file));
  mkdirSync(join(projectDir, 'deliver', deliver.platform), { recursive: true });
  copyFileSync(file, join(projectDir, path), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  return path;
}

/**
 * The `delivery_blocked` refusal for a platform file that failed its own checks: it names the
 * recorded asset and the checks, and says that nothing went to the platform folder.
 */
function undeliveredRefusal(
  asset: string,
  file: string,
  deliver: NonNullable<ToolRunOutput['deliver']>,
  checks: readonly ContractCheck[],
): Refused {
  const { platform } = deliver;
  const failed = checks
    .filter((check) => check.verdict !== 'pass')
    .map((check) => `${check.name} ${check.id} (${check.verdict})`)
    .join(', ');
  const path = deliveredPath(deliver, extname(file));
  return refused(
    'delivery_blocked',
    `The file made for ${platform} failed its checks, so it was not delivered to ${path}: ${failed}. It is recorded as ${asset}, which ships nowhere. Fix what a check found (the source, or a platform.${platform}.<field> override in the checks setting) and run deliver.platform again.`,
  );
}

/**
 * Pairs the registry entries with their implementations, by tool id. Throws when an entry does
 * not match the registry schema, or when an entry has no implementation or an implementation no
 * entry: the CLI must not offer a tool it cannot run.
 */
export function pairTools(entries: readonly unknown[], runs: Record<string, ToolRun>): Tool[] {
  const tools = entries.map((raw) => {
    const parsed = toolEntry.safeParse(raw);
    if (!parsed.success) {
      const id = (raw as { id?: unknown }).id;
      throw new Error(`invalid tool entry ${String(id)}: ${z.prettifyError(parsed.error)}`);
    }
    const run = runs[parsed.data.id];
    if (run === undefined) throw new Error(`tool ${parsed.data.id} has no implementation`);
    return { entry: parsed.data, run };
  });
  const listed = new Set(tools.map((tool) => tool.entry.id));
  const unlisted = Object.keys(runs).filter((id) => !listed.has(id));
  if (unlisted.length > 0) throw new Error(`tools with no registry entry: ${unlisted.join(', ')}`);
  return tools;
}
