import type { AssetRecord, AssetType } from '../schema/asset.js';
import type { CheckKind, CheckVerdict, EventDataOf } from '../schema/event.js';
import type { ToolEntry } from '../schema/registry.js';
import type { LoadedSettings } from '../settings/schema.js';
import type { Refused } from '../writer.js';

/**
 * The value of a tool input that is not an asset: what `mycs run <tool> --<name>` gave, or its
 * default.
 */
export type ToolValue = string | number | boolean;

/**
 * An asset a tool reads: its record and the absolute path of its file.
 */
export interface ToolAsset {
  /**
   * The asset record from `assets.jsonl`.
   */
  record: AssetRecord;
  /**
   * The absolute path of the asset file.
   */
  file: string;
}

/**
 * What a tool implementation gets for one run.
 */
export interface ToolRunInput {
  /**
   * The absolute project folder.
   */
  projectDir: string;
  /**
   * The run the output is added to, for a tool that reads the run state (delivery rules).
   */
  run: string;
  /**
   * The inputs that are not assets, by input name.
   */
  values: Record<string, ToolValue>;
  /**
   * The asset inputs, by input name.
   */
  assets: Record<string, ToolAsset>;
  /**
   * An empty folder for the output file. The runtime removes it after the run.
   */
  outDir: string;
  /**
   * The merged settings, for the check thresholds a tool reads (`checks`).
   */
  settings: LoadedSettings;
  /**
   * The studio home folder, for the drop-ins (`models/`) and `keys_command`.
   */
  home: string;
  /**
   * For a paid tool: its quote and the id of the reservation the runtime made for it.
   */
  paid?: PaidQuote & { call: string };
}

/**
 * What a paid tool asks the runtime to reserve before it runs: the provider and model, what the
 * call makes, the worst-case cost, and the resolved inputs.
 */
export interface PaidQuote {
  /**
   * The provider, such as `replicate`.
   */
  provider: string;
  /**
   * The provider's own id of the model.
   */
  model: string;
  /**
   * The id of the model in the model list.
   */
  modelId: string;
  /**
   * What the call makes, such as `video.generate`.
   */
  capability: string;
  /**
   * The worst-case cost in US dollars: the amount reserved.
   */
  usd: number;
  /**
   * The capability of the promised model in the model list, or null (see `PaidGeneration`).
   */
  promiseCapability: string | null;
  /**
   * The resolved inputs of the call (defaults filled in), for the asset record.
   */
  settings: Record<string, unknown>;
}

/**
 * What a paid tool's quote step gets: the run input without the output folder and the
 * reservation, and the locked promise (or null).
 */
export type ToolQuoteInput = Omit<ToolRunInput, 'outDir' | 'paid'> & {
  promise: { provider: string; model: string } | null;
};

/**
 * The quote step of a paid tool: checks the inputs and the provider key and returns what to
 * reserve. It makes no request to the provider. Throws a ToolFailure for an input or a key the
 * user must fix.
 */
export type ToolQuote = (input: ToolQuoteInput) => PaidQuote;

/**
 * The result of one check the tool measured on its output. The kind comes from the registry.
 */
export type ToolCheckResult = Omit<EventDataOf<'check'>, 'id' | 'asset' | 'kind'>;

/**
 * What a tool implementation returns: the one file it made and the checks it measured.
 */
export interface ToolRunOutput {
  /**
   * The absolute path of the file the tool made, usually inside `outDir`.
   */
  file: string;
  /**
   * The result of each check the tool ran, by the check name of its registry entry. A check of
   * the entry that is not here is recorded as `not_run`.
   */
  checks: ToolCheckResult[];
  /**
   * What the tool found or chose at run time that the inputs do not hold, such as the picture
   * area `video.cut` detected in its source. The runtime adds it to the inputs in the record's
   * `made.settings`.
   */
  settings?: Record<string, unknown>;
  /**
   * The absolute path of a light H.264 copy of the output for the studio page, when the output is
   * a file browsers cannot play (a ProRes intermediate). The runtime puts it beside the asset as
   * `assets/<capability>/<asset_id>.preview.mp4` and records its path as `preview` in the
   * record's `made.settings`; the page and snapshots play it in place of the file.
   */
  preview?: string;
  /**
   * The ids of more assets the output was made from, which the tool read from a file it was
   * given rather than from an asset input (the images a `design.render` layout names). The
   * runtime adds them to the parents and the rights of the record.
   */
  parents?: string[];
  /**
   * Also record the output as the next version of this deliverable (`renders/<deliverable>/v<N>`
   * and `version.add`, as `mycs version add` does).
   */
  version?: string;
  /**
   * Also copy the output to `deliver/<platform>/<deliverable>.<ext>`, the final file for a
   * platform, and mark it delivered in its `asset.add`, so its checks block delivery. The copy
   * never replaces a file. `supersedes` lists the earlier deliveries that the delivery rules let
   * this one replace (`deliveryTarget`), each with its delivered path (the same path, or another
   * folder that serves one of the same platforms): the runtime moves each file to
   * `deliver/superseded/` first, and records the moves in the `asset.add`. `platforms` lists the
   * presets one file serves when it serves more than one; `platform` is then their folder.
   */
  deliver?: {
    platform: string;
    deliverable: string;
    platforms?: string[];
    supersedes?: { asset: string; delivered: string }[];
  };
  /**
   * How a generated file was made, for the record's `made`: provider, model, prompt and seed.
   */
  made?: { provider?: string; model?: string; prompt?: string; seed?: number };
  /**
   * What a paid call cost and where the amount comes from; the runtime settles it. A paid tool
   * that gives none settles at the reserved worst case.
   */
  cost?: { usd: number; basis: 'provider' | 'cost_model' };
  /**
   * The rights of the output when the tool knows them (the licence record of a file fetched
   * from an archive, `source.get`). Without it the runtime derives them from the parents.
   */
  rights?: AssetRecord['rights'];
  /**
   * The media type of the output when it depends on the input (a fetched archive file is a
   * video or an image); without it the registry entry's `output` applies.
   */
  type?: AssetType;
  /**
   * Facts about the output that the agent tells the user and that no check measures, such as a
   * C2PA label signed with a test certificate. The runtime prints them as `notices`.
   */
  notices?: string[];
}

