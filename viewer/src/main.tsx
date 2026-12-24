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
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { type DataStore, LiveStore } from './data/live.js';
import { SNAPSHOT_MODE } from './data/mode.js';
import { SnapshotStore } from './data/snapshot.js';
import { Page } from './Page.js';

// A snapshot reads its run.json; the live page follows the studio server.
const store: DataStore = SNAPSHOT_MODE ? new SnapshotStore() : new LiveStore();
void store.start();

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('viewer: index.html has no #root element');

createRoot(rootElement).render(
  <StrictMode>
    <Page store={store} />
  </StrictMode>,
);
