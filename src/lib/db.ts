import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Chapter, Page, PageStatus } from './types';

export { uid } from './ids';

/**
 * A page as stored. Its image is kept as raw bytes, not as a Blob: on iPhone
 * the blobs of the database are files that WebKit loses when the app is
 * suspended ("Loading error.", "The object can not be found here."), while
 * bytes stored inline always read back. Pages saved by older versions still
 * hold a `blob`; they are converted the first time they are read.
 */
type StoredPage = Omit<Page, 'blob'> & { blob?: Blob; bytes?: ArrayBuffer; type?: string };

interface WebTradDB extends DBSchema {
  chapters: { key: string; value: Chapter; indexes: { updatedAt: number } };
  pages: { key: string; value: StoredPage; indexes: { chapterId: string } };
}

let dbPromise: Promise<IDBPDatabase<WebTradDB>> | null = null;

function db(): Promise<IDBPDatabase<WebTradDB>> {
  dbPromise ??= openDB<WebTradDB>('webtrad', 1, {
    upgrade(database) {
      const chapters = database.createObjectStore('chapters', { keyPath: 'id' });
      chapters.createIndex('updatedAt', 'updatedAt');
      const pages = database.createObjectStore('pages', { keyPath: 'id' });
      pages.createIndex('chapterId', 'chapterId');
    },
    // iOS closes the database of a suspended app: opened again on next use.
    terminated() {
      dbPromise = null;
    },
  });
  return dbPromise;
}

/**
 * Runs a database operation, once more on a fresh connection if iOS closed
 * the old one while the app was in the background ("Attempt to get records
 * from database without an in-progress transaction").
 */
async function again<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!/transaction|closing|closed|InvalidStateError|connection/i.test(`${(err as Error).name} ${(err as Error).message}`)) throw err;
    dbPromise = null;
    return run();
  }
}

// --- change notifications so every view stays in sync -------------------

/** What changed: one page of a chapter (`pageId`), its record alone (`record`), or all of it (null: every chapter). */
export interface DbChange {
  chapterId: string | null;
  pageId?: string;
  record?: boolean;
}

type Listener = (change: DbChange) => void;
const listeners = new Set<Listener>();

export function onDbChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(chapterId: string | null, part: Pick<DbChange, 'pageId' | 'record'> = {}): void {
  listeners.forEach((l) => l({ chapterId, ...part }));
}

// --- chapters -------------------------------------------------------------

export function listChapters(): Promise<Chapter[]> {
  return again(() => listChaptersOnce());
}

