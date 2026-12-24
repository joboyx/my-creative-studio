import type { DataStore } from './data/live.js';
import { SNAPSHOT_MODE } from './data/mode.js';
import { LazyLibrary } from './library/LazyLibrary.js';
import { LIBRARY_HASH, openHash, runHash, useRoute } from './route.js';
import { Workbench } from './shell/Workbench.js';

/**
 * The page of the address (`route.ts`): the run page, at the run and the view the address names,
 * or the library. The address is a hash, so the page works at any path the server serves it from.
 */
export function Page({ store }: { store: DataStore }) {
  const { route, visit } = useRoute();
  if (route.page === 'library') {
    return (
      <LazyLibrary
        store={store}
        onOpen={(run, view) => openHash(runHash(run, view))}
        onBack={() => openHash(runHash())}
      />
    );
  }
  return (
    <Workbench
      // A new address opens the run page fresh.
      key={visit}
      store={store}
      run={route.run}
      view={route.view}
      onRun={(run) => openHash(runHash(run))}
      onLibrary={SNAPSHOT_MODE ? undefined : () => openHash(LIBRARY_HASH)}
    />
  );
}
