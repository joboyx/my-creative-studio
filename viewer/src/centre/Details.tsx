import { type AssetRecord, type RunState, type StudioEvent } from '../../../src/core/pure.js';
import { NOT_IN_SNAPSHOT, SHOW_INTERNALS, inSnapshot } from '../data/mode.js';
import { authorName, clockText } from '../model/run-view.js';
import type { Selection } from '../shell/centre-slot.js';
import { Rows, VerdictChip } from '../shell/parts.js';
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
            ['Id', selection.block],
            ['Type', doc?.block ?? 'unknown'],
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
            ['Id', selection.asset],
            ['Slot', slot ?? 'none'],
            ['Status', state.assets[selection.asset] ?? 'not in this run'],
            ...(record === undefined
              ? []
              : ([
                  ['Tool', record.made.tool],
                  ...(record.made.provider === undefined
                    ? []
                    : [['Provider', record.made.provider]]),
                  ...(record.made.model === undefined ? [] : [['Model', record.made.model]]),
                  ...Object.entries(record.made.settings ?? {}).map(([key, value]) => [
                    key,
                    settingText(value),
                  ]),
                  ...(SHOW_INTERNALS ? costRows(record, state) : []),
                ] as [string, string][])),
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
