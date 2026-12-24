import { useSyncExternalStore } from 'react';

/**
 * The pages of a run: Now, the finished files, the plan, and the full workbench under the hood.
 */
export const PAGE_TABS = ['now', 'results', 'plan', 'hood'] as const;

/**
 * One of `PAGE_TABS`.
 */
export type PageTab = (typeof PAGE_TABS)[number];

/**
 * A view of the run page that an address can name: one of the four tabs, the review room (W5 under
 * the hood) or the wrap report (W7 under the hood).
 */
export const RUN_VIEWS = [...PAGE_TABS, 'review', 'wrap'] as const;

/**
 * One of `RUN_VIEWS`.
 */
export type RunViewName = (typeof RUN_VIEWS)[number];

/**
 * What an address of the page shows: the library, or a run at a view. A run page with no run shows
 * the newest one, and with no view the tab that fits the state of the run.
 */
export type Route =
  { page: 'library' } | { page: 'run'; run: string | undefined; view: RunViewName | undefined };

/**
 * The route an address hash names: `#/library`, or `#/?run=<id>&view=<view>` with both parts
 * optional. Any other hash is the run page, and a view the page does not know counts as none.
 */
export function parseRoute(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?', 2);
  if (path === '/library') return { page: 'library' };
  const search = new URLSearchParams(query);
  return {
    page: 'run',
    run: search.get('run') || undefined,
    view: RUN_VIEWS.find((view) => view === search.get('view')),
  };
}

/**
 * The address hash of the run page, at a run and a view when they are given.
 */
export function runHash(run?: string, view?: RunViewName): string {
  const search = new URLSearchParams();
  if (run !== undefined) search.set('run', run);
  if (view !== undefined) search.set('view', view);
  const query = search.toString();
  return query === '' ? '#/' : `#/?${query}`;
}

/**
 * The address hash of the library.
 */
export const LIBRARY_HASH = '#/library';

/**
 * Opens an address of the page, as a link does: Back returns to the one before.
 */
export function openHash(hash: string): void {
  window.location.hash = hash;
}

/**
 * Makes the address name the view on screen without opening it again, so a copied link, a reload
 * and Back from the library all return to it.
 */
export function nameView(run: string, view: RunViewName): void {
  window.history.replaceState(window.history.state, '', runHash(run, view));
}

/**
 * The route on screen. `visit` counts the addresses opened so far.
 */
interface Visit {
  route: Route;
  visit: number;
}

let current: Visit = { route: parseRoute(window.location.hash), visit: 0 };

function subscribe(changed: () => void): () => void {
  const opened = () => {
    current = { route: parseRoute(window.location.hash), visit: current.visit + 1 };
    changed();
  };
  window.addEventListener('hashchange', opened);
  return () => window.removeEventListener('hashchange', opened);
}

/**
 * The route the address names, followed through links, Back and Forward. `visit` changes with each
 * address the user opens and not with `nameView`, so a page keyed by it opens fresh only for a new
 * address.
 */
export function useRoute(): Visit {
  return useSyncExternalStore(subscribe, () => current);
}
