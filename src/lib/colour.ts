/**
 * Colour for the pages that have none: which series are read in colour and
 * with which luck (kept on the device), whether a chapter is in black and
 * white, and the painter, which colours its pages one after the other while it
 * is open, the one being read first (tintpage.ts). A page is never changed: its
 * colours are a layer kept beside it, put over it or not.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { bytesOf } from './bytes';
import { getChapter, getPagesById, patchChapter, patchPage } from './db';
import { erasedOf, type Erased } from './layout';
import { logInfo, logWarn } from './log';
import { greyPage, studyPage, tintPage } from './pagework';
import { seriesOf } from './series';
import type { Known } from './tint';
import { trueOnes } from './tintluck';
import { getSettings, useSettings } from './settings';
import type { Chapter, Page } from './types';

/** What makes the layers: with another number, those already made are made again. */
export const TINT_V = 2;

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Something kept on the device for each series, by its key; `most`: for that many of them, the last ones. */
class Kept<T> {
  private all: Record<string, T> = {};
  private written = '{}';

  constructor(
    private readonly key: string,
    private readonly most = Infinity,
  ) {}

  of(series: string): T | undefined {
    return this.read()[series];
  }

  set(series: string, value: T): void {
    const { [series]: _, ...others } = this.read();
    const names = Object.keys(others);
    for (const name of names.slice(0, Math.max(0, names.length + 1 - this.most))) delete others[name];
    this.all = { ...others, [series]: value };
    try {
      const now = JSON.stringify(this.all);
      localStorage.setItem(this.key, now);
      this.written = now;
    } catch {
      /* kept until the app is closed */
    }
    listeners.forEach((l) => l());
  }

  private read(): Record<string, T> {
    try {
      const now = localStorage.getItem(this.key) ?? '{}';
      if (now === this.written) return this.all;
      this.written = now;
      const kept: unknown = JSON.parse(now);
      this.all = kept && typeof kept === 'object' && !Array.isArray(kept) ? (kept as Record<string, T>) : {};
    } catch {
      /* as it was */
    }
    return this.all;
  }
}

/** The series something was chosen for (1: in colour; 0: as drawn). */
const chosen = new Kept<0 | 1>('webtrad.colour');
/** How many times other colours were asked for a series. */
const again = new Kept<number>('webtrad.colour.again');
/** What is known of the series coloured last, with which luck (tint.ts), and what was looked at to know it: covers, chapters. */
const things = new Kept<{ v: number; luck: number; known: number[]; seen?: string[] }>('webtrad.colour.known', 40);

const keyOf = (title: string) => seriesOf(title).key || title;

/** Whether the black and white pages of this series are shown in colour. */
export const inColour = (title: string): boolean => (chosen.of(keyOf(title)) ?? (getSettings().colour ? 1 : 0)) === 1;

export const setInColour = (title: string, on: boolean): void => chosen.set(keyOf(title), on ? 1 : 0);

/** The lucks there are: likely colours, varied, unlike from one to the next, each looked at on some pages (tools/colour/lucks.mjs). */
export const LUCKS = [76, 267, 210, 139, 231, 61, 229, 380, 393, 342, 131, 388, 276, 29, 227, 53];

/**
 * The luck of a series: what draws the colours that nothing on its pages
 * tells (tint.ts). The same for all its chapters; the next one when other
 * colours are asked.
 */
export function luckOf(title: string): number {
  const key = keyOf(title);
  let n = 0x811c9dc5;
  for (const c of key) n = Math.imul(n ^ c.codePointAt(0)!, 0x01000193);
  return LUCKS[((n >>> 0) + (again.of(key) ?? 0)) % LUCKS.length];
}

const thingsOf = (title: string) => {
  const kept = things.of(keyOf(title));
  return kept?.v === TINT_V ? kept : undefined;
};

/** What is known of the colours of a series, drawn with this luck (with another one, only what its pictures in colour told). */
function knownOf(title: string, luck: number): Known {
  const kept = thingsOf(title);
  const known = Float32Array.from(kept?.known ?? []);
  return kept?.luck === luck ? known : trueOnes(known);
}

const remember = (title: string, luck: number, known: Known, seen = thingsOf(title)?.seen): void =>
  things.set(keyOf(title), { v: TINT_V, luck, known: Array.from(known, (n) => Math.round(n * 1000) / 1000), ...(seen ? { seen } : {}) });

/** The first pages of a chapter, often in colour in a volume; how many that are so is enough to know its colours. */
const FIRST = 6;
const ENOUGH = 3;
/** Covers and chapters a series remembers having looked at. */
const SEEN = 80;

/**
 * Looks at what shows the true colours of a series before any of its pages is
 * painted: its cover, the pages in colour this chapter starts with. Once for each.
 */
