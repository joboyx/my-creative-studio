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
  RouterProvider,
  createHashHistory,
  createRootRoute,
  createRouter,
  useNavigate,
} from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { type DataStore, LiveStore } from './data/live.js';
import { SNAPSHOT_MODE } from './data/mode.js';
import { SnapshotStore } from './data/snapshot.js';
import { Workbench } from './shell/Workbench.js';

// A snapshot reads its run.json; the live page follows the studio server.
const store: DataStore = SNAPSHOT_MODE ? new SnapshotStore() : new LiveStore();
void store.start();

/*
 * One route; the run is a search parameter, so a link can open one run (`#/?run=r2`). Hash
 * history keeps the page working at any path the server serves it from.
 */
const rootRoute = createRootRoute({
  validateSearch: (search: Record<string, unknown>): { run?: string } =>
    typeof search.run === 'string' ? { run: search.run } : {},
  component: function Page() {
    const { run } = rootRoute.useSearch();
    const navigate = useNavigate();
    return (
      <Workbench
        store={store}
        run={run}
        onRun={(next) => void navigate({ to: '/', search: { run: next } })}
      />
    );
  },
});

const router = createRouter({ routeTree: rootRoute, history: createHashHistory() });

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
