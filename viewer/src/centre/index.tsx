import type { CentreProps } from '../shell/centre-slot.js';

/**
 * The centre of the workbench: the selected stage in document or media mode. This version draws
 * no blocks or media yet, so it says so.
 */
export function Centre({ mode }: CentreProps) {
  return (
    <div className="empty">
      <span className="ico" aria-hidden="true" />
      <b>Nothing here yet</b>
      <span>
        This page does not draw the {mode === 'document' ? 'composed blocks' : 'media'} of a stage
        yet. The feed and the details pane show what the run has done.
      </span>
    </div>
  );
}
