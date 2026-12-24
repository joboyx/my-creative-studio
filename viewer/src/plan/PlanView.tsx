import { useMemo } from 'react';
import type { AssetRecord, RunState } from '../../../src/core/pure.js';
import { Block } from '../centre/blocks.js';
import { timeText } from '../centre/model.js';
import type { NowModel } from '../now/model.js';
import { countText, mainFiles, words } from '../now/parts.js';
import { EmptyIcon } from '../shell/parts.js';
import { buildPlan } from './model.js';
import '../now/now.css';
import './plan.css';

const NOBODY = () => {};

/**
 * The Plan view of a run: the budget, the platforms and the number of finished files, then the
 * brief, the parts of the job with their times, and the finished files they make.
 */
export function PlanView(props: {
  state: RunState;
  model: NowModel;
  assets: readonly AssetRecord[];
  onNow: () => void;
}) {
  const { state, model, assets } = props;
  const plan = useMemo(() => buildPlan(state, model), [state, model]);
  const count = mainFiles(model.files).length;
  const facts: [string, string][] = [
    ...(plan.budget === null ? [] : [['Budget', plan.budget] as [string, string]]),
    ...(plan.platforms.length === 0
      ? []
      : [['Platforms', plan.platforms.join(', ')] as [string, string]]),
    ...(count === 0
      ? []
      : [['Finished files', countText(count, model.fileNoun)] as [string, string]]),
  ];
  return (
    <main className="nview plan" data-testid="plan">
      <header className="nhead">
        <h1>{state.title ?? 'The plan of this job'}</h1>
      </header>
      {facts.length > 0 && (
        <dl className="plan-facts" data-testid="plan-facts">
          {facts.map(([term, value]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {plan.docs.length === 0 && (
        <div className="empty" data-testid="plan-empty">
          <EmptyIcon kind="todo" />
          <b>No plan is written yet</b>
          <button type="button" className="nlink" onClick={props.onNow}>
            See the work on Now
          </button>
        </div>
      )}
      {plan.docs.map((doc) => (
        <Block
          key={doc.id}
          doc={{ ...doc, title: doc.title ?? words(doc.id) }}
          state={state}
          assets={assets}
          selected={false}
          onSelect={NOBODY}
        />
      ))}
      {plan.files.length > 0 && (
        <section aria-label="Finished files">
          <h2>What comes out</h2>
          <ol className="nshots" data-testid="plan-files">
            {plan.files.map((file) => (
              <li key={file.id} data-state={file.part.state}>
                <span>{file.name}</span>
                {file.lengthS !== null && (
                  <span className="meta num">{timeText(file.lengthS).replace(/\.0$/, '')}</span>
                )}
                <span className="nstate">{file.part.stateText}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </main>
  );
}
