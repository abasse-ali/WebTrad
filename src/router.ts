import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { PageHandoff } from './lib/importers';
import { prepareChapter } from './lib/opening';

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

/** A screen, whatever is in it: "series:<key>", "settings:voice"… */
export function screenOf(route: Route): string {
  if (route.name === 'reader') return `reader:${route.id}`;
  if (route.name === 'series') return `series:${route.key}`;
  return route.name === 'settings' ? `settings:${route.page ?? ''}` : route.name;
}

const address = () => (typeof window === 'undefined' ? '' : window.location.hash);
/** The address whose screen is shown: another one is asked for a moment before it comes. */
let shown = address();
/** That of the screen drawn out of sight meanwhile. */
let coming: string | null = null;
/** How far down each screen was when it was left. */
const left = new Map<string, number>();

/** Where a screen is found again. */
export const placeOf = (route: Route): number => left.get(screenOf(route)) ?? 0;

/** The longest a screen waits for the chapter that replaces it, and for the images of another screen. */
const PATIENCE = 700;
const IMAGES = 300;
/** A cover goes from its place in the library to the page of its manga, and back. */
const FLIGHT = 380;

/** The covers of the library and of the page of a manga are the same image: on screen it moves, instead of being replaced. */
function coverOf(route: Route, key: string): HTMLElement | undefined {
  if (route.name === 'series') return document.querySelector<HTMLElement>('.series-cover') ?? undefined;
  return [...document.querySelectorAll<HTMLElement>('[data-series]')].find((el) => el.dataset.series === key);
}

function change(show: () => void): void {
  const from = parseRoute(shown);
  const to = parseRoute(address());
  left.set(screenOf(from), window.scrollY);
  const key = from.name === 'library' && to.name === 'series' ? to.key : from.name === 'series' && to.name === 'library' ? from.key : undefined;
  const was = key !== undefined && !matchMedia('(prefers-reduced-motion: reduce)').matches ? coverOf(from, key)?.getBoundingClientRect() : undefined;
  shown = address();
  coming = null;
  if (!was || was.bottom < 0) return show();
  // The other screen is there at once, whole; the cover alone moves in it.
  flushSync(show);
  const cover = coverOf(to, key!);
  const is = cover?.getBoundingClientRect();
  if (!cover?.animate || !is?.width || is.bottom < 0 || is.top > window.innerHeight) return;
  const transform = `translate(${was.left - is.left}px, ${was.top - is.top}px) scale(${was.width / is.width})`;
  cover.animate([{ transform, transformOrigin: '0 0', zIndex: 5 }, { transform: 'none', transformOrigin: '0 0', zIndex: 5 }], { duration: FLIGHT, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
}

/** Draws a screen out of sight, and waits for the images it starts with. */
async function drawn(draw: () => void): Promise<void> {
  coming = address();
  flushSync(draw);
  const images = [...document.querySelectorAll<HTMLImageElement>('.coming img')].filter((i) => i.loading !== 'lazy');
  await Promise.all(images.map((i) => i.decode().catch(() => undefined)));
}

const late = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let turn = 0;

function subscribe(cb: () => void) {
  const onChange = () => {
    const mine = ++turn;
    const show = () => mine === turn && change(cb);
    const to = parseRoute(address());
    // The screen left stays until the one that replaces it can be shown whole: a chapter
    // once its first pages are there, the page of a manga with its images.
    if (to.name === 'reader') void Promise.race([prepareChapter(to.id), late(PATIENCE)]).then(show, show);
    else if (to.name === 'series') void Promise.race([drawn(cb), late(IMAGES)]).then(show, show);
    else show();
  };
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/** The screen shown and, for a moment, the one drawn out of sight that will replace it. */
export function useRoute(): { route: Route; coming?: Route } {
  const [now, next] = useSyncExternalStore(subscribe, () => (coming === null ? shown : `${shown}\n${coming}`)).split('\n');
  return { route: parseRoute(now), ...(next === undefined ? {} : { coming: parseRoute(next) }) };
}

/** A finger on the link of a chapter: it is got ready while the tap ends. */
export function prepareTouched(): void {
  document.addEventListener(
    'pointerdown',
    (e) => {
      const link = (e.target as Element | null)?.closest?.('a[href^="#/read/"]');
      const to = link && parseRoute(link.getAttribute('href')!);
      if (to?.name === 'reader') void prepareChapter(to.id);
    },
    { capture: true, passive: true },
  );
}

export function navigate(path: string): void {
  window.location.hash = path.startsWith('#') ? path : `#${path}`;
}
