/**
 * Chapters whose pages did not all come. The pages known to be missing are
 * asked for again by themselves: a little after the import, then each time
 * the chapter is opened. A chapter downloaded before the app kept count of
 * them is compared once with the page of the website, and the reader can ask
 * for it at any time ("Check the pages").
 *
 * A page found is put back in its place; only that page is then translated.
 */
import { useSyncExternalStore } from 'react';
import { translate, type MessageKey } from '../i18n';
import { addPages, getChapter, getPages, patchChapter, uid } from './db';
import { downloadPages, type Candidate, type ImportedImage, type MissingPage } from './download';
import { ImportError, isImageUrl, readChapterPage } from './importers';
import { logInfo, logWarn } from './log';
import { isNativeApp, pagesWithBrowser } from './native';
import { fileName } from './pick';
import { startWhenIdle } from './pipeline';
import { loadPosition, savePosition } from './progress';
import { browserLabels, isKnownBlocked, rememberBlocked } from './quick';
import { getSettings } from './settings';
import type { Chapter, Page } from './types';

/** What came of a search: pages put back, pages still missing; "unreadable" when the website could not be read. */
export interface Completed {
  result: 'whole' | 'added' | 'left' | 'unreadable';
  added: number;
  left: number;
}

const running = new Map<string, Promise<Completed>>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Is the app looking for the missing pages of this chapter now? */
export function useCompletion(id: string): { running: boolean } {
  const now = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => running.has(id),
  );
  return { running: now };
}

/** Place of a page in the list of its website, from the name of its file ("007-x.jpg" is the seventh). */
export function placeOf(page: Pick<Page, 'name'>): number | null {
  const m = /^(\d{3,})-/.exec(page.name);
  return m ? Number(m[1]) : null;
}

/** Is a number lacking between the pages (or before the first)? Some image was then left out when it was downloaded. */
export function hasHoles(pages: Pick<Page, 'name'>[]): boolean {
  const places = pages.map(placeOf);
  if (places.length === 0 || places.includes(null)) return false;
  return (places as number[]).some((n, i) => n !== i + 1);
}

/** The missing pages by the page they follow (its index; -1 before the first one), to show the reader where the holes are. */
export function gapsIn(pages: Pick<Page, 'name'>[], missing: MissingPage[] = []): Map<number, MissingPage[]> {
  const gaps = new Map<number, MissingPage[]>();
  const places = pages.map(placeOf);
  for (const m of missing) {
    let after = -1;
    places.forEach((n, i) => n !== null && n < m.n && (after = i));
    gaps.set(after, [...(gaps.get(after) ?? []), m]);
  }
  return gaps;
}

/**
 * Where each page of the chapter is in the list of the website: by its
 * address, else by the name of its file, else by the place it had.
 */
export function matchPages(pages: Pick<Page, 'name' | 'src'>[], urls: string[]): (number | null)[] {
  const names = urls.map(fileName);
  const mine = pages.map((p) => p.name.replace(/^\d{3,}-/, ''));
  const unique = new Set(names).size === names.length && new Set(mine).size === mine.length;
  const found = pages.map((p, i) => {
    const bySrc = p.src ? urls.indexOf(p.src) : -1;
    if (bySrc >= 0) return bySrc;
    const byName = unique ? names.indexOf(mine[i]) : -1;
    return byName >= 0 ? byName : null;
  });
  if (found.some((at) => at !== null)) return found;
  // Neither: websites that name every file alike, or by a code that changes.
  // The places alone say nothing of a chapter cut another way since (20 pages, then 60 slices).
  const places = pages.map(placeOf);
  const alike = Math.abs(urls.length - Math.max(0, ...places.map((n) => n ?? 0))) <= Math.max(3, pages.length * 0.2);
  return alike && places.every((n) => n !== null && n <= urls.length) ? places.map((n) => n! - 1) : found;
}

/** The order of the pages once the new ones are in; a page the website no longer lists stays after the one it followed. */
export function inOrder<T extends { id: string }>(pages: T[], at: (number | null)[], added: { id: string; at: number }[]): string[] {
  let last = -1;
  const all = pages.map((p, i) => ({ id: p.id, at: (last = at[i] ?? last + 0.001) }));
  return [...all, ...added].sort((a, b) => a.at - b.at).map((p) => p.id);
}

/** The addresses of the pages on the website, now. */
async function listOf(chapter: Chapter, wall: boolean): Promise<{ urls: string[]; page?: string } | null> {
  const origin = chapter.origin;
  if (!origin || isImageUrl(origin)) return null;
  const outOfSight = async () => {
    const found = await pagesWithBrowser(origin, browserLabels((key: MessageKey) => translate(getSettings().uiLang, key)));
    return found && { urls: found.images, page: found.page };
  };
  if (isNativeApp() && isKnownBlocked(origin)) return outOfSight();
  try {
    const page = await readChapterPage(origin, getSettings().corsProxy);
    return page && { urls: page.images };
  } catch (err) {
    if (!(err instanceof ImportError && err.code === 'PAGE_BLOCKED')) throw err;
    rememberBlocked(origin);
    if (!isNativeApp() || !wall) throw err;
    return outOfSight();
  }
}

/** A page added above the place where the reader is must not move it. */
function keepPosition(chapterId: string, before: Page[], order: string[]): void {
  const pos = loadPosition(chapterId);
  const page = pos && before.find((p) => p.index === pos.page);
  const now = page ? order.indexOf(page.id) : -1;
  if (pos && now >= 0 && now !== pos.page) savePosition(chapterId, { ...pos, page: now });
}

/**
 * Asks again for the pages a chapter lacks (`look`: after comparing it with
 * the page of the website; `wall`: even behind an anti-bot wall, with the
 * browser of the app). One search at a time for a chapter.
 */
