import { Suspense, lazy } from 'react';
import type { DataStore } from '../data/live.js';
import { EmptyIcon } from '../shell/parts.js';
import type { RunViewName } from '../shell/Workbench.js';

// The library page loads on first use, so the run page does not download it.
const LibraryPage = lazy(() =>
  import('./Library.js').then((module) => ({ default: module.LibraryPage })),
);

/**
 * The library page, loaded on first use, with a loading state while its code arrives.
 */
export function LazyLibrary(props: {
  store: DataStore;
  onOpen: (run: string, view?: RunViewName) => void;
  onBack: () => void;
}) {
  return (
    <Suspense
      fallback={
        <div className="empty loading" role="status">
          <EmptyIcon kind="loading" />
          <b>Loading the library…</b>
        </div>
      }
    >
      <LibraryPage {...props} />
    </Suspense>
  );
}
