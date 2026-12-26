/**
 * The library held in memory. It is read once, then only the chapters whose
 * record changes are read again: the whole list, covers included, was read
 * and drawn anew at each page translated. A screen that comes back shows it
 * at once.
 */
import { useSyncExternalStore } from 'react';
import { getChapter, listChapters, onDbChange } from './db';
import type { Chapter } from './types';

let list: Chapter[] | undefined;
let reading: Promise<void> | undefined;
/** Those to read again; null: all of them. */
let changed: Set<string> | null = null;
let waiting: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const newestFirst = (all: Chapter[]) => all.sort((a, b) => b.updatedAt - a.updatedAt);

async function read(): Promise<void> {
  const ids = list && changed;
  changed = new Set();
  if (!ids) list = await listChapters();
  else if (ids.size > 0) {
    const fresh = await Promise.all([...ids].map((id) => getChapter(id)));
    list = newestFirst([...(list ?? []).filter((c) => !ids.has(c.id)), ...fresh.filter((c) => c !== undefined)]);
  } else return;
  listeners.forEach((l) => l());
}

/** One reading at a time: an older one never lands on a newer one. One that fails is done again a little later. */
let failed = 0;
const readNext = (): Promise<void> =>
  (reading = (reading ?? Promise.resolve())
    .then(read)
    .then(() => void (failed = 0))
    .catch(() => {
      changed = null;
      if (++failed < 5) setTimeout(readNext, 400 * failed);
    }));

function follow(): void {
  if (reading) return;
  void readNext();
  onDbChange(({ chapterId, pageId }) => {
    if (pageId) return;
    if (chapterId === null) changed = null;
    else changed?.add(chapterId);
    // Bursts of writes make one reading.
    waiting ??= setTimeout(() => {
      waiting = undefined;
      void readNext();
    }, 30);
  });
}

const subscribe = (l: () => void) => {
  follow();
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The chapters of the library, the last changed first; undefined until they are read. */
export const useChapters = (): Chapter[] | undefined => useSyncExternalStore(subscribe, () => list);

/** The chapters of the library, once they are read. */
export async function chaptersNow(): Promise<Chapter[]> {
  follow();
  await reading;
  return list ?? listChapters();
}
