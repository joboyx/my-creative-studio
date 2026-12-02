import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { AssetRecord } from '../schema/asset.js';
import { eventData } from '../schema/event.js';
import { newAssetId, newCheckId } from '../schema/ids.js';
import { toolEntry } from '../schema/registry.js';
import { type Refused, type WriterContext, writeEvent } from '../writer.js';
import { addAsset, derivedRights, valid } from './assets.js';
import type { ContractCheck, Tool, ToolContract, ToolRun, ToolValue } from './contract.js';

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
 * as `not_run`. A tool that throws records nothing; the error goes to the caller. Returns the
 * tool contract, or a refusal of the writer.
 */
export async function runTool(
  context: WriterContext,
  request: ToolRunRequest,
): Promise<ToolContract | Refused> {
  const { entry } = request.tool;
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
      values: request.values,
      assets,
      outDir,
      settings: context.settings,
    });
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
    const { record, added } = addAsset(context, {
      id: assetId,
      run: request.run,
      file: output.file,
      capability: entry.capability,
      type: entry.output,
      parents,
      made: { tool: entry.id, settings: request.values, deterministic: entry.deterministic },
      cost_usd: entry.cost_usd,
      rights: derivedRights(parentRecords),
      ...(request.slot === undefined ? {} : { slot: request.slot }),
    });
    if ('refused' in added) return added;
    const checks: ContractCheck[] = [];
    for (const data of checkData) {
      const written = writeEvent(context, { run: request.run, by: 'studio', type: 'check', data });
      if ('refused' in written) return written;
      const { id, kind, name, verdict } = written.event.data;
      checks.push({ id, kind, name, verdict });
    }
    return {
      asset_id: record.id,
      path: record.path,
      type: record.type,
      cost_usd: record.cost_usd,
      parents,
      checks,
    };
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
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
