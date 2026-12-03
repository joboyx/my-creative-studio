import { Fragment, type RefObject, useEffect } from 'react';
import type { Stage } from '../../../src/core/pure.js';
import { type StageMark, clockText, stageSummary } from '../model/run-view.js';

/**
 * The stage list W0 to W7 with sign-off marks. A click selects the stage for the centre.
 */
export function StageList(props: {
  marks: readonly StageMark[];
  selected: Stage;
  waitingGate: string | null;
  paletteKey: string;
  listRef: RefObject<HTMLElement | null>;
  onSelect: (stage: Stage) => void;
}) {
  const { marks, selected, waitingGate, paletteKey, listRef, onSelect } = props;

  // On a phone the list is one scrolling row: keep the selected stage in the middle of it.
  useEffect(() => {
    const rail = listRef.current;
    const chip = rail?.querySelector<HTMLElement>('.sg.sel');
    if (!rail || !chip || rail.scrollWidth <= rail.clientWidth) return;
    rail.scrollLeft = chip.offsetLeft - (rail.clientWidth - chip.offsetWidth) / 2;
  }, [listRef, selected]);

  return (
    <nav className="stages" aria-label="Stages" ref={listRef} data-testid="stages">
      <span className="lbl">Stages</span>
      {marks.map((mark) => (
        <Fragment key={mark.stage}>
          <button
            type="button"
            className={`sg ${stageSummary(mark).status}${mark.stage === selected ? ' sel' : ''}`}
            aria-current={mark.stage === selected ? 'step' : undefined}
            title={`${mark.stage} ${mark.name}: ${stageSummary(mark).state}`}
            data-stage={mark.stage}
            onClick={() => onSelect(mark.stage)}
          >
            <span className="m" aria-hidden="true" />
            {mark.name}
            {mark.status === 'signed' && mark.signedAt !== null && (
              <span className="t num">{clockText(mark.signedAt)}</span>
            )}
          </button>
          {mark.status === 'waiting' && waitingGate !== null && (
            <div className="sub">
              <div>
                <i className="ring" aria-hidden="true" />
                Gate · {waitingGate}
              </div>
            </div>
          )}
        </Fragment>
      ))}
      <div className="keys">
        <span>
          <span className="kbd">J</span> <span className="kbd">K</span> feed
        </span>
        <span>
          <span className="kbd">D</span> <span className="kbd">M</span> view
        </span>
        <span>
          <span className="kbd">A</span> answer
        </span>
        <span>
          <span className="kbd">{paletteKey}</span> all
        </span>
      </div>
    </nav>
  );
}
