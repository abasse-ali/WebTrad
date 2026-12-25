import { useEffect, useRef, useState, type RefObject } from 'react';
import { getChapter, getPage, getPages, listChapters, onDbChange } from './lib/db';
import type { Chapter, Page } from './lib/types';

/** Re-runs `load` whenever the record of the given chapter (or of any) changes. A page of it alone does not count: see usePages. */
function useDbQuery<T>(load: () => Promise<T>, chapterId: string | null, deps: unknown[]): T | undefined {
  const [value, setValue] = useState<T | undefined>(undefined);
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

/** The library as last read: a screen gone back to has its list at once, and is found where it was left. */
let known: Chapter[] | undefined;

export function useChapters(): Chapter[] | undefined {
  return useDbQuery(async () => (known = await listChapters()), null, []) ?? known;
}

/** `pages` with the fresh copies of some of them in their place (the others keep their identity: they are not drawn again). */
export function withFresh(pages: Page[], fresh: (Page | undefined)[]): Page[] {
  const byId = new Map(fresh.filter((p): p is Page => p !== undefined).map((p) => [p.id, p]));
  return byId.size > 0 ? pages.map((p) => byId.get(p.id) ?? p) : pages;
}

/**
 * The pages of a chapter, kept up to date. A page that changes is read again
 * alone: each step of a translation reloaded the images of the whole chapter
 * (tens of megabytes, on a phone).
 */
function usePages(id: string): Page[] | undefined {
  const [pages, setPages] = useState<Page[] | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    let all = true;
    const changed = new Set<string>();
    let waiting = false;
    // One reading at a time: an older one never lands on a newer one.
    let last: Promise<void> = Promise.resolve();
    const read = async () => {
      waiting = false;
      if (!alive) return;
      if (all) {
        all = false;
        changed.clear();
        const list = await getPages(id);
        if (alive) setPages(list);
        return;
      }
      const ids = [...changed];
      changed.clear();
      const fresh = await Promise.all(ids.map(getPage));
      if (alive) setPages((list) => list && withFresh(list, fresh));
    };
    const refresh = (delay: number) => {
      if (waiting) return;
      waiting = true;
      // Coalesce bursts of writes into one reading.
      setTimeout(() => (last = last.then(read).catch(() => undefined)), delay);
    };
    refresh(0);
    const off = onDbChange((change) => {
      if (change.record || (change.chapterId !== null && change.chapterId !== id)) return;
      if (change.pageId) changed.add(change.pageId);
      else all = true;
      refresh(30);
    });
    return () => {
      alive = false;
      off();
    };
  }, [id]);
  return pages;
}

export function useChapter(id: string): { chapter: Chapter | null | undefined; pages: Page[] | undefined } {
  const chapter = useDbQuery(async () => (await getChapter(id)) ?? null, id, [id]);
  return { chapter, pages: usePages(id) };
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
 * images: only the ones around the reader are decoded and lettered.
 */
export function useNearViewport<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    return observeNear(el, setNear);
  }, []);
  return [ref, near];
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
