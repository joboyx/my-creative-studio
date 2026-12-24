import { type AssetRecord, type RunState, type StudioEvent } from '../../../src/core/pure.js';
import { NOT_IN_SNAPSHOT, SHOW_INTERNALS, inSnapshot } from '../data/mode.js';
import { authorName, clockText } from '../model/run-view.js';
import type { Selection } from '../shell/centre-slot.js';
import { type Row, Rows, VerdictChip } from '../shell/parts.js';
import { blockHistory, costRows, framesOf, madeFrom, mediaUrl } from './model.js';

/*
 * One tool setting as labelled rows, never as JSON: an object folds into one row per key
 * (`Spec · size`), a list of plain values reads as one row (`0.2, 0.5`), and a list of objects
 * numbers its items (`Crops 1 · x`). A number is data; a text value reads as words.
 */
function settingRows(label: string, value: unknown): Row[] {
  if (typeof value === 'string') return [[label, value]];
  if (value === null || typeof value !== 'object') return [[label, String(value), 'data']];
  if (Array.isArray(value)) {
    if (value.every((item) => item === null || typeof item !== 'object')) {
      return [[label, value.length === 0 ? 'none' : value.map(String).join(', '), 'data']];
    }
    return value.flatMap((item, index) => settingRows(`${label} ${index + 1}`, item));
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return [[label, 'none']];
  return entries.flatMap(([key, entry]) =>
    settingRows(`${label} · ${settingLabel(key).toLowerCase()}`, entry),
  );
}

/*
 * Setting keys whose words alone do not say what they are.
 */
const SETTING_LABEL: Record<string, string> = {
  in: 'In point',
  out: 'Out point',
  fps: 'Frame rate',
  crf: 'Quality (CRF)',
  ar: 'Aspect',
};

/*
 * A tool setting key as a label: `crop_x` reads `Crop x`, `in` reads `In point`.
 */
const settingLabel = (key: string): string => {
  const known = SETTING_LABEL[key];
  if (known !== undefined) return known;
  const words = key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/*
 * How a take was made: the tool, provider and model, each setting under a label, and the cost
 * when the page shows internals.
 */
function madeRows(record: AssetRecord, state: RunState): Row[] {
  const { made } = record;
  return [
    ['Tool', made.tool, 'data'],
    ...(made.provider === undefined ? [] : [['Provider', made.provider, 'data'] as const]),
    ...(made.model === undefined ? [] : [['Model', made.model, 'data'] as const]),
    ...Object.entries(made.settings ?? {}).flatMap(([key, value]) =>
      settingRows(settingLabel(key), value),
    ),
    ...(SHOW_INTERNALS ? costRows(record, state) : []),
  ];
}

/**
 * The details pane part for the centre's selection: a take (its checks, what it was made from,
 * the tool and its settings, and its contact sheet when one was made) or a block (its versions).
 */
export function SelectionDetails(props: {
  selection: Selection | null;
  state: RunState;
  events: readonly StudioEvent[];
  assets: readonly AssetRecord[];
}) {
  const { selection, state } = props;
  if (selection === null) return null;
  if (selection.kind === 'block') {
    const versions = blockHistory(props.events, selection.block);
    const doc = state.docs[selection.block];
    return (
      <div className="isec" data-testid="selected-block">
        <span className="lbl">Selected block</span>
        <Rows
          rows={[
            ['Id', selection.block, 'data'],
            doc === undefined ? ['Type', 'unknown'] : ['Type', doc.block, 'data'],
          ]}
        />
        <span className="lbl">Versions</span>
        <div className="lin">
          {versions.map((version, index) => (
            <div key={version.id}>
              v{index + 1} · {clockText(version.at)} · {authorName(version.by)}
              {version.title === undefined ? '' : ` · ${version.title}`}
            </div>
          ))}
        </div>
      </div>
    );
  }
  const record = props.assets.find((asset) => asset.id === selection.asset);
  const checks = Object.values(state.checks).filter((check) => check.asset === selection.asset);
  const slot = Object.entries(state.slots).find(([, ids]) => ids.includes(selection.asset))?.[0];
  const sheet = framesOf(selection.asset, props.assets);
  return (
    <>
      <div className="isec" data-testid="selected-take">
        <span className="lbl">Selected take</span>
        <Rows
          rows={[
            ['Id', selection.asset, 'data'],
            slot === undefined ? ['Slot', 'none'] : ['Slot', slot, 'data'],
            ['Status', state.assets[selection.asset] ?? 'not in this run'],
            ...(record === undefined ? [] : madeRows(record, state)),
          ]}
        />
      </div>
      <div className="isec">
        <span className="lbl">Checks</span>
        {checks.length === 0 && <span className="meta">No checks recorded.</span>}
        {checks.map((check) => (
          <div className="ck" key={check.id}>
            <span>
              {check.name}
              {check.value !== undefined && (
                <span className="meta num"> {String(check.value)}</span>
              )}
            </span>
            <VerdictChip check={check} />
          </div>
        ))}
      </div>
      <div className="isec">
        <span className="lbl">Made from</span>
        <div className="lin">
          {madeFrom(selection.asset, new Map(props.assets.map((asset) => [asset.id, asset]))).map(
            (asset) => (
              <div key={asset.id} data-testid={`made-from-${asset.id}`}>
                {asset.made.tool} · {asset.path}
                {!inSnapshot(asset.id) && <span className="meta"> · {NOT_IN_SNAPSHOT}</span>}
              </div>
            ),
          )}
        </div>
      </div>
      {sheet !== undefined && (
        <div className="isec" data-testid="contact-sheet">
          <span className="lbl">Contact sheet</span>
          <img className="sheet" src={mediaUrl(sheet)} alt={`Frames of ${selection.asset}`} />
        </div>
      )}
    </>
  );
}
