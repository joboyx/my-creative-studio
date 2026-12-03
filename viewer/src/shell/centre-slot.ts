import type {
  AssetRecord,
  RunState,
  Stage,
  StudioEvent,
  WrapReport,
} from '../../../src/core/pure.js';
import type { CentreMode } from '../model/run-view.js';
import type { ReviewControl } from '../review/useReview.js';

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
  /**
   * True when media mode shows only the takes made in the selected stage; else it shows the
   * takes of the whole run (a palette command toggles it).
   */
  stageOnly: boolean;
  /**
   * Shows the takes of the selected stage only, or of the whole run.
   */
  toggleStageOnly: () => void;
  /**
   * Opens a stage in document mode, for a link to what changed there.
   */
  openStage: (stage: Stage) => void;
  /**
   * Answers an open gate as the user: the same page action as the gate bar. Resolves true when
   * the answer was written.
   */
  answer: (gate: string, answer: string, note?: string) => Promise<boolean>;
  /**
   * The last gate answer: in flight, its refusal or failure text, and a retry when it is worth
   * one.
   */
  answering: { pending: boolean; message: string | null; retry: (() => void) | null };
  /**
   * Why answers cannot reach the studio now (the server stopped answering), or null.
   */
  offline?: string | null;
  /**
   * The review room's state and player, shared with the page commands. W5 media mode shows the
   * review room when it is given.
   */
  review?: ReviewControl;
  /**
   * The wrap report a snapshot carries (computed from the full logs when it was made); the live
   * page computes it from the run instead.
   */
  wrap?: WrapReport;
}
