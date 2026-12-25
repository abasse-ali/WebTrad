import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { PageHandoff } from './lib/importers';

export type Route =
  | { name: 'library' }
  | { name: 'new'; url?: string; handoff?: PageHandoff; key: string }
  | { name: 'settings'; page?: string }
  | { name: 'log' }
  | { name: 'reader'; id: string }
  | { name: 'series'; key: string };

export function parseRoute(hash: string): Route {
  const full = hash.replace(/^#\/?/, '');
  const mark = full.indexOf('?');
  const path = mark >= 0 ? full.slice(0, mark) : full;
  const [head, arg] = path.split('/');
  if (head === 'new') {
    const query = mark >= 0 ? full.slice(mark + 1) : '';
    const params = new URLSearchParams(query);
    const web = (v: string | null) => (v && /^https?:\/\//i.test(v) ? v : undefined);
    // "#/new?images=…&title=…&page=…&next=…": sent by the WebTrad bookmark.
    const images = (params.get('images') ?? '').split('\n').map((l) => l.trim()).filter((l) => web(l));
    if (images.length > 0) {
      return {
        name: 'new',
        key: query,
        handoff: { images, title: params.get('title') ?? undefined, page: web(params.get('page')), next: web(params.get('next')), cover: web(params.get('cover')) },
      };
    }
    // "#/new?url=…" opens the import screen on a chapter link.
    const url = web(params.get('url'));
    return url ? { name: 'new', url, key: query } : { name: 'new', key: '' };
  }
  // "#/settings?backup": where the links of older versions pointed.
  if (head === 'settings') return { name: 'settings', page: arg || (full.endsWith('?backup') ? 'storage' : undefined) };
  if (head === 'log') return { name: 'log' };
  if (head === 'read' && arg) return { name: 'reader', id: decodeURIComponent(arg) };
  if (head === 'series' && arg) return { name: 'series', key: decodeURIComponent(arg) };
  return { name: 'library' };
}

/** How far a screen is from the tabs of the bar. */
export function depthOf(route: Route): number {
  if (route.name === 'reader') return 2;
  return route.name === 'library' || (route.name === 'settings' && !route.page) ? 0 : 1;
}

let shown = parseRoute(typeof window === 'undefined' ? '' : window.location.hash);

/**
 * One screen melts into the other and, between the library and the page of a
 * manga, its cover flies from one to the other. The reader comes at once.
 */
function change(show: () => void): void {
  const from = shown;
  const to = (shown = parseRoute(window.location.hash));
  if (!('startViewTransition' in document) || from.name === 'reader' || to.name === 'reader' || matchMedia('(prefers-reduced-motion: reduce)').matches) return show();
  const root = document.documentElement;
  const tile = (key: string) => [...document.querySelectorAll<HTMLElement>('[data-series]')].find((el) => el.dataset.series === key);
  const flying: HTMLElement[] = [];
  const fly = (el: HTMLElement | undefined) => {
    if (!el) return;
    el.style.setProperty('view-transition-name', 'cover');
    flying.push(el);
  };
  if (from.name === 'library' && to.name === 'series') fly(tile(to.key));
  root.classList.add('melting');
  const land = () => {
    root.classList.remove('melting');
    for (const el of flying) el.style.removeProperty('view-transition-name');
  };
  const melt = document.startViewTransition(() => {
    flushSync(show);
    if (from.name === 'series' && to.name === 'library') fly(tile(from.key));
  });
  // (Skipped when the app is not on screen, or when another change follows at once.)
  melt.ready.catch(() => undefined);
  melt.updateCallbackDone.catch(() => undefined);
  melt.finished.then(land, land);
}

function subscribe(cb: () => void) {
  const onChange = () => change(cb);
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseRoute(hash);
}

export function navigate(path: string): void {
  window.location.hash = path.startsWith('#') ? path : `#${path}`;
}