/**
 * A tool implementation. It throws on failure, or returns a studio rule refusal (exit 3); the
 * runtime then records nothing.
 */
export type ToolRun = (input: ToolRunInput) => Promise<ToolRunOutput | Refused>;

/**
 * A tool: its registry entry and its implementation.
 */
export interface Tool {
  /**
   * The registry entry (`data/tools/<id>.json`).
   */
  entry: ToolEntry;
  /**
   * The implementation.
   */
  run: ToolRun;
  /**
   * The quote step of a paid tool (`entry.paid`); the runtime reserves its amount first.
   */
  quote?: ToolQuote;
}

/**
 * A tool failed for a reason the user or agent can fix (a missing binary, an input it cannot
 * read). The CLI prints the message and the hint with exit code 1.
 */
export class ToolFailure extends Error {
  /**
   * What to do next, as one line.
   */
  readonly hint: string;

  /**
   * Makes the failure.
   */
  constructor(message: string, hint: string) {
    super(message);
    this.name = 'ToolFailure';
    this.hint = hint;
  }
}

/**
 * A paid call failed. `accepted` tells the runtime what to do with the money: false when the
 * provider never took the job or reported that it failed (the reservation is released), true
 * when the provider took the job and its outcome is unknown (a lost connection or a timeout
 * while it ran), so it may still charge: the call settles at the reserved worst case. A job that
 * ended with no output but that the provider bills by what it reports (`billedUsd`) settles at
 * that amount instead.
 */
export class PaidCallError extends ToolFailure {
  /**
   * True when the provider took the job and did not report its end.
   */
  readonly accepted: boolean;
  /**
   * The provider's id of the job (fal request id, Replicate prediction id), when the provider
   * gave one; the spend log keeps it, so the output can be found on the provider's dashboard.
   */
  readonly job: string | undefined;
  /**
   * What the provider bills for a job that ended with no output, priced from the usage it
   * reported (a canceled run of a model billed by run time); the call settles at it on the
   * provider basis. Undefined when the provider bills nothing or its bill is unknown.
   */
  readonly billedUsd: number | undefined;

  /**
   * Makes the error.
   */
  constructor(message: string, hint: string, accepted: boolean, job?: string, billedUsd?: number) {
    super(message, hint);
    this.name = 'PaidCallError';
    this.accepted = accepted;
    this.job = job;
    this.billedUsd = billedUsd;
  }
}

/**
 * One recorded check, as the tool contract prints it.
 */
export interface ContractCheck {
  /**
   * The check id.
   */
  id: string;
  /**
   * The check kind.
   */
  kind: CheckKind;
  /**
   * The check name.
   */
  name: string;
  /**
   * The verdict; `not_run` when the tool did not run the check.
   */
  verdict: CheckVerdict;
}

/**
 * What `mycs run <tool>` prints as one JSON line, so the agent never has to report what a tool
 * did.
 */
export interface ToolContract {
  /**
   * The id of the new asset.
   */
  asset_id: string;
  /**
   * The asset file, relative to the project folder.
   */
  path: string;
  /**
   * The media type of the asset.
   */
  type: AssetType;
  /**
   * What the run cost in US dollars.
   */
  cost_usd: number;
  /**
   * The ids of the assets the output was made from.
   */
  parents: string[];
  /**
   * The checks recorded on the new asset.
   */
  checks: ContractCheck[];
  /**
   * The version the output was recorded as, when the tool makes a version of a deliverable.
   */
  version?: { deliverable: string; version: number; path: string };
  /**
   * The final platform file (`deliver/<platform>/<deliverable>.<ext>`), when the tool delivers.
   */
  delivered?: string;
  /**
   * The earlier deliveries this one replaced, when it replaced any: for each, its asset and the
   * path its file was moved to (`deliver/superseded/<deliverable>.<asset><ext>`).
   */
  superseded?: { asset: string; path: string }[];
  /**
   * The money of a paid call: its id, the reserved worst case, the settled amount and where that
   * amount comes from.
   */
  spend?: { call: string; reserved_usd: number; settled_usd: number; basis: string };
  /**
   * Facts about the output to tell the user that no check measures (see `ToolRunOutput.notices`).
   */
  notices?: string[];
}
