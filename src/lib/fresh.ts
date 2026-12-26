/**
 * New chapters, looked for on the websites the chapters came from: the page
 * of a series' last chapter is read again, to see whether it now leads to
 * another one; else the address with the next number is tried. Nothing is
 * downloaded: the chapter found is offered in the library.
 *
 * On its own at most every few hours, for the series read lately and the
 * websites that let the page be read; for all of them when the reader asks.
 */
import { useSyncExternalStore } from 'react';
import { translate, type MessageKey } from '../i18n';
import { sameSeries } from './batch';
import { listChapters, patchChapter } from './db';
import { fetchAny, findNextChapterUrl, ImportError, isImageUrl, pagesInHtml, titleFromHtml } from './importers';
import { logInfo } from './log';
import { isNativeApp, peekWithBrowser } from './native';
import { browserLabels, isKnownBlocked, rememberBlocked } from './quick';
import { groupBySeries, guessNextUrl, seriesOf } from './series';
import { getSettings } from './settings';
import type { Chapter } from './types';

/** How often the app looks by itself, and for how long a series is one "read lately". */
const EVERY = 6 * 3_600_000;
const LATELY = 45 * 24 * 3_600_000;
/** One website is not waited for longer than this. */
const PATIENCE = 45_000;
const KEY = 'webtrad.fresh.v1';

export interface FreshState {
  running: boolean;
  done: number;
  total: number;
  /** After a search the reader asked for: the series with a new chapter, and how many could not be looked at. */
  result?: { found: string[]; failed: number };
}

let state: FreshState = { running: false, done: 0, total: 0 };
const listeners = new Set<() => void>();

function set(next: FreshState): void {
  state = next;
  listeners.forEach((l) => l());
}

export function useFresh(): FreshState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** The chapter after the last one of a series, found by a search and not imported yet. */
export function newChapter(items: Chapter[]): string | undefined {
  const last = items[items.length - 1];
  return last?.nextFoundAt && last.nextUrl && !items.some((c) => c.origin === last.nextUrl) ? last.nextUrl : undefined;
}

/** The last chapters after which their website had nothing yet. */
export function lastOnes(chapters: Chapter[]): Chapter[] {
  return groupBySeries(chapters)
    .map((g) => g.items[g.items.length - 1])
    .filter((c) => !c.nextUrl && c.origin !== undefined && !isImageUrl(c.origin));
}

export interface PageSeen {
  title: string;
  /** Link to the chapter after it. */
  next?: string;
  /** Images that look like a chapter's. */
  images: number;
}

/** A page of a website, without its images. */
async function see(url: string, signal: AbortSignal): Promise<PageSeen | null> {
  const outOfSight = () => peekWithBrowser(url, browserLabels((key: MessageKey) => translate(getSettings().uiLang, key)));
  if (isNativeApp() && isKnownBlocked(url)) return outOfSight();
  try {
    const { res } = await fetchAny(url, 'page', getSettings().corsProxy, signal);
    const html = await res.text();
    const { pages, other = [] } = pagesInHtml(html, url);
    return { title: titleFromHtml(html), next: findNextChapterUrl(html, url), images: Math.max(pages.length, other.length) };
  } catch (err) {
    if (!(err instanceof ImportError && err.code === 'PAGE_BLOCKED')) throw err;
    rememberBlocked(url);
    if (!isNativeApp()) throw err;
    return outOfSight();
  }
}

/** The address of the chapter that follows `chapter` on its website, when there is one now. */
export async function followingOf(chapter: Chapter, look: (url: string) => Promise<PageSeen | null>): Promise<string | undefined> {
  const page = await look(chapter.origin!);
  if (page?.next) return page.next;
  const number = seriesOf(chapter.title).number;
  const guess = guessNextUrl(chapter.origin!);
  if (number === null || !guess) return undefined;
  // Websites answer with their home page for a chapter that does not exist: its title must be the next one's.
  const after = await look(guess).catch(() => null);
  const found = after && seriesOf(after.title).number;
  return after && after.images >= 3 && found !== null && found > number && found <= number + 1 && sameSeries(after.title, chapter.title) ? guess : undefined;
}

function lastSearch(): number {
  try {
    return Number(localStorage.getItem(KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
}

/** Looks for new chapters: by itself (`asked` false: seldom, quietly) or because the reader asked. */
export async function lookForNew(asked: boolean): Promise<void> {
  const now = Date.now();
  if (state.running || navigator.onLine === false || (!asked && now - lastSearch() < EVERY)) return;
  set({ running: true, done: 0, total: 0 });
  const found: string[] = [];
  let failed = 0;
  try {
    const list = lastOnes(await listChapters()).filter((c) => asked || (now - c.updatedAt < LATELY && !isKnownBlocked(c.origin!)));
    try {
      localStorage.setItem(KEY, String(now));
    } catch {
      /* looked for again next time */
    }
    for (const [done, chapter] of list.entries()) {
      set({ running: true, done, total: list.length });
      try {
        const next = await followingOf(chapter, (url) => see(url, AbortSignal.timeout(PATIENCE)));
        if (!next) continue;
        await patchChapter(chapter.id, { nextUrl: next, nextFoundAt: now }, false);
        found.push(seriesOf(chapter.title).name || chapter.title);
      } catch {
        failed++;
      }
    }
    if (list.length > 0) logInfo('import', `Nouveaux chapitres : ${found.length} trouvé(s) sur ${list.length} série(s)`, { séries: found.join(', ') || undefined, illisibles: failed || undefined, demandé: asked });
  } finally {
    set({ running: false, done: 0, total: 0, ...(asked ? { result: { found, failed } } : {}) });
  }
}

export function forgetResult(): void {
  if (state.result) set({ ...state, result: undefined });
}
