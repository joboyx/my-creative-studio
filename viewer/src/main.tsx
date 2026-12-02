import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/jetbrains-mono/400.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('viewer: index.html has no #root element');

createRoot(rootElement).render(
  <StrictMode>
    <main className="p-6 font-sans">
      <h1 className="text-xl font-semibold">my-creative-studio</h1>
    </main>
  </StrictMode>,
);
