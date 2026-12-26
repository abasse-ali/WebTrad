/**
 * Colour for the pages that have none: which series are read in colour (kept
 * on the device), whether a chapter is in black and white, and the painter,
 * which colours its pages one after the other while it is open, the one being
 * read first (tintpage.ts). A page is never changed: its colours are a layer
 * kept beside it, put over it or not.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getChapter, getPagesById, patchChapter, patchPage } from './db';
import { erasedOf, type Erased } from './layout';
import { logInfo, logWarn } from './log';
import { greyPage, tintPage } from './pagework';
import { seriesOf } from './series';
import { getSettings, useSettings } from './settings';
import type { Chapter, Page } from './types';

/** What makes the layers: with another number, those already made are made again. */
export const TINT_V = 1;

const KEY = 'webtrad.colour';

/** The series something was chosen for (1: in colour; 0: as drawn), and what it was read from. */
let chosen: Record<string, 0 | 1> = {};
let written = '{}';
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function read(): Record<string, 0 | 1> {
  try {
    const now = localStorage.getItem(KEY) ?? '{}';
    if (now === written) return chosen;
    written = now;
    const kept: unknown = JSON.parse(now);
    chosen = kept && typeof kept === 'object' && !Array.isArray(kept) ? (kept as Record<string, 0 | 1>) : {};
  } catch {
    /* as it was */
  }
  return chosen;
}

const keyOf = (title: string) => seriesOf(title).key || title;

/** Whether the black and white pages of this series are shown in colour. */
export const inColour = (title: string): boolean => (read()[keyOf(title)] ?? (getSettings().colour ? 1 : 0)) === 1;

export function setInColour(title: string, on: boolean): void {
  chosen = { ...read(), [keyOf(title)]: on ? 1 : 0 };
  try {
    localStorage.setItem(KEY, JSON.stringify(chosen));
    written = JSON.stringify(chosen);
  } catch {
    /* kept until the app is closed */
  }
  listeners.forEach((l) => l());
}

/** Pages looked at to tell whether a chapter is in black and white. Not its first ones: a manga often starts in colour. */
export const samples = (count: number): number[] => [...new Set([0.35, 0.6, 0.85].map((at) => Math.floor(count * at)))].filter((i) => i < count);

/** Whether a chapter is in black and white: looked at once, then kept in its record; undefined: its pages could not be read. */
async function greyChapter(chapter: Chapter): Promise<boolean | undefined> {
  if (chapter.grey !== undefined) return chapter.grey;
  const { pageIds } = chapter;
  const seen: boolean[] = [];
  // (One at a time: the long pages of a webtoon take much memory.)
  for (const page of await getPagesById(samples(pageIds.length).map((i) => pageIds[i])))
    await greyPage(page).then((g) => seen.push(g), () => undefined);
  if (seen.length === 0) return undefined;
  const grey = seen.filter(Boolean).length * 2 >= seen.length;
  await patchChapter(chapter.id, { grey }, false);
  return grey;
}

/** The pages in the order they are coloured: the one being read, those that come next, the one before, then all the others. */
export function paintOrder(count: number, current: number): number[] {
  const order = [current, current + 1, current + 2, current + 3, current - 1];
  for (let i = current + 4; i < count; i++) order.push(i);
  for (let i = Math.min(current, count) - 2; i >= 0; i--) order.push(i);
  return order.filter((i) => i >= 0 && i < count);
}

const NEVER = new AbortController().signal;