async function listChaptersOnce(): Promise<Chapter[]> {
  const all = await (await db()).getAll('chapters');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getChapter(id: string): Promise<Chapter | undefined> {
  return again(() => getChapterOnce(id));
}

async function getChapterOnce(id: string): Promise<Chapter | undefined> {
  return (await db()).get('chapters', id);
}

export function saveChapter(chapter: Chapter): Promise<void> {
  return again(() => saveChapterOnce(chapter));
}

async function saveChapterOnce(chapter: Chapter): Promise<void> {
  await (await db()).put('chapters', chapter);
  emit(chapter.id, { record: true });
}

export function patchChapter(id: string, patch: Partial<Chapter>, touch = true): Promise<void> {
  return again(() => patchChapterOnce(id, patch, touch));
}

async function patchChapterOnce(id: string, patch: Partial<Chapter>, touch = true): Promise<void> {
  const database = await db();
  const tx = database.transaction('chapters', 'readwrite');
  const chapter = await tx.store.get(id);
  if (chapter) {
    await tx.store.put({ ...chapter, ...patch, ...(touch ? { updatedAt: Date.now() } : {}) });
  }
  await tx.done;
  emit(id, { record: true });
}

export async function deleteChapter(id: string): Promise<void> {
  const database = await db();
  const tx = database.transaction(['chapters', 'pages'], 'readwrite');
  const pageKeys = await tx.objectStore('pages').index('chapterId').getAllKeys(id);
  await Promise.all(pageKeys.map((k) => tx.objectStore('pages').delete(k)));
  await tx.objectStore('chapters').delete(id);
  await tx.done;
  standing.delete(id);
  emit(id);
}

// --- pages ----------------------------------------------------------------

async function toStored(page: Page): Promise<StoredPage> {
  const { blob, ...rest } = page;
  return { ...rest, bytes: await blob.arrayBuffer(), type: blob.type || 'image/jpeg' };
}

/** The page with its image as a fresh in-memory blob (never a file that can vanish). */
async function fromStored(record: StoredPage): Promise<Page> {
  const { bytes, type, blob, ...rest } = record;
  if (bytes) return { ...rest, blob: new Blob([bytes], { type: type || 'image/jpeg' }) };
  // Saved by an older version: converted once, while its file still reads.
  try {
    const data = await blob!.arrayBuffer();
    const kind = blob!.type || 'image/jpeg';
    void (async () => {
      try {
        const database = await db();
        const tx = database.transaction('pages', 'readwrite');
        const current = await tx.store.get(record.id);
        if (current && !current.bytes) await tx.store.put({ ...current, blob: undefined, bytes: data, type: kind });
        await tx.done;
      } catch {
        /* converted next time */
      }
    })();
    return { ...rest, blob: new Blob([data], { type: kind }) };
  } catch {
    return { ...rest, blob: blob! };
  }
}

export function getPages(chapterId: string): Promise<Page[]> {
  return again(() => getPagesOnce(chapterId));
}

async function getPagesOnce(chapterId: string): Promise<Page[]> {
  const { store } = (await db()).transaction('pages');
  // One by one: asked for all together, they came as one answer, and the
  // screen stood still while the images of a whole chapter were copied.
  const keys = await store.index('chapterId').getAllKeys(chapterId);
  const records = (await Promise.all(keys.map((key) => store.get(key)))).filter((r) => r !== undefined);
  standing.set(chapterId, new Map(records.map((r) => [r.id, standingOf(r)])));
  const pages = await Promise.all(records.map(fromStored));
  return pages.sort((a, b) => a.index - b.index);
}

/** The ids of the pages of a chapter, in no order: they alone are read. */
export function pageKeys(chapterId: string): Promise<string[]> {
  return again(async () => (await db()).getAllKeysFromIndex('pages', 'chapterId', chapterId));
}

/** Some pages, in the order asked for (those that are not there left out). */
export function getPagesById(ids: string[]): Promise<Page[]> {
  return again(async () => {
    const { store } = (await db()).transaction('pages');
    const records = await Promise.all(ids.map((id) => store.get(id)));
    return Promise.all(records.filter((r) => r !== undefined).map(fromStored));
  });
}

/** How far a page is, how many lines of it are translated, and whether the device had to read them. */
export interface Standing {
  status: PageStatus;
  lines: number;
  byDevice: boolean;
}

/**
 * That of each page of the chapters met so far: known without reading the
 * pages again, images included (tens of megabytes, after each page translated).
 */
const standing = new Map<string, Map<string, Standing>>();

const standingOf = ({ status, bubbles, readBy }: Pick<Page, 'status' | 'bubbles' | 'readBy'>): Standing => ({
  status,
  lines: bubbles.filter((b) => b.translation?.trim() && b.seam !== 'prev').length,
  byDevice: readBy === 'device' && bubbles.length > 0,
});

function stands(page: Pick<Page, 'id' | 'chapterId' | 'status' | 'bubbles' | 'readBy'>): void {
  standing.get(page.chapterId)?.set(page.id, standingOf(page));
}

/** The pages of a chapter, by id: how far each is. */
export async function standings(chapterId: string): Promise<ReadonlyMap<string, Standing>> {
  if (!standing.has(chapterId)) await getPages(chapterId);
  return standing.get(chapterId) ?? new Map();
}

/** The pages of a chapter counted, as its record keeps them. */
export async function countPages(chapterId: string): Promise<NonNullable<Chapter['stats']>> {
  const all = [...(await standings(chapterId)).values()];
  return { total: all.length, done: all.filter((p) => p.status === 'done').length, errors: all.filter((p) => p.status === 'error').length };
}

/** The pages of a chapter from one number to another (from 0): the others are not read. */
export function getPagesAt(chapterId: string, from: number, to: number): Promise<Page[]> {
  return again(() => getPagesAtOnce(chapterId, from, to));
}

async function getPagesAtOnce(chapterId: string, from: number, to: number): Promise<Page[]> {
  if (to < from) return [];
  const database = await db();
  const ids = (await database.get('chapters', chapterId))?.pageIds.slice(from, to + 1) ?? [];
  const records = await Promise.all(ids.map((id) => database.get('pages', id)));
  if (records.every((r, i) => r?.index === from + i)) return Promise.all((records as StoredPage[]).map(fromStored));
  // (The list of the chapter does not say it.)
  return (await getPagesOnce(chapterId)).filter((p) => p.index >= from && p.index <= to);
}

export function getPage(id: string): Promise<Page | undefined> {
  return again(() => getPageOnce(id));
}

async function getPageOnce(id: string): Promise<Page | undefined> {
  const record = await (await db()).get('pages', id);
  return record ? fromStored(record) : undefined;
}

export function savePages(pages: Page[]): Promise<void> {
  return again(() => savePagesOnce(pages));
}

async function savePagesOnce(pages: Page[]): Promise<void> {
  const records = await Promise.all(pages.map(toStored));
  const database = await db();
  const tx = database.transaction('pages', 'readwrite');
  await Promise.all(records.map((p) => tx.store.put(p)));
  await tx.done;
  pages.forEach(stands);
  const chapterIds = new Set(pages.map((p) => p.chapterId));
  chapterIds.forEach((id) => emit(id));
}

/**
 * Pages put into a chapter: `order` is the whole chapter with them, `gone`
 * the ones they replace. All in one transaction: a chapter is never left
 * with two pages of the same number.
 */
export function addPages(chapterId: string, added: Page[], order: string[], gone: string[] = []): Promise<void> {
  return again(() => addPagesOnce(chapterId, added, order, gone));
}

async function addPagesOnce(chapterId: string, added: Page[], order: string[], gone: string[]): Promise<void> {
  const records = await Promise.all(added.map(toStored));
  const database = await db();
  const tx = database.transaction(['chapters', 'pages'], 'readwrite');
  const store = tx.objectStore('pages');
  let leaving = 0;
  for (const id of gone) {
    if ((await store.get(id))?.status === 'done') leaving++;
    await store.delete(id);
  }
  for (const r of records) await store.put({ ...r, chapterId, index: Math.max(0, order.indexOf(r.id)) });
  const sizes: number[] = [];
  for (let cursor = await store.index('chapterId').openCursor(chapterId); cursor; cursor = await cursor.continue()) {
    const index = order.indexOf(cursor.value.id);
    if (index >= 0) [sizes[index * 2], sizes[index * 2 + 1]] = [cursor.value.width, cursor.value.height];
    if (index >= 0 && index !== cursor.value.index) await cursor.update({ ...cursor.value, index, rev: (cursor.value.rev ?? 0) + 1 });
  }
  const chapter = await tx.objectStore('chapters').get(chapterId);
  if (chapter) {
    const done = added.filter((p) => p.status === 'done').length;
    const stats = chapter.stats && { ...chapter.stats, total: order.length, done: Math.max(0, chapter.stats.done - leaving) + done };
    await tx.objectStore('chapters').put({ ...chapter, pageIds: order, sizes, ...(stats ? { stats } : {}) });
  }
  await tx.done;
  gone.forEach((id) => standing.get(chapterId)?.delete(id));
  added.forEach((p) => stands({ ...p, chapterId }));
  emit(chapterId);
}

export function patchPage(id: string, patch: Partial<Page>): Promise<Page | undefined> {
  return again(() => patchPageOnce(id, patch));
}

async function patchPageOnce(id: string, patch: Partial<Page>): Promise<Page | undefined> {
  const { blob: newBlob, ...rest } = patch;
  const image = newBlob ? { blob: undefined, bytes: await newBlob.arrayBuffer(), type: newBlob.type || 'image/jpeg' } : {};
  const database = await db();
  let next: StoredPage | undefined;
  try {
    const tx = database.transaction('pages', 'readwrite');
    const page = await tx.store.get(id);
    if (page) {
      next = { ...page, ...rest, ...image, rev: (page.rev ?? 0) + 1 };
      await tx.store.put(next);
    }
    await tx.done;
  } catch (err) {
    // An old record whose blob WebKit cannot store again ("Error preparing
    // Blob/File data to be stored in object store"): written with its bytes.
    const page = await database.get('pages', id);
    if (!page) throw err;
    const bytes = page.bytes ?? (await page.blob!.arrayBuffer());
    next = { ...page, ...rest, blob: undefined, bytes, type: page.type ?? page.blob?.type ?? 'image/jpeg', ...image, rev: (page.rev ?? 0) + 1 };
    await database.put('pages', next);
  }
  if (!next) return undefined;
  stands(next);
  emit(next.chapterId, { pageId: next.id });
  return fromStored(next);
}

/** Error code of a page that was being processed when the app died, twice. */
export const INTERRUPTED = 'INTERRUPTED';

/**
 * A page that was in flight at two deaths in a row is probably what kills
 * the tab (image too heavy for the device): it is set aside as an error so
 * resuming the chapter cannot loop on it.
 */
function putBack(page: StoredPage): StoredPage | undefined {
  if (page.status !== 'ocr' && page.status !== 'translating') return undefined;
  const stalled = (page.stalled ?? 0) + 1;
  const rev = (page.rev ?? 0) + 1;
  return stalled >= 2 ? { ...page, status: 'error', error: INTERRUPTED, stalled: 0, rev } : { ...page, status: 'pending', stalled, rev };
}

/**
 * Pages left in "ocr" / "translating" belong to a job that died with its
 * tab (reload, phone locked, browser killed in the background): nothing is
 * working on them any more. Puts them back in the queue and returns the
 * chapters that were interrupted. `among`: the chapters to look at, all of
 * them (images included) when it is not known which were being worked on.
 */
export async function resetStalePages(among?: string[]): Promise<string[]> {
  const database = await db();
  const tx = database.transaction('pages', 'readwrite');
  const interrupted = new Set<string>();
  const { store } = tx;
  for (const range of among ?? [undefined])
    for (let cursor = await (range === undefined ? store.openCursor() : store.index('chapterId').openCursor(range)); cursor; cursor = await cursor.continue()) {
      const next = putBack(cursor.value);
      if (!next) continue;
      await cursor.update(next);
      interrupted.add(next.chapterId);
    }
  await tx.done;
  interrupted.forEach((id) => (standing.delete(id), emit(id)));
  return [...interrupted];
}

export async function clearAll(): Promise<void> {
  const database = await db();
  const tx = database.transaction(['chapters', 'pages'], 'readwrite');
  await tx.objectStore('chapters').clear();
  await tx.objectStore('pages').clear();
  await tx.done;
  standing.clear();
  emit(null);
}
