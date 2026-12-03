import type { ModelEntry } from '../../core/schema/models.js';

/**
 * One request to a provider: the model entry, the request fields built from the resolved inputs
 * (each input under its `param` name, plus the entry's `fixed` fields), the key, and the folder
 * for the output file.
 */
export interface AdapterRequest {
  /**
   * The model entry from the model list.
   */
  entry: ModelEntry;
  /**
   * The request fields: the inputs by their provider names, and the entry's fixed fields. An
   * input image is a `data:` URI.
   */
  fields: Record<string, unknown>;
  /**
   * The provider key. An adapter sends it only in the auth header and never in a message.
   */
  key: string;
  /**
   * The folder for the output file.
   */
  outDir: string;
}

/**
 * What a provider made: the file, the seed it reports, its own cost in US dollars when it
 * reports one, and its usage figures when it reports any (kept in the asset record).
 */
export interface AdapterResult {
  /**
   * The absolute path of the output file in `outDir`.
   */
  file: string;
  /**
   * The seed the provider used, when it says.
   */
  seed?: number;
  /**
   * The cost the provider reports for the call, in US dollars.
   */
  providerUsd?: number;
  /**
   * Usage figures the provider reports (tokens, run time), for the record.
   */
  usage?: Record<string, unknown>;
}

/**
 * A provider adapter: sends one generation request, waits for the job and saves the output. It
 * throws a PaidCallError that says whether the provider took the job.
 */
export type Adapter = (request: AdapterRequest) => Promise<AdapterResult>;