export function completeChapter(id: string, look = false, wall = true): Promise<Completed> {
  let job = running.get(id);
  if (!job) {
    job = complete(id, look, wall).finally(() => {
      running.delete(id);
      changed();
    });
    running.set(id, job);
    changed();
  }
  return job;
}

async function complete(id: string, look: boolean, wall: boolean): Promise<Completed> {
  const whole: Completed = { result: 'whole', added: 0, left: 0 };
  const chapter = await getChapter(id);
  if (!chapter) return whole;
  const pages = await getPages(id);
  let at: (number | null)[] = pages.map((p) => placeOf(p)).map((n) => (n === null ? null : n - 1));
  let wanted: MissingPage[] = chapter.missing ?? [];
  let referer = chapter.origin;
  if (look) {
    let list: { urls: string[]; page?: string } | null = null;
    try {
      list = await listOf(chapter, wall);
    } catch (err) {
      logWarn('import', `Pages de « ${chapter.title} » non vérifiées : ${(err as Error).message.slice(0, 160)}`);
    }
    if (!list || list.urls.length === 0) {
      if (wanted.length === 0) return { result: 'unreadable', added: 0, left: 0 };
    } else {
      referer = list.page ?? referer;
      const found = matchPages(pages, list.urls);
      const known = new Set(found.filter((n) => n !== null));
      if (known.size === 0 && wanted.length === 0) {
        // Nothing in common with the chapter kept here: another page, or the same one named anew.
        await patchChapter(id, { checkedAt: Date.now() }, false);
        return { result: 'unreadable', added: 0, left: 0 };
      }
      if (known.size > 0) {
        at = found;
        // Another numbering than the one of the import: the places of the pages still missing follow it.
        wanted = list.urls.flatMap((url, i) => (known.has(i) ? [] : [{ n: i + 1, url }]));
      }
    }
  }
  if (wanted.length === 0) {
    await patchChapter(id, { missing: undefined, checkedAt: Date.now() }, false);
    return whole;
  }
  const candidates: Candidate[] = wanted.map((m) => ({ url: m.url, fromPage: true, referer }));
  let images: ImportedImage[];
  let still: MissingPage[];
  try {
    const got = await downloadPages(candidates, { proxy: getSettings().corsProxy, further: false, usual: pages });
    images = got.images;
    still = got.missing;
  } catch {
    images = [];
    still = candidates.map((c, i) => ({ n: i + 1, url: c.url }));
  }
  const added: { page: Page; at: number }[] = images.map((image) => {
    const place = wanted[image.n! - 1].n;
    return {
      at: place - 1,
      page: {
        id: uid(),
        chapterId: id,
        index: 0,
        name: `${String(place).padStart(3, '0')}-${fileName(image.src!) || 'image'}`,
        src: image.src,
        width: image.width!,
        height: image.height!,
        blob: image.blob,
        status: chapter.raw ? 'done' : 'pending',
        bubbles: [],
      },
    };
  });
  const missing = still.map((m) => wanted[m.n - 1]);
  if (added.length > 0) {
    const order = inOrder(pages, at, added.map((a) => ({ id: a.page.id, at: a.at })));
    keepPosition(id, pages, order);
    await addPages(id, added.map((a) => a.page), order);
  }
  // (Taken for one in colour from a few pages: looked at again with the others.)
  const again = added.length > 0 && chapter.grey === false ? { grey: undefined } : {};
  await patchChapter(id, { missing: missing.length > 0 ? missing : undefined, checkedAt: Date.now(), ...again }, false);
  logInfo('import', `Pages de « ${chapter.title} » : ${added.length} retrouvée(s), ${missing.length} encore manquante(s)`, {
    numéros: added.map((a) => a.at + 1).join(', ').slice(0, 200) || undefined,
  });
  // Translated with the rest of the chapter, unless it waits for its opening.
  if (added.length > 0 && !chapter.raw && !(await getChapter(id))?.deferred) startWhenIdle(id);
  return { result: missing.length > 0 ? 'left' : added.length > 0 ? 'added' : 'whole', added: added.length, left: missing.length };
}

/** After an import: the missing pages asked for again by themselves, a few times, further and further apart. */
export function completeLater(id: string, waits = [20_000, 90_000, 300_000]): void {
  const [wait, ...rest] = waits;
  if (wait === undefined) return;
  setTimeout(async () => {
    try {
      if (!(await getChapter(id))?.missing?.length) return;
      await completeChapter(id);
      completeLater(id, rest);
    } catch {
      /* tried again when the chapter is opened */
    }
  }, wait);
}

/** Between two tries by itself, when a chapter is opened. */
const AGAIN_MS = 60_000;

/**
 * A chapter just opened: its missing pages are asked for again; one
 * downloaded before they were counted is compared with the page of the
 * website, once. Behind an anti-bot wall that opens the browser of the app,
 * which may ask for a tap: only for a chapter that has holes.
 */
export async function completeOnOpen(chapter: Chapter, pages: Page[]): Promise<void> {
  if (navigator.onLine === false || Date.now() - (chapter.checkedAt ?? 0) < AGAIN_MS) return;
  if (chapter.missing?.length) await completeChapter(chapter.id);
  else if (!chapter.checkedAt && chapter.origin && !isImageUrl(chapter.origin) && (hasHoles(pages) || !isKnownBlocked(chapter.origin))) {
    await completeChapter(chapter.id, true, hasHoles(pages));
  }
}

/** The reader does not want to be told again (the picture is broken on the website itself). */
export async function forgetMissing(id: string): Promise<void> {
  await patchChapter(id, { missing: undefined, checkedAt: Date.now() }, false);
}