async function lookAtColours(chapter: Chapter): Promise<void> {
  const { title, id, seriesCover } = chapter;
  const cover = seriesCover?.startsWith('data:') ? seriesCover : undefined;
  const seen = thingsOf(title)?.seen ?? [];
  const image = cover && `${cover.length} ${cover.slice(-24)}`;
  let known: Known | undefined;
  const found: string[] = [];
  const look = async (source: Page | { blob: Blob }, name: string) => {
    const now = await studyPage(source, { luck: 0, known: known ?? knownOf(title, luckOf(title)) }).catch(() => undefined);
    if (now) found.push(name);
    return (known = now ?? known) === now && Boolean(now);
  };
  if (cover && !seen.includes(image!)) await look({ blob: new Blob([bytesOf(cover.slice(cover.indexOf(',') + 1))], { type: 'image/jpeg' }) }, 'couverture');
  const first = seen.includes(id) ? [] : await getPagesById(chapter.pageIds.slice(0, FIRST));
  let coloured = 0;
  for (const page of first) if (coloured < ENOUGH && !page.hollow && (await look(page, `page ${page.index + 1}`))) coloured++;
  // (Pages not downloaded yet: looked at again another time.)
  const now = [...new Set([...seen, ...(image ? [image] : []), ...(first.some((p) => p.hollow) ? [] : [id])])].slice(-SEEN);
  if (known || now.length !== seen.length) remember(title, luckOf(title), known ?? knownOf(title, luckOf(title)), now);
  if (found.length) logInfo('job', `Couleurs retrouvées : ${found.join(', ')}`);
}

/** The chapters whose colours were looked for since the app was opened. */
const looked = new Map<string, Promise<void>>();

function coloursLooked(id: string): Promise<void> {
  let done = looked.get(id);
  if (!done)
    looked.set(
      id,
      (done = getChapter(id)
        .then((c) => c && lookAtColours(c))
        .catch((err: Error) => logWarn('job', `Couleurs de la série non retrouvées : ${err.message.slice(0, 160)}`))),
    );
  return done;
}

/** Other colours for a series: those of its pages are made again. */
export const otherColours = (title: string): void => again.set(keyOf(title), (again.of(keyOf(title)) ?? 0) + 1);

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
const fits = (tint: Page['tint'], page: Page, luck: number): boolean =>
  tint?.v === TINT_V && (!tint.layer || (tint.luck === luck && (page.status !== 'done' || (tint.of ?? 0) === markOf(page))));

/** Those made for a page read before it had them. */
const made = new WeakMap<Page, Page['tint']>();

/** The colours of a page of the series of this `title`, made now when it has none that fit, and kept; undefined: the device cannot make them. */
export async function coloursOf(page: Page, title: string, signal: AbortSignal = NEVER): Promise<Page['tint']> {
  const luck = luckOf(title);
  const kept = [page.tint, made.get(page)].find((t) => fits(t, page, luck));
  if (kept) return kept;
  await coloursLooked(page.chapterId);
  const tinted = await tintPage(page, erasedOn(page), { luck, known: knownOf(title, luck) }, signal);
  if (tinted === undefined) return undefined;
  if (tinted && luckOf(title) === luck) remember(title, luck, tinted.known);
  const of = markOf(page);
  const tint = { v: TINT_V, ...(tinted ? { layer: tinted.layer, luck } : {}), ...(tinted && of ? { of } : {}) };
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

/** A page as it is now, and the luck it is to be coloured with. */
const asIs = (page: Page, luck: number): string => `${page.id} ${markOf(page)} ${luck}`;

/** The most useful page to colour next, but those already `tried` as they are. */
const nextOf = (pages: Page[], current: number, luck: number, tried: Set<string>): Page | undefined =>
  paintOrder(pages.length, current)
    .map((i) => pages[i])
    .find((p) => !p.hollow && !fits(p.tint, p, luck) && !tried.has(asIs(p, luck)));

/**
 * Colours the pages one at a time, always the most useful one next, until all
 * of them are done or `signal` ends it. False: the device cannot do it.
 */
export async function paintAll(
  pages: () => Page[],
  current: () => number,
  title: string,
  signal: AbortSignal,
  paint: (page: Page, title: string, signal: AbortSignal) => Promise<unknown> = coloursOf,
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
    const luck = luckOf(title);
    const next = nextOf(pages(), current(), luck, tried);
    if (!next) break;
    tried.add(asIs(next, luck));
    busy = true;
    mark();
    const colours = await paint(next, title, signal).catch((err: unknown) => void (why = err));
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
  for (const page of await getPagesById(chapter.pageIds.slice(0, AHEAD))) if (!signal.aborted) await coloursOf(page, chapter.title, signal);
}

export interface Colours {
  /** The chapter is in black and white: it can be coloured. */
  possible: boolean;
  /** Its colours are shown. */
  on: boolean;
  set: (on: boolean) => void;
  /** Other ones for the whole series. */
  others: () => void;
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
  const luck = useSyncExternalStore(subscribe, () => luckOf(title));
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
  /** Called when the pages change: a page translated since is coloured again, without the letters now off its drawing. And when other colours are asked. */
  const changed = useRef<(() => void) | undefined>(undefined);
  useEffect(() => changed.current?.(), [pages, luck]);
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
        if (nextOf(now(), at(), luckOf(title), tried)) {
          setRunning(true);
          const able = await paintAll(now, at, title, signal, coloursOf, tried);
          if (signal.aborted) return;
          setRunning(false);
          if (!able) {
            setFailed(true);
            setInColour(title, false);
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
  }, [active, id, title]);

  const set = useCallback((next: boolean) => setInColour(title, next), [title]);
  const others = useCallback(() => otherColours(title), [title]);
  const done = running ? pages!.filter((p) => p.tint?.v === TINT_V && (!p.tint.layer || p.tint.luck === luck)).length : 0;
  return {
    possible: grey === true,
    on: on && grey === true,
    set,
    others,
    painting: running && done < pages!.length ? { done, total: pages!.length } : null,
    failed,
  };
}
