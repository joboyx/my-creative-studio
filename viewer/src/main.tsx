// First: the zod config must be set before any schema module loads.
import './zod-config.js';
// Second: the theme sets data-theme on <html> before anything renders.
import './theme/theme.js';
// Plex Sans sets every word; JetBrains Mono only data (ids, times, counts, versions).
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './styles.css';
import {
  Outlet,
  RouterProvider,
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useNavigate,
} from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { type DataStore, LiveStore } from './data/live.js';
import { SNAPSHOT_MODE } from './data/mode.js';
import { SnapshotStore } from './data/snapshot.js';
import { LazyLibrary } from './library/LazyLibrary.js';
import { type RunViewName, Workbench } from './shell/Workbench.js';

// A snapshot reads its run.json; the live page follows the studio server.
const store: DataStore = SNAPSHOT_MODE ? new SnapshotStore() : new LiveStore();
void store.start();

/*
 * The run page at `/`: the run and the view are search parameters, so a link can open one run
 * (`#/?run=r2`) in the review room (`view=review`) or at its wrap report (`view=wrap`). The
 * library is `#/library`. Hash history keeps the page working at any path the server serves it
 * from.
 */
const rootRoute = createRootRoute({ component: Outlet });

const runRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: (search: Record<string, unknown>): { run?: string; view?: RunViewName } => ({
    ...(typeof search.run === 'string' ? { run: search.run } : {}),
    ...(search.view === 'review' || search.view === 'wrap' ? { view: search.view } : {}),
  }),
  component: function Page() {
    const { run, view } = runRoute.useSearch();
    const navigate = useNavigate();
    return (
      <Workbench
        // A new view in the address opens the run page fresh at that view.
        key={`${run ?? ''}:${view ?? ''}`}
        store={store}
        run={run}
        view={view}
        onRun={(next) => void navigate({ to: '/', search: { run: next } })}
        onLibrary={SNAPSHOT_MODE ? undefined : () => void navigate({ to: '/library' })}
      />
    );
  },
});

const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/library',
  component: function Library() {
    const navigate = useNavigate();
    return (
      <LazyLibrary
        store={store}
        onOpen={(run, view) =>
          void navigate({ to: '/', search: view === undefined ? { run } : { run, view } })
        }
        onBack={() => void navigate({ to: '/', search: {} })}
      />
    );
  },
});

const router = createRouter({
  routeTree: rootRoute.addChildren([runRoute, libraryRoute]),
  history: createHashHistory(),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('viewer: index.html has no #root element');

createRoot(rootElement).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