/** What hides the letters taken off the drawing of a page. (On the white of a bubble there is nothing to colour, with or without them.) */
const erasedOn = (page: Page): Erased[] =>
  page.bubbles.flatMap((b) => {
    const e = erasedOf(b, page);
    return e && (e.patch || !b.area || !/^#([ef][\da-f]){3}$/i.test(e.fill)) ? [e] : [];
  });

/** Tells which letters are off the drawing of a page; 0: none. */
const markOf = (page: Page): number =>
  erasedOn(page).reduce((mark, { x, y, w, h, patch }) => [x, y, w, h, patch?.length ?? 1].reduce((m, v) => (Math.imul(m, 31) + Math.round(v)) | 0, mark), 0);

/** Whether these are the colours of a page as it is now: its texts taken off since, theirs would still spell them. */
const fits = (tint: Page['tint'], page: Page): boolean => tint?.v === TINT_V && (!tint.layer || page.status !== 'done' || (tint.of ?? 0) === markOf(page));

/** Those made for a page read before it had them. */
const made = new WeakMap<Page, Page['tint']>();

/** The colours of a page, made now when it has none that fit, and kept; undefined: the device cannot make them. */
export async function coloursOf(page: Page, signal: AbortSignal = NEVER): Promise<Page['tint']> {
  const kept = [page.tint, made.get(page)].find((t) => fits(t, page));
  if (kept) return kept;
  const layer = await tintPage(page, erasedOn(page), signal);
  if (layer === undefined) return undefined;
  const of = markOf(page);
  const tint = { v: TINT_V, ...(layer ? { layer } : {}), ...(layer && of ? { of } : {}) };
  made.set(page, tint);
  await patchPage(page.id, { tint });
  return tint;
}

/** Pages in a row that could not be coloured before it is given up. */
const GIVE_UP = 3;

/**
 * Kept while a page is being coloured. Found when the app starts, the app
 * died doing it (a device short of memory): twice in a row, it is given up,
 * or the chapter could not be opened any more.
 */
const BUSY = 'webtrad.colour.busy';
const DEATHS = 2;
let busy = false;
let deaths: number | undefined;

function mark(): void {
  try {
    // (Closed by iOS while out of sight: that is no failure.)
    if (busy && !(typeof document !== 'undefined' && document.hidden)) localStorage.setItem(BUSY, String((deaths ?? 0) + 1));
    else localStorage.removeItem(BUSY);
  } catch {
    /* not kept */
  }
}

function died(): number {
  if (deaths === undefined) {
    try {
      deaths = Number(localStorage.getItem(BUSY)) || 0;
    } catch {
      deaths = 0;
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', mark);
  }
  return deaths;
}

/** A page as it is now. */
const asIs = (page: Page): string => `${page.id} ${markOf(page)}`;

/** The most useful page to colour next, but those already `tried` as they are. */
const nextOf = (pages: Page[], current: number, tried: Set<string>): Page | undefined =>
  paintOrder(pages.length, current)
    .map((i) => pages[i])
    .find((p) => !p.hollow && !fits(p.tint, p) && !tried.has(asIs(p)));

/**
 * Colours the pages one at a time, always the most useful one next, until all
 * of them are done or `signal` ends it. False: the device cannot do it.
 */
export async function paintAll(
  pages: () => Page[],
  current: () => number,
  signal: AbortSignal,
  paint: (page: Page, signal: AbortSignal) => Promise<unknown> = coloursOf,
  tried = new Set<string>(),
): Promise<boolean> {
  const start = performance.now();
  let done = 0;
  let failed = 0;
  let why: unknown;
  if (died() >= DEATHS) {
    deaths = 0;
    mark();
    logWarn('job', 'Mise en couleur arrêtée : l’app s’est fermée deux fois pendant qu’elle travaillait');
    return false;
  }
  while (!signal.aborted && failed < GIVE_UP) {
    const next = nextOf(pages(), current(), tried);
    if (!next) break;
    tried.add(asIs(next));
    busy = true;
    mark();
    const colours = await paint(next, signal).catch((err: unknown) => void (why = err));
    busy = false;
    deaths = 0;
    mark();
    if (signal.aborted) break;
    if (colours) done++;
    failed = colours ? 0 : failed + 1;
  }
  // (One alone: a page translated since.)
  if (done > 1) logInfo('job', `Mise en couleur : ${done} page(s)`, { 'ms par page': Math.round((performance.now() - start) / done) });
  if (failed >= GIVE_UP) logWarn('job', `Mise en couleur impossible${why instanceof Error ? ` : ${why.message.slice(0, 160)}` : ''}`);
  return failed < GIVE_UP;
}

/** Pages of the next chapter coloured ahead. */
const AHEAD = 3;

/** The first pages of the chapter that comes next: it opens in colour. */
async function paintNext(id: string, signal: AbortSignal): Promise<void> {
  const chapter = await getChapter(id);
  if (!chapter || !inColour(chapter.title) || !(await greyChapter(chapter))) return;
  for (const page of await getPagesById(chapter.pageIds.slice(0, AHEAD))) if (!signal.aborted) await coloursOf(page, signal);
}

export interface Colours {
  /** The chapter is in black and white: it can be coloured. */
  possible: boolean;
  /** Its colours are shown. */
  on: boolean;
  set: (on: boolean) => void;
  /** Pages coloured so far, while the others are. */
  painting: { done: number; total: number } | null;
  /** The device could not: it was switched off. */
  failed: boolean;
}

/** The chapter needs a moment to open before anything else is asked of the device. */
const SETTLED = 700;

/** The colours of the chapter being read: its pages are painted while it is open, then the first ones of the `next` one. */
export function useColours(chapter: Chapter | null | undefined, pages: Page[] | undefined, current: number, next: string | undefined): Colours {
  const title = chapter?.title ?? '';
  const id = chapter?.id;
  useSettings();
  const on = useSyncExternalStore(subscribe, () => title !== '' && inColour(title));
  const latest = useRef({ chapter, pages, current });
  latest.current = { chapter, pages, current };
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);
  const whole = Boolean(pages?.length);

  const grey = chapter?.grey;
  useEffect(() => {
    if (!id || grey !== undefined) return;
    const timer = setTimeout(() => void greyChapter(latest.current.chapter!).catch(() => undefined), on ? 0 : SETTLED);
    return () => clearTimeout(timer);
  }, [id, grey, on]);

  const active = on && grey === true && whole;
  const following = useRef(next);
  following.current = next;
  /** Called when the pages change: a page translated since is coloured again, without the letters now off its drawing. */
  const changed = useRef<(() => void) | undefined>(undefined);
  useEffect(() => changed.current?.(), [pages]);
  useEffect(() => {
    if (!active) return;
    const stop = new AbortController();
    const { signal } = stop;
    const tried = new Set<string>();
    const now = () => latest.current.pages ?? [];
    const at = () => latest.current.current;
    const timer = setTimeout(async () => {
      setFailed(false);
      for (let ahead = false; !signal.aborted; ) {
        if (nextOf(now(), at(), tried)) {
          setRunning(true);
          const able = await paintAll(now, at, signal, coloursOf, tried);
          if (signal.aborted) return;
          setRunning(false);
          if (!able) {
            setFailed(true);
            setInColour(latest.current.chapter!.title, false);
            return;
          }
        } else if (!ahead) {
          ahead = true;
          if (following.current) await paintNext(following.current, signal).catch(() => undefined);
        } else await new Promise<void>((go) => (changed.current = go));
      }
    }, 60);
    return () => {
      stop.abort();
      changed.current?.();
      clearTimeout(timer);
      setRunning(false);
    };
  }, [active, id]);

  const set = useCallback((next: boolean) => setInColour(title, next), [title]);
  const done = running ? pages!.filter((p) => p.tint?.v === TINT_V).length : 0;
  return {
    possible: grey === true,
    on: on && grey === true,
    set,
    painting: running && done < pages!.length ? { done, total: pages!.length } : null,
    failed,
  };
}
