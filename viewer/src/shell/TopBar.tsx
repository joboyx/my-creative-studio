import { Library as LibraryIcon } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { RunSummary, SpendRing, StateChip } from '../model/run-view.js';
import { THEME_CHOICES, THEME_LABEL, type ThemeChoice, themeChoice } from '../theme/theme.js';

/**
 * The top bar: project and run, the run picker, the run state, the palette button and the spend
 * ring.
 */
export function TopBar(props: {
  project: string;
  runs: readonly RunSummary[];
  run: string | null;
  title: string | null;
  chip: StateChip | null;
  replaying: boolean;
  spend: SpendRing | null;
  paletteKey: string;
  theme: ThemeChoice;
  onRun: (run: string) => void;
  onPalette: () => void;
  onTheme: (theme: ThemeChoice) => void;
  onLibrary?: () => void;
}) {
  const { project, runs, run, title, chip, replaying, spend, paletteKey } = props;
  return (
    <header className="top">
      <span className="proj">
        {project}
        {run !== null && runs.length <= 1 && <span> / {title ?? run}</span>}
      </span>
      {run !== null && runs.length > 1 && (
        <select
          className="runpick"
          aria-label="Run"
          value={run}
          onChange={(event) => props.onRun(event.target.value)}
        >
          {runs.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.title ?? entry.id} · {entry.chip.label}
            </option>
          ))}
        </select>
      )}
      {chip !== null && (
        <span className="chip hide-s" data-tone={chip.tone} data-testid="run-state">
          <i className="dot" />
          {chip.label}
        </span>
      )}
      {replaying && (
        <span className="chip hide-s" data-tone="warn">
          replay
        </span>
      )}
      <span className="grow" />
      {props.onLibrary !== undefined && (
        <button
          type="button"
          className="btn sm ghost"
          title="Every project and run"
          aria-label="Library"
          onClick={props.onLibrary}
        >
          <LibraryIcon size={14} aria-hidden="true" />
          <span className="hide-s">Library</span>
        </button>
      )}
      <button
        type="button"
        className="cmdk-btn"
        aria-label="Open the command palette"
        aria-keyshortcuts="Meta+K Control+K"
        onClick={props.onPalette}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span className="ph">Jump to a stage, run or command</span>
        <span className="kbd">{paletteKey}</span>
      </button>
      {/* The theme picker; the palette has the same three commands (a phone shows only those). */}
      <select
        className="runpick hide-s"
        aria-label="Theme"
        value={props.theme}
        onChange={(event) => props.onTheme(themeChoice(event.target.value))}
      >
        {THEME_CHOICES.map((entry) => (
          <option key={entry} value={entry}>
            {THEME_LABEL[entry]}
          </option>
        ))}
      </select>
      {/*
       * The spend meter: a ring that fills with the settled (accent) and reserved (amber) share of
       * the budget, then the settled amount and, while calls are open, the reserved amount in the
       * reserved colour. It is one image with one name for screen readers, and the same text as
       * its tooltip.
       */}
      {spend !== null && (
        <span
          className="meter"
          title={`Spend: ${spend.label}`}
          aria-label={`Spend: ${spend.label}`}
          role="img"
          data-testid="spend"
        >
          <span className="mlbl hide-s" aria-hidden="true">
            Spend
          </span>
          <i
            aria-hidden="true"
            className={`ring${spend.budgetUsd === null ? ' none' : ''}${spend.over ? ' over' : ''}`}
            style={{ '--p': spend.settledPct, '--q': spend.committedPct } as CSSProperties}
          />
          <b className="num">{spend.amount}</b>
          {spend.held !== null && (
            <span className="num held" data-testid="spend-held">
              {spend.held}
              <span className="hide-s"> reserved</span>
            </span>
          )}
          <span className="hide-s">{spend.ofBudget}</span>
        </span>
      )}
    </header>
  );
}
