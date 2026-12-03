import { ArrowLeft, Command as CommandIcon, ImageOff, Search } from 'lucide-react';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import {
  LIBRARY_STATES,
  type LibraryAsset,
  type LibraryFilter,
  type LibraryRun,
  type LibraryState,
  filterLibrary,
  usdText,
} from '../../../src/core/pure.js';
import {
  type ActionResult,
  type LibraryData,
  fetchLibrary,
  libraryMediaUrl,
  postReuse,
} from '../data/api.js';
import { type DataStore, useLive } from '../data/live.js';
import { clockText } from '../model/run-view.js';
import { MAC, SINGLE_KEYS, keyLabel } from '../shell/commands.js';
import { useCommandKeys, useStored } from '../shell/hooks.js';
import { Palette } from '../shell/Palette.js';
import { EmptyIcon } from '../shell/parts.js';
import { ThemePicker } from '../shell/TopBar.js';
import type { RunViewName } from '../shell/Workbench.js';
import { setThemeChoice, useThemeChoice } from '../theme/theme.js';
import { SINCE, libraryCommands } from './commands.js';
import './library.css';

// The search field, which `/` and the palette's search command focus.
const SEARCH_ID = 'library-search';

const STATE_TONE: Record<LibraryState, string> = {
  waiting: 'decide',
  active: 'info',
  paused: 'warn',
  stopped: 'risk',
  ended: 'ok',
};

// The day of a time on this device's clock, as YYYY-MM-DD, to sit next to its local clock time.
function localDay(at: string): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function sinceDay(days: number | null): string | undefined {
  if (days === null) return undefined;
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

/*
 * True once the element has come near the screen, so a card loads its poster only when it can
 * be seen.
 */
function useSeen<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (node === null || seen) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen];
}

function Poster({ entry }: { entry: LibraryRun }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const poster = entry.poster;
  let media = (
    <span className="lnopic">
      <ImageOff size={18} strokeWidth={1.75} aria-hidden="true" />
      No delivered picture yet
    </span>
  );
  if (poster !== null && seen) {
    const src = libraryMediaUrl(entry.project.key, poster.path);
    media =
      poster.type === 'image' ? (
        <img src={src} alt={`${entry.title ?? entry.run}: ${poster.label ?? 'poster'}`} />
      ) : (
        <video src={`${src}#t=0.5`} preload="metadata" muted playsInline />
      );
  }
  return (
    <div className="lposter" ref={ref} data-state={entry.state}>
      {media}
    </div>
  );
}

function rightsText(asset: LibraryAsset): string {
  const { licence, ai_made, source } = asset.rights;
  return [licence, ai_made ? 'AI-made' : null, source].filter(Boolean).join(' · ');
}

