import { Composition } from 'remotion';
import { compositions } from './compositions';

/**
 * Registers every composition of `compositions.tsx` with Remotion, for the render.
 */
export const Root: React.FC = () => (
  <>
    {compositions.map((entry) => (
      <Composition
        key={entry.id}
        id={entry.id}
        component={entry.component}
        width={entry.width}
        height={entry.height}
        fps={entry.fps}
        durationInFrames={entry.durationInFrames}
        defaultProps={entry.defaultProps}
      />
    ))}
  </>
);
