import {
  type AssetRecord,
  type AssetType,
  type DeliveryEntry,
  type RunState,
  currentDeliveries,
  openUserNotes,
  playablePath,
  deliveredWords,
  platformNames,
} from '../../../src/core/pure.js';
import { madeFrom } from '../centre/model.js';
import {
  type NowInput,
  type NowPart,
  type PartOutput,
  type Parts,
  TYPE_NOUN,
  countText,
  deliveredTo,
  fullName,
  mainFiles,
  viewOf,
  words,
} from '../now/parts.js';
import { type ReviewNote, notesOn } from '../review/model.js';

/**
 * The finished files of a job, as Results shows them: one entry per file whatever the kind of job,
 * with its versions and the copies that were delivered.
 *
 * @module
 */

/**
 * One version of a finished file.
 */
export interface ResultVersion {
  /**
   * The asset id: notes are pinned to it.
   */
  asset: string;
  /**
   * Its number among the versions of the file.
   */
  version: number;
  /**
   * What it is, in words: `v2`, or `take 2` for a file with no versions.
   */
  label: string;
  /**
   * Its record, or undefined while the stream has not sent it yet.
   */
  record: AssetRecord | undefined;
}

/**
 * One delivered copy of a finished file.
 */
export interface ResultCopy {
  /**
   * Its record, or undefined while the stream has not sent it yet.
   */
  record: AssetRecord | undefined;
  /**
   * The platforms it serves; none for a file made for no platform, such as a print.
   */
  platforms: string[];
  /**
   * The name it was delivered under.
   */
  deliverable: string;
  /**
   * The version it was made from, also one that was rejected since, or null when its record does
   * not say.
   */
  version: ResultVersion | null;
}

/**
 * One finished file.
 */
export interface ResultFile {
  /**
   * The deliverable, plan row or slot id.
   */
  id: string;
  /**
   * Its plain name, with its number in a series.
   */
  name: string;
  /**
   * The part it is, with the picture of its newest version.
   */
  part: NowPart;
  /**
   * Its versions that are not rejected, oldest first.
   */
  versions: ResultVersion[];
  /**
   * The version Results opens with: the newest, or the picked take of a file with takes only.
   */
  newest: ResultVersion;
  /**
   * The delivered copies, in the order they were added.
   */
  copies: ResultCopy[];
}

const VERSION = /^v(\d+)$/;

function versionsOf(outputs: readonly PartOutput[]): ResultVersion[] {
  return outputs.map(({ asset, name, record }, index) => ({
    ...{ asset, record, label: name },
    version: Number(VERSION.exec(name)?.[1] ?? index + 1),
  }));
}

/**
 * The finished files of a run, in the order of its plan. A file is finished with a version that is
 * not rejected; on a job that ended, also with a take, since the job then made nothing better. A
 * delivered file that is no copy of a version (a still of a clip) is a file of its own. `parts` are
 * the parts as the log holds them (`partsOf`).
 */
export function resultsOf(input: NowInput, parts: Parts): ResultFile[] {
  const { state, hasFile = () => true } = input;
  const { facts } = parts;
  const over = state.ended || state.reopened !== null;
  const partOf = deliveredTo(facts, parts);
  const delivered = new Map<string, DeliveryEntry[]>();
  for (const entry of currentDeliveries(state)) {
    const id = partOf(entry);
    if (id !== null) delivered.set(id, [...(delivered.get(id) ?? []), entry]);
  }
  const copiesOf = (part: NowPart, versions: readonly ResultVersion[]): ResultCopy[] => {
    // A rejected version is not shown, and a copy made from it is still no copy of the newest.
    const known = versionsOf(part.outputs).filter(
      ({ asset }) => state.assets[asset] === 'rejected',
    );
    return (delivered.get(part.id) ?? []).map((entry) => {
      const from = new Set(madeFrom(entry.asset, facts.byId).map((record) => record.id));
      return {
        record: facts.byId.get(entry.asset),
        platforms: platformNames(entry),
        deliverable: entry.deliverable,
        version:
          versions.findLast((version) => from.has(version.asset)) ??
          known.findLast((version) => from.has(version.asset)) ??
          null,
      };
    });
  };
  const fileOf = (part: NowPart, outputs: readonly PartOutput[], current: PartOutput) => {
    const versions = versionsOf(outputs);
    return {
      id: part.id,
      name: fullName(part),
      part: { ...part, current, view: viewOf([current], current, facts, hasFile) },
      versions,
      newest: versions.find((version) => version.asset === current.asset)!,
      copies: copiesOf(part, versions),
    };
  };
  const made = (part: NowPart): ResultFile[] => {
    const kept = part.outputs.filter((output) => state.assets[output.asset] !== 'rejected');
    const versions = kept.filter((output) => VERSION.test(output.name));
    const last = versions.at(-1);
    if (last !== undefined) return [fileOf(part, versions, last)];
    return over && part.current !== null && kept.includes(part.current)
      ? [fileOf(part, kept, part.current)]
      : [];
  };
  const files = mainFiles(parts.files).flatMap(made);
  const known = new Set(files.map((file) => file.id));
  const others = [...delivered].filter(([id]) => !known.has(id));
  return [
    ...files,
    ...others.map(([id, entries]) => {
      const outputs = entries.map((entry): PartOutput => ({
        ...{ asset: entry.asset, at: entry.at, index: state.lastIndex },
        name: deliveredWords(entry),
        record: facts.byId.get(entry.asset),
      }));
      const part = [...parts.files, ...parts.pieces].find((entry) => entry.id === id);
      return fileOf(part ?? deliveredOnly(id), outputs, outputs.at(-1)!);
    }),
  ];
}

