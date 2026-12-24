import './review.css';
import {
  type AssetRecord,
  type CheckResult,
  type RunState,
  checkDiff,
  deliveredPath,
  promiseItems,
} from '../../../src/core/pure.js';
import { clockText } from '../model/run-view.js';
import {
  CHANGE_TEXT,
  firstVersionText,
  promiseChip,
  reviewDeliverables,
  reviewFocus,
} from './model.js';
import type { ReviewControl } from './useReview.js';

const seconds = (value: number) => `${Number(value.toFixed(1))} s`;

const verdictText = (check: CheckResult | null) =>
  check === null ? 'none' : check.verdict === 'not_run' ? 'not run' : check.verdict;

/*
 * The checks of the shown version against the version before it: one row per check, with both
 * verdicts and how it changed.
 */
function CheckDiffSection({ state, review }: { state: RunState; review: ReviewControl }) {
  const focus = reviewFocus(reviewDeliverables(state), review.pick);
  if (focus === null) return null;
  const { deliverable, version } = focus;
  const diff = checkDiff(state, deliverable.name, version.version);
  return (
    <div className="isec" data-testid="check-diff">
      <span className="lbl">
        Check diff · {deliverable.name}
        {diff === null ? ` v${version.version}` : ` v${diff.from.version} → v${diff.to.version}`}
      </span>
      {diff === null ? (
        <p className="meta">{firstVersionText(deliverable.name, version.version)}</p>
      ) : (
        <ul className="rv-list">
          {diff.rows.map((row) => (
            <li key={`${row.kind}-${row.name}`} data-change={row.change}>
              <span className="rv-lhead">
                <b>{row.name}</b>
                <span className="chip" data-tone={CHANGE_TEXT[row.change].tone}>
                  {CHANGE_TEXT[row.change].text}
                </span>
              </span>
              <span className="meta num">
                v{diff.from.version} {verdictText(row.before)} → v{diff.to.version}{' '}
                {verdictText(row.after)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/*
 * What the run promised (the deliverables of the plan approved at the storyboard gate, per
 * platform of the brief) beside what was made: the delivered file or the finished version with its
 * length, or missing.
 */
function PromiseSection({ state, assets }: { state: RunState; assets: readonly AssetRecord[] }) {
  const items = promiseItems(state);
  return (
    <div className="isec" data-testid="promise">
      <span className="lbl">Promised and made</span>
      {items === null ? (
        <p className="meta">The promise locks when the plan passes its gate.</p>
      ) : (
        <>
          <p className="meta">
            Locked when the plan passed{' '}
            {state.plan === null ? '' : `at ${clockText(state.plan.at)}`}
            {state.promise === null
              ? ''
              : `; terms ${state.promise.model}, ${state.promise.lengthS} s, ${state.promise.format}`}
            .
          </p>
          <ul className="rv-list">
            {items.map((item) => {
              const chip = promiseChip(state, item.state);
              const record = assets.find((asset) => asset.id === item.delivery?.asset);
              const ext = /\.[^./]+$/.exec(record?.path ?? '')?.[0] ?? '';
              return (
                <li
                  key={`${item.deliverable}-${item.platform ?? ''}`}
                  data-testid={`promise-${item.deliverable}${item.platform === null ? '' : `-${item.platform}`}`}
                >
                  <span className="rv-lhead">
                    <b>{item.title}</b>
                    <span className="chip" data-tone={chip.tone}>
                      {chip.text}
                    </span>
                  </span>
                  <span className="meta num">
                    Promised: {item.deliverable},{' '}
                    {item.promisedS !== null
                      ? seconds(item.promisedS)
                      : item.planned
                        ? 'in the plan'
                        : 'not named in the plan'}
                    {item.platform === null ? '' : `, ${item.platform}`}
                  </span>
                  <span className="meta num">
                    {item.delivery === null
                      ? item.finished === null
                        ? item.version === null
                          ? 'No version yet'
                          : `No finished version: v${item.version} is rejected`
                        : `Finished: v${item.finished.version}${
                            item.finishedS === null ? '' : `, ${seconds(item.finishedS)}`
                          }, not exported for ${item.platform ?? 'a platform'}`
                      : `Delivered: ${deliveredPath(item.delivery, ext)}${
                          item.deliveredS === null ? '' : `, ${seconds(item.deliveredS)}`
                        }`}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * The review room's part of the details pane: the check diff of the shown version (in review
 * rounds) and the promise against what was delivered (in review rounds and delivery).
 */
export function ReviewDetails(props: {
  state: RunState;
  assets: readonly AssetRecord[];
  review: ReviewControl;
  stage: string;
}) {
  if (props.stage !== 'W5' && props.stage !== 'W6') return null;
  return (
    <>
      {props.stage === 'W5' && <CheckDiffSection state={props.state} review={props.review} />}
      <PromiseSection state={props.state} assets={props.assets} />
    </>
  );
}
