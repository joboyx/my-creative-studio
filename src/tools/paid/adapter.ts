import type { ModelEntry, TokenUsage } from '../../core/schema/models.js';
import type { CallStage } from './http.js';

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
   * The input files (audio and video), by request field: absolute paths. They are not in
   * `fields`; each adapter sends them its own way: an upload to the provider's file storage or a
   * data URI, with the URL in that field, or a file part of a multipart form (a dub).
   */
  files: Record<string, string>;
  /**
   * The provider key. An adapter sends it only in the auth header and never in a message.
   */
  key: string;
  /**
   * The folder for the output file.
   */
  outDir: string;
  /**
   * Where the call stands: `send` marks it accepted on the first 2xx answer, and the adapter sets
   * its `job` id as soon as the provider gives one. The run step reads it when anything fails.
   */
  stage: CallStage;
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
  /**
   * The tokens the provider reports it billed, for a model priced in tokens.
   */
  tokens?: TokenUsage;
  /**
   * The seconds of output the provider reports it billed, for a model priced per second.
   */
  billedSeconds?: number;
  /**
   * The run time the provider reports it billed, in seconds, for a model priced per second of
   * run time.
   */
  runSeconds?: number;
  /**
   * What the provider made besides the file, for the record's settings (the id of a designed
   * voice).
   */
  settings?: Record<string, unknown>;
}

/**
 * A provider adapter: sends one generation request, waits for the job and saves the output. It
 * throws a PaidCallError that says whether the provider took the job.
 */
export type Adapter = (request: AdapterRequest) => Promise<AdapterResult>;
