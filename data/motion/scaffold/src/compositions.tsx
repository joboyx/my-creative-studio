import type { ComponentType } from 'react';
import { TitleCard, titleCardDefaults } from './TitleCard';

/**
 * One composition: what `--composition <id>` names in `mycs run motion.preview` and
 * `mycs run motion.render`. The studio reads this list for the live preview and for the render;
 * `Root.tsx` registers it for Remotion.
 */
export interface MotionComposition {
  /**
   * The composition id: letters, digits and -.
   */
  id: string;
  /**
   * The React component that draws one frame.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  component: ComponentType<any>;
  /**
   * The frame width in pixels (1080 for 9:16).
   */
  width: number;
  /**
   * The frame height in pixels (1920 for 9:16).
   */
  height: number;
  /**
   * Frames per second.
   */
  fps: number;
  /**
   * The length in frames (seconds × fps).
   */
  durationInFrames: number;
  /**
   * The props used when no props file is given.
   */
  defaultProps: Record<string, unknown>;
}

/**
 * The compositions of this motion project. Add one entry per composition.
 */
export const compositions: MotionComposition[] = [
  {
    id: 'TitleCard',
    component: TitleCard,
    width: 1080,
    height: 1920,
    fps: 30,
    durationInFrames: 90,
    defaultProps: { ...titleCardDefaults },
  },
];
