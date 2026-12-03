import {
  type CraftNote,
  CraftError,
  type CraftRoots,
  loadCraft,
  staleEngineNotes,
} from '../craft.js';
import { loadModels } from '../models.js';
import { SettingsError } from '../settings/load.js';
import type { DoctorCheck } from './checks.js';

/**
 * The doctor check of the craft library: every note loads, and every engine note is current. An
 * engine note is stale when it was verified more than 90 days ago, names a model that the model
 * list (shipped and home drop-ins) does not have, or a model entry was checked after the note was
 * verified. A model with no engine note is reported too. Stale notes are a `warn`: the studio
 * still works.
 */
export function craftDoctorCheck(roots: CraftRoots, now: Date): DoctorCheck {
  const base = {
    id: 'craft',
    label: 'Craft notes',
    need: 'engine notes verified within 90 days and after their model entries',
  };
  let notes: CraftNote[];
  let models: { id: string; checked: string }[];
  try {
    notes = loadCraft(roots);
    models = loadModels(roots.home);
  } catch (error) {
    // A broken note or model drop-in is a doctor finding, not a doctor crash.
    if (!(error instanceof CraftError) && !(error instanceof SettingsError)) throw error;
    const fix = error instanceof CraftError ? error.hint : `Fix ${error.file}`;
    return { ...base, status: 'warn', found: error.message, fix };
  }
  const { stale, uncovered } = staleEngineNotes(notes, models, now);
  const engines = notes.filter((note) => note.kind === 'engine').length;
  const findings = [
    ...stale.map((note) => `stale ${note.id} (${note.reasons.join('; ')})`),
    ...(uncovered.length === 0 ? [] : [`no engine note for ${uncovered.join(', ')}`]),
  ];
  if (findings.length === 0) {
    return {
      ...base,
      status: 'ok',
      found: `${notes.length} notes; ${engines} engine notes current`,
      fix: null,
    };
  }
  return {
    ...base,
    status: 'warn',
    found: findings.join('; '),
    fix: 'Check the note against its sources and the model entry, then update its verified date (a user or project note: edit that file; a shipped note: a pull request)',
  };
}
