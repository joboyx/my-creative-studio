import { Suspense, lazy } from 'react';

const ModelView = lazy(() => import('./ModelView.js'));

/**
 * The 3D view of a `model3d` asset (a GLB), loaded on demand: the page fetches `<model-viewer>`
 * and three.js only when a model is on screen, and shows a plain label until then.
 */
export function Model3D(props: {
  src: string;
  alt: string;
  interactive: boolean;
  onError?: () => void;
}) {
  return (
    <Suspense fallback={<span className="meta">Loading the 3D view…</span>}>
      <ModelView {...props} />
    </Suspense>
  );
}