/*
 * A delivered file that no plan row, slot or version names.
 */
function deliveredOnly(id: string): NowPart {
  return {
    ...{ id, title: words(id), loose: false, file: null },
    ...{ noun: null, number: null, reason: null, startS: null, endS: null, viewNote: null },
    ...{ state: 'delivered', stateText: 'Delivered', outputs: [], current: null },
    ...{ view: null, work: null },
  };
}

/**
 * The notes on a file, on any of its versions or delivered copies.
 */
export function resultNotes(state: RunState, file: ResultFile): ReviewNote[] {
  const known = new Map(
    [...versionsOf(file.part.outputs), ...file.versions].map((entry) => [entry.asset, entry]),
  );
  return notesOn(state, (asset) => known.get(asset) ?? null);
}

/**
 * The platforms the newest version of a file was delivered for, each once.
 */
export function platformsOf({ copies, newest }: ResultFile): string[] {
  const current = copies.filter(({ version }) => version === null || version === newest);
  return [...new Set(current.flatMap((copy) => copy.platforms))];
}

/**
 * True when `version` is the newest of a file that was delivered as an earlier one, and not yet as
 * this one.
 */
export function isUndelivered({ copies, newest }: ResultFile, version: ResultVersion): boolean {
  return (
    version === newest &&
    copies.length > 0 &&
    copies.every((copy) => copy.version !== null && copy.version !== newest)
  );
}

/**
 * One file that the user can keep.
 */
export interface Download {
  /**
   * The record of the file that is sent.
   */
  record: AssetRecord;
  /**
   * The words of its button.
   */
  label: string;
  /**
   * Its file name: the finished file and the version, so two versions never mix up.
   */
  name: string;
}

/**
 * Tells whether the page has only the light preview of a file: of a ProRes intermediate, which a
 * shared copy knows by its path alone.
 */
function isLight(record: AssetRecord): boolean {
  return playablePath(record) !== record.path || /\.preview\.\w+$/.test(record.path);
}

/**
 * The files to keep of one version: its delivered copy when it has one, else the version itself.
 * Each of several copies names its platforms, or its own name when it has none. `isHere` tells whether the page can send the file of a record.
 */
export function downloadsOf(
  file: ResultFile,
  version: ResultVersion,
  isHere: (record: AssetRecord) => boolean,
): Download[] {
  const copies = file.copies.flatMap(({ record, platforms, deliverable, version: from }) =>
    from === version && record !== undefined && isHere(record)
      ? [{ record, platforms, deliverable }]
      : [],
  );
  const download = (
    record: AssetRecord,
    platforms: readonly string[] = [],
    deliverable: string | null = null,
  ): Download => {
    const light = isLight(record);
    const alone = platforms.length === 0 ? deliverable : null;
    const name = [alone ?? file.id, version.label.replace(/\W+/g, '-'), ...platforms];
    // The page gets the preview in place of a ProRes file, so the ending is that of the preview.
    const ending = /\.\w+$/.exec(playablePath(record))?.[0] ?? '';
    const which =
      platforms.length > 0
        ? ` for ${platforms.join(', ')}`
        : alone === null
          ? ''
          : `${light ? ' of' : ''} ${alone} (${ending.slice(1).toUpperCase()})`;
    return {
      record,
      label: `Download${light ? ' light preview' : ''}${which}`,
      name: `${name.join('-')}${light ? '-preview' : ''}${ending}`,
    };
  };
  const own = version.record !== undefined && isHere(version.record) ? [version.record] : [];
  if (copies.length > 1) {
    return copies.map(({ record, platforms, deliverable }) =>
      download(record, platforms, deliverable),
    );
  }
  return (copies.length === 1 ? [copies[0]!.record] : own).map((record) => download(record));
}

/**
 * What waits for an answer: the notes of the user nobody has answered yet.
 */
export function openNoteIds(state: RunState): string[] {
  return openUserNotes(state).map((note) => note.note);
}

const LOOK: Partial<Record<AssetType, string>> = {
  video: ' to watch',
  audio: ' to listen to',
  image: ' to look at',
  text: ' to read',
};
const OPEN: Partial<Record<AssetType, string>> = {
  video: 'Play',
  audio: 'Play',
  image: 'Look at',
  text: 'Read',
};

/**
 * The headline of Results and the line under it.
 */
export function resultsText(
  state: RunState,
  parts: Pick<Parts, 'files' | 'fileNoun'>,
  results: readonly ResultFile[],
): { headline: string; sub: string } {
  const count = results.length;
  const types = new Set(results.map((file) => file.newest.record?.type));
  const [type] = types;
  const only = types.size === 1 ? type : undefined;
  const noun =
    (parts.files.some((part) => results.some((file) => file.id === part.id))
      ? parts.fileNoun
      : undefined) ?? (only === undefined ? undefined : TYPE_NOUN[only]);
  const all = mainFiles(parts.files).length;
  const named = noun ?? { one: 'file', many: 'files' };
  const open = `Click a ${named.one} to open it, or ask for a change.`;
  if (all > count && !state.ended) {
    return {
      headline: `${count} of ${all} ${named.many} are finished`,
      sub: `The others come here as they finish. ${open}`,
    };
  }
  const ready = count === 1 ? 'is ready' : 'are ready';
  return {
    headline: `${countText(count, named)} ${ready}${only === undefined ? '' : (LOOK[only] ?? '')}`,
    sub: count === 1 ? `${(only && OPEN[only]) ?? 'Open'} it here, or ask for a change.` : open,
  };
}
