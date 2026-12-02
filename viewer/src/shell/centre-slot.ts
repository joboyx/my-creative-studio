import type { AssetRecord, RunState, Stage, StudioEvent } from '../../../src/core/pure.js';
import type { CentreMode } from '../model/run-view.js';

/**
 * What the centre can select for the details pane.
 */
export type Selection = { kind: 'asset'; asset: string } | { kind: 'block'; block: string };

/**
 * What the shell gives the centre. The centre draws the selected stage of the run, as it was at
 * the scrubber position, in document or media mode.
 */
export interface CentreProps {
  /**
   * The run state at the scrubber position (the live state when not replaying).
   */
  state: RunState;
  /**
   * The run events up to the scrubber position, oldest first.
   */
  events: readonly StudioEvent[];
  /**
   * Every asset record of the project.
   */
  assets: readonly AssetRecord[];
  /**
   * The stage the user selected in the stage list, or the current stage.
   */
  stage: Stage;
  /**
   * Document or media mode: the stage default, or the user's override (D, M).
   */
  mode: CentreMode;
  /**
   * The page layout the run's workflow names for W3 to W5, or null when it names none.
   */
  layout: string | null;
  /**
   * True when the scrubber shows a past event: the centre offers no actions then.
   */
  replaying: boolean;
  /**
   * The current selection, shown in the details pane.
   */
  selection: Selection | null;
  /**
   * Selects an item for the details pane, or clears the selection with null.
   */
  select: (selection: Selection | null) => void;
  /**
   * True when media tiles show the safe-zone overlay (a palette command toggles it).
   */
  safeZones: boolean;
  /**
   * Shows or hides the safe-zone overlay.
   */
  toggleSafeZones: () => void;
}
