import { readFileSync } from 'node:fs';
import { z } from 'zod';
import shipped from '../../data/models.json' with { type: 'json' };
import type { PromiseLock } from './run-state.js';
import { type ModelEntry, modelEntry, modelEntryProblems, modelFile } from './schema/models.js';
import { SettingsError } from './settings/load.js';
import { loadDropIns } from './settings/drop-ins.js';

/**
 * The paid model list: the shipped `data/models.json`, then one drop-in file per model in the
 * studio home's `models/` folder (`<home>/models/<id>.json`, one model entry whose `id` is the
 * file name). A drop-in with the id of a shipped model replaces it; a new id adds a model.
 *
 * @module
 */

/**
 * Loads the model list with the drop-ins of the studio home. Throws a SettingsError that names
 * the file for a drop-in that is not valid JSON, does not match the model schema, has an id that
 * is not its file name, or has a cost model that does not fit its inputs.
 */
export function loadModels(home: string): ModelEntry[] {
  const models = new Map<string, ModelEntry>();
  for (const entry of modelFile.parse(shipped).models) {
    const problems = modelEntryProblems(entry);
    if (problems.length > 0)
      throw new Error(`data/models.json ${entry.id}: ${problems.join('; ')}`);
    models.set(entry.id, entry);
  }
  for (const entry of dropInModels(home)) models.set(entry.id, entry);
  return [...models.values()];
}

/**
 * The id and the checked day of each model of the list, for the staleness of the engine notes
 * that `mycs craft list` and `craft show` print: the shipped entries as compiled in, then the
 * drop-ins of the studio home, checked as `loadModels` checks them. It skips the schema parse of
 * the shipped list (about 4 ms of each craft read), which every full load and
 * test/core/models.test.ts still run.
 */
export function modelFacts(home: string): { id: string; checked: string }[] {
  const facts = new Map(
    shipped.models.map((entry) => [entry.id, { id: entry.id, checked: entry.checked }]),
  );
  for (const entry of dropInModels(home)) {
    facts.set(entry.id, { id: entry.id, checked: entry.checked });
  }
  return [...facts.values()];
}

/*
 * The model drop-ins of the studio home. The shipped list is compiled in, so only the home folder
 * is read here.
 */
function dropInModels(home: string): ModelEntry[] {
  return [...loadDropIns('models', { shippedDir: '\0none', home }).values()]
    .filter((dropIn) => dropIn.path.endsWith('.json'))
    .map((dropIn) => readDropIn(dropIn.path, dropIn.id));
}

function readDropIn(file: string, id: string): ModelEntry {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new SettingsError(file, `not valid JSON: ${(error as Error).message}`);
  }
  const parsed = modelEntry.safeParse(value);
  if (!parsed.success) {
    throw new SettingsError(file, z.prettifyError(parsed.error).replaceAll('\n', ' '));
  }
  if (parsed.data.id !== id) {
    throw new SettingsError(file, `the id "${parsed.data.id}" must be the file name "${id}"`);
  }
  const problems = modelEntryProblems(parsed.data);
  if (problems.length > 0) throw new SettingsError(file, problems.join('; '));
  return parsed.data;
}

/**
 * Finds the model a promise or a call names: by list id, or by provider and the provider's own
 * model id. Provider names compare in lowercase.
 */
export function findModel(
  models: readonly ModelEntry[],
  provider: string,
  model: string,
): ModelEntry | undefined {
  const name = provider.trim().toLowerCase();
  return models.find(
    (entry) => entry.provider === name && (entry.id === model || entry.model === model),
  );
}

/**
 * Returns the capability of the model the locked promise names, or null when there is no promise
 * or its model is not in the list (then every paid generation call must match the promise).
 */
export function promiseCapability(
  models: readonly ModelEntry[],
  promise: Pick<PromiseLock, 'provider' | 'model'> | null,
): string | null {
  if (promise === null) return null;
  return findModel(models, promise.provider, promise.model)?.capability ?? null;
}
