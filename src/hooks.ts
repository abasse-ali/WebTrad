import { startTransition, useEffect, useRef, useState, type RefObject } from 'react';
import { getChapter, getPages, getPagesById, onDbChange, patchChapter } from './lib/db';
import { prepareChapter, takeOpening, withRead, type Opening } from './lib/opening';
import type { Chapter, Page } from './lib/types';

/** Re-runs `load` whenever the record of the given chapter (or of any) changes. A page of it alone does not count: see usePages. */
function useDbQuery<T>(load: () => Promise<T>, chapterId: string | null, deps: unknown[], first?: T): T | undefined {
  const [value, setValue] = useState<T | undefined>(first);
  useEffect(() => {
    let alive = true;
    let pending = false;
    const refresh = () => {
      if (pending) return;
      pending = true;
      // Coalesce bursts of writes into one reload.
      setTimeout(() => {
        pending = false;
        load().then((v) => alive && setValue(v));
      }, 30);
    };
    load().then((v) => alive && setValue(v));
    const off = onDbChange((change) => {
      if (change.pageId) return;
      if (chapterId === null || change.chapterId === null || change.chapterId === chapterId) refresh();
    });
    return () => {
      alive = false;
      off();
    };
  }, deps);
  return value;
}

/** `pages` with the fresh copies of some of them in their place (the others keep their identity: they are not drawn again). */
export function withFresh(pages: Page[], fresh: (Page | undefined)[]): Page[] {
  const byId = new Map(fresh.filter((p): p is Page => p !== undefined).map((p) => [p.id, p]));
  return byId.size > 0 ? pages.map((p) => byId.get(p.id) ?? p) : pages;
}

/** Pages read at once after those of the first screens: the first time, then each time. */
const READ_FIRST = 4;
const READ_NEXT = 12;

interface ReaderPages {
  /** What the reader shows: some of its pages may be hollow, or lacking at the end, while the chapter is read. */
  column?: Page[];
  /** All of it is there. */
  whole: boolean;
}

/**
 * The pages of a chapter, kept up to date. Those of the first screens are
 * there at once (opening.ts), the others follow. A page that changes is read
 * again alone: each step of a translation reloaded the images of the whole
 * chapter (tens of megabytes, on a phone).
 */
function usePages(id: string, opening: Opening | undefined): ReaderPages {
  const [state, setState] = useState<ReaderPages>({ column: opening?.column, whole: opening?.rest.length === 0 });
  useEffect(() => {
    let alive = true;
    let column = opening?.column;
    let whole = false;
    let all = false;
    const changed = new Set<string>();
    let waiting = false;
    const show = () => alive && setState({ column, whole });

    const readAll = async () => {
      all = false;
      changed.clear();
      column = await getPages(id);
      whole = true;
      show();
    };
    const readRest = async () => {
      const from = opening ?? (await prepareChapter(id));
      if (!from) return readAll();
      if (!opening) {
        takeOpening(id);
        column = from.column;
        show();
      }
      const { rest } = from;
      for (let k = 0, n = READ_FIRST; k < rest.length; k += n, n = READ_NEXT) {
        if (!alive || all) return;
        column = withRead(column!, await getPagesById(rest.slice(k, k + n)));
        show();
        // The screen has its turn.
        await new Promise((r) => setTimeout(r, 16));
      }
      if (from.changed === null) return readAll();
      from.changed.forEach((p) => changed.add(p));
      from.changed = new Set();
      column = column!.filter((p) => !p.hollow);
      whole = true;
      show();
      // Known from now on: the chapter is laid out at once the next time.
      const sizes = column.flatMap((p) => [p.width, p.height]);
      const { pageIds, sizes: were } = from.chapter;
      if (String(sizes) !== String(were) && String(pageIds) === String(column.map((p) => p.id))) await patchChapter(id, { sizes }, false);
    };
    const read = async () => {
      waiting = false;
      if (!alive) return;
      if (all || !whole) return readAll();
      const ids = [...changed];
      changed.clear();
      if (ids.length === 0) return;
      column = withFresh(column!, await getPagesById(ids));
      show();
    };
    // One reading at a time: an older one never lands on a newer one.
    let last: Promise<unknown> = readRest()
      .catch(readAll)
      .catch(() => undefined);
    const refresh = () => {
      if (waiting) return;
      waiting = true;
      // Coalesce bursts of writes into one reading.
      setTimeout(() => (last = last.then(read).catch(() => undefined)), 30);
    };
    void last.then(() => changed.size > 0 && refresh());
    const off = onDbChange((change) => {
      if (change.record || (change.chapterId !== null && change.chapterId !== id)) return;
      if (change.pageId) changed.add(change.pageId);
      else all = true;
      refresh();
    });
    return () => {
      alive = false;
      off();
    };
  }, [id, opening]);
  return state;
}

export interface OpenChapter {
  /** undefined: not read yet; null: there is no such chapter. */
  chapter: Chapter | null | undefined;
  /** The pages to show, from the first instant when it was got ready. */
  column: Page[] | undefined;
  /** All its pages, once they are read. */
  pages: Page[] | undefined;
  /** What was got ready before its screen came. */
  opening: Opening | undefined;
}

export function useChapter(id: string): OpenChapter {
  const [opening] = useState(() => takeOpening(id));
  const chapter = useDbQuery(async () => (await getChapter(id)) ?? null, id, [id], opening?.chapter);
  const { column, whole } = usePages(id, opening);
  return { chapter, column, pages: whole ? column : undefined, opening };
}

/** Object URL for a blob, revoked automatically. */
export function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

export function useStorageEstimate(deps: unknown[] = []): { usage: number; quota: number } | null {
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => {
    navigator.storage
      ?.estimate?.()
      .then((e) => setEstimate({ usage: e.usage ?? 0, quota: e.quota ?? 0 }))
      .catch(() => undefined);
  }, deps);
  return estimate;
}

// One observer for every page of the reader: a long chapter has dozens of them.
const nearCallbacks = new WeakMap<Element, (near: boolean) => void>();
let nearObserver: IntersectionObserver | null = null;

function observeNear(el: Element, cb: (near: boolean) => void): () => void {
  nearObserver ??= new IntersectionObserver(
    (entries) => entries.forEach((e) => nearCallbacks.get(e.target)?.(e.isIntersecting)),
    // Two screens above and below: content is ready before it scrolls into view.
    { rootMargin: '200% 0px' },
  );
  nearCallbacks.set(el, cb);
  nearObserver.observe(el);
  return () => {
    nearCallbacks.delete(el);
    nearObserver?.unobserve(el);
  };
}

/**
 * True while the element is on screen or close to it. Webtoon pages are huge
 * images: only the ones around the reader are decoded and lettered. `first`:
 * already known to be on screen.
 */
export function useNearViewport<T extends Element>(first = false): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [near, setNear] = useState(first);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    // Drawn a bit at a time, between two images of the scrolling.
    return observeNear(el, (is) => startTransition(() => setNear(is)));
  }, []);
  return [ref, near];
}

/** Calls `leave` when the screen is left: it is kept as it is (App.tsx), and must not be found again with a sheet open. */
export function useOnLeave(leave: () => void): void {
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => () => latest.current(), []);
}

/** Calls `onDismiss` on Escape or on a press outside the element, while `active`. */
export function useDismiss<T extends Element>(active: boolean, onDismiss: () => void): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const latest = useRef(onDismiss);
  latest.current = onDismiss;
  useEffect(() => {
    if (!active) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) latest.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') latest.current();
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [active]);
  return ref;
}
