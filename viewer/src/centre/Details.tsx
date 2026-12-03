import { type AssetRecord, type RunState, type StudioEvent } from '../../../src/core/pure.js';
import { NOT_IN_SNAPSHOT, SHOW_INTERNALS, inSnapshot } from '../data/mode.js';
import { authorName, clockText } from '../model/run-view.js';
import type { Selection } from '../shell/centre-slot.js';
import { type Row, Rows, VerdictChip } from '../shell/parts.js';
import { blockHistory, costRows, framesOf, madeFrom, mediaUrl } from './model.js';

/*
 * A tool setting as text: a flat object reads as `key value` pairs (`x 0 · width 1280`), not as
 * JSON; anything deeper stays JSON.
 */
const settingText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value);
    if (entries.every(([, entry]) => entry === null || typeof entry !== 'object')) {
      return entries.map(([key, entry]) => `${key} ${String(entry)}`).join(' · ');
    }
  }
  return JSON.stringify(value);
};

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
 * when the page shows internals. A number or a set of numbers is data; a text setting (a title,
 * a prompt) reads as words.
 */
function madeRows(record: AssetRecord, state: RunState): Row[] {
  const { made } = record;
  return [
    ['Tool', made.tool, 'data'],
    ...(made.provider === undefined ? [] : [['Provider', made.provider, 'data'] as const]),
    ...(made.model === undefined ? [] : [['Model', made.model, 'data'] as const]),
    ...Object.entries(made.settings ?? {}).map(([key, value]): Row =>
      typeof value === 'string'
        ? [settingLabel(key), value]
        : [settingLabel(key), settingText(value), 'data'],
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
          {madeFrom(selection.asset, props.assets).map((asset) => (
            <div key={asset.id} data-testid={`made-from-${asset.id}`}>
              {asset.made.tool} · {asset.path}
              {!inSnapshot(asset.id) && <span className="meta"> · {NOT_IN_SNAPSHOT}</span>}
            </div>
          ))}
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
