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
}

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
   * Also record the output as the next version of this deliverable (`renders/<deliverable>/v<N>`
   * and `version.add`, as `mycs version add` does).
   */
  version?: string;
  /**
   * Also copy the output to `deliver/<platform>/<deliverable>.<ext>`, the final file for a
   * platform, and mark it delivered in its `asset.add`, so its checks block delivery. The copy
   * never replaces a file.
   */
  deliver?: { platform: string; deliverable: string };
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
}