function Files(props: {
  entry: LibraryRun;
  onReuse: (asset: LibraryAsset) => void;
  results: Record<string, string>;
  pending: string | null;
}) {
  const { entry } = props;
  return (
    <ul className="lfiles" data-testid={`files-${entry.project.key}-${entry.run}`}>
      {entry.assets.map((asset) => (
        <li key={asset.id}>
          <div className="grow">
            <span>
              <b>{asset.label ?? asset.id}</b> <span className="meta">{asset.role}</span>
            </span>
            <span className="path num" title={asset.path}>
              {asset.path}
            </span>
            <span className="meta">{rightsText(asset)}</span>
            {props.results[asset.id] !== undefined && (
              <span className="meta lresult" role="status">
                {props.results[asset.id]}
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn sm"
            disabled={props.pending !== null}
            onClick={() => props.onReuse(asset)}
          >
            Reuse here
          </button>
        </li>
      ))}
    </ul>
  );
}

function resultText(result: ActionResult): string {
  if (result.kind === 'done') {
    // The event is the `asset.add` of the copy: its run and its new asset id.
    const event = result.event as { run?: string; data?: { asset?: string } };
    return `Added to run ${event.run ?? '?'} as ${event.data?.asset ?? 'a new asset'}, with its rights record.`;
  }
  if (result.kind === 'refused') return result.message;
  return result.hint === undefined ? result.message : `${result.message} (${result.hint})`;
}

/**
 * The library page: every run of every project the studio home knows, newest first, with
 * search and filters (workflow, state, date, AI-made). A card shows the run's poster from its
 * delivered files, else its latest version, picked take or newest take; a run of this project opens at its waiting gate, in the review room or at its
 * wrap report, and any run's files can be reused in this project's current run with their rights
 * record. Every action is also a command of the palette (Cmd K); `/` goes to the search.
 */
export function LibraryPage(props: {
  store: DataStore;
  onOpen: (run: string, view?: RunViewName) => void;
  onBack: () => void;
}) {
  const { data: project } = useLive(props.store);
  const theme = useThemeChoice();
  const [library, setLibrary] = useState<LibraryData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [workflow, setWorkflow] = useState('');
  const [state, setState] = useState('');
  const [since, setSince] = useState('any');
  const [aiMade, setAiMade] = useState('');
  const [openFiles, setOpenFiles] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<string | null>(null);

  // Each try loads the library once; "Try again" starts the next try.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    fetchLibrary().then(
      (loaded) => {
        if (!current) return;
        setFailed(null);
        setLibrary(loaded);
      },
      (error: unknown) => {
        if (current) {
          setFailed(error instanceof Error ? error.message : 'The library could not be loaded');
        }
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  const load = () => {
    setFailed(null);
    setAttempt((count) => count + 1);
  };
  useEffect(() => {
    document.title = `Library · ${project?.project.name ?? 'Studio'}`;
  }, [project?.project.name]);

  const runs = useMemo(() => library?.runs ?? [], [library]);
  const workflows = useMemo(
    () => [...new Set(runs.flatMap((entry) => entry.workflow ?? []))].sort(),
    [runs],
  );
  const filter: LibraryFilter = {
    ...(text.trim() === '' ? {} : { text }),
    ...(workflow === '' ? {} : { workflow }),
    ...(state === '' ? {} : { state: state as LibraryState }),
    ...(sinceDay(SINCE[since]?.days ?? null) === undefined
      ? {}
      : { since: sinceDay(SINCE[since]?.days ?? null) }),
    ...(aiMade === '' ? {} : { ai_made: aiMade === 'yes' }),
  };
  const shown = filterLibrary(runs, filter);

  const reuse = (entry: LibraryRun, asset: LibraryAsset) => {
    setPending(asset.id);
    void postReuse(entry.project.key, asset.id)
      .then((result) => setResults((all) => ({ ...all, [asset.id]: resultText(result) })))
      .finally(() => setPending(null));
  };

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [singleKeys] = useStored(SINGLE_KEYS);
  const commands = libraryCommands({
    shown,
    served: library?.served ?? null,
    workflows,
    filters: { text, workflow, state, since, aiMade },
    set: { setText, setWorkflow, setState, setSince, setAiMade },
    openFiles,
    setOpenFiles,
    pending,
    reuse,
    theme,
    focusSearch: () => document.getElementById(SEARCH_ID)?.focus(),
    togglePalette: () => setPaletteOpen((open) => !open),
    onOpen: props.onOpen,
    onBack: props.onBack,
  });
  useCommandKeys(commands, singleKeys !== 'off');

  return (
    <div className="wb lib">
      <header className="top">
        <button
          type="button"
          className="btn sm ghost"
          aria-label="Back to the run page"
          onClick={props.onBack}
        >
          <ArrowLeft size={14} aria-hidden="true" />
        </button>
        <span className="proj">
          Library{project !== null && <span> / {project.project.name}</span>}
        </span>
        <span className="grow" />
        <span className="meta num" data-testid="library-count">
          {library === null ? '' : `${shown.length} of ${runs.length} runs`}
        </span>
        <button
          type="button"
          className="btn sm ghost lpal"
          aria-label="Open the command palette"
          aria-keyshortcuts={MAC ? 'Meta+K' : 'Control+K'}
          onClick={() => setPaletteOpen(true)}
        >
          <CommandIcon size={14} aria-hidden="true" />
          <span className="kbd" aria-hidden="true">
            {keyLabel('mod+k', MAC)}
          </span>
        </button>
        <ThemePicker theme={theme} onTheme={setThemeChoice} everywhere />
      </header>
      <div className="lfilters" role="search">
        <label className="lsearch">
          <Search size={14} aria-hidden="true" />
          <input
            id={SEARCH_ID}
            type="search"
            aria-keyshortcuts="/"
            placeholder="Search titles, workflows, projects, files"
            aria-label="Search the library"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <select
          aria-label="Workflow"
          value={workflow}
          onChange={(e) => setWorkflow(e.target.value)}
        >
          <option value="">All workflows</option>
          {workflows.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="State" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">Any state</option>
          {LIBRARY_STATES.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Started" value={since} onChange={(e) => setSince(e.target.value)}>
          {Object.entries(SINCE).map(([key, entry]) => (
            <option key={key} value={key}>
              {entry.label}
            </option>
          ))}
        </select>
        <select aria-label="AI-made" value={aiMade} onChange={(e) => setAiMade(e.target.value)}>
          <option value="">AI-made or not</option>
          <option value="yes">AI-made</option>
          <option value="no">Not AI-made</option>
        </select>
      </div>
      <main className="lbody">
        {failed !== null && (
          <div className="empty failed" role="alert">
            <EmptyIcon kind="failed" />
            <b>Could not load the library</b>
            <span>{failed}</span>
            <button type="button" className="btn" onClick={load}>
              Try again
            </button>
          </div>
        )}
        {library === null && failed === null && (
          <div className="empty loading" role="status">
            <EmptyIcon kind="loading" />
            <b>Loading the library…</b>
          </div>
        )}
        {library !== null && runs.length === 0 && (
          <div className="empty" data-testid="library-empty">
            <EmptyIcon kind="media" />
            <b>No runs yet</b>
            <span>
              Runs show here once an agent starts one (<code>mycs run start</code>). Add a project
              made before with <code>mycs library add &lt;dir&gt;</code>.
            </span>
          </div>
        )}
        {library !== null && runs.length > 0 && shown.length === 0 && (
          <div className="empty" data-testid="library-none">
            <EmptyIcon kind="nomatch" />
            <b>No run matches</b>
            <span>Change the search or a filter.</span>
          </div>
        )}
        {library !== null && library.missing > 0 && (
          <p className="meta lmissing">
            {library.missing} known project {library.missing === 1 ? 'folder is' : 'folders are'}{' '}
            gone (moved or deleted); <code>mycs library list</code> names them.
          </p>
        )}
        <div className="lgrid">
          {shown.map((entry) => {
            const key = `${entry.project.key}-${entry.run}`;
            const here = entry.project.key === library?.served;
            return (
              <article className="lcard" key={key} data-testid={`run-${key}`}>
                <Poster entry={entry} />
                <div className="lmeta">
                  <div className="row">
                    <b className="ltitle">{entry.title ?? entry.run}</b>
                    <span className="chip" data-tone={STATE_TONE[entry.state]}>
                      {entry.state}
                    </span>
                    {entry.ai_made && (
                      <span className="chip" data-tone="decide">
                        AI-made
                      </span>
                    )}
                  </div>
                  <span className="meta num">
                    {entry.project.name}/{entry.run} · {entry.workflow ?? 'no workflow'} ·{' '}
                    {localDay(entry.started_at)} {clockText(entry.started_at)}
                  </span>
                  <span className="meta num">
                    {entry.delivered} delivered · {entry.assets.length} reusable
                    {entry.settled_usd > 0 && ` · ${usdText(entry.settled_usd)} spent`}
                  </span>
                  <div className="row">
                    {here ? (
                      <>
                        {entry.state === 'waiting' && (
                          <button
                            type="button"
                            className="btn sm primary"
                            onClick={() => props.onOpen(entry.run)}
                          >
                            Go to the waiting gate
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => props.onOpen(entry.run, 'review')}
                        >
                          Review room
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => props.onOpen(entry.run, 'wrap')}
                        >
                          Wrap
                        </button>
                      </>
                    ) : (
                      <span className="meta">
                        Open with <code>mycs serve</code> in {entry.project.name}
                      </span>
                    )}
                    {entry.assets.length > 0 && (
                      <button
                        type="button"
                        className="btn sm"
                        aria-expanded={openFiles === key}
                        onClick={() => setOpenFiles(openFiles === key ? null : key)}
                      >
                        Files ({entry.assets.length})
                      </button>
                    )}
                  </div>
                  {openFiles === key && (
                    <Files
                      entry={entry}
                      results={results}
                      pending={pending}
                      onReuse={(asset) => reuse(entry, asset)}
                    />
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </main>
      <Palette
        open={paletteOpen}
        commands={commands}
        mac={MAC}
        onOpenChange={setPaletteOpen}
        placeholder="Type a command, run or filter"
      />
    </div>
  );
}
