import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chapter, Page } from '../src/lib/types';

const memory = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, String(v)),
  removeItem: (k: string) => void memory.delete(k),
  key: (i: number) => [...memory.keys()][i] ?? null,
  clear: () => memory.clear(),
  get length() {
    return memory.size;
  },
} as Storage;

const db = await import('../src/lib/db');
const { chaptersNow } = await import('../src/lib/shelf');
const { placeToOpen } = await import('../src/lib/progress');
const { noteUnderWay, underWay } = await import('../src/lib/underway');
const { withRead } = await import('../src/lib/opening');
const { widthIn, clearLayoutCache } = await import('../src/lib/layout');

const bubble = (translation: string, more = {}) => ({ id: translation, x: 0, y: 0, w: 9, h: 9, original: 'Hi', translation, ...more }) as Page['bubbles'][number];
const page = (chapterId: string, index: number, more: Partial<Page> = {}): Page => ({
  id: `${chapterId}-${index}`,
  chapterId,
  index,
  name: `${index}.jpg`,
  width: 800,
  height: 1000 + index,
  blob: new Blob([Uint8Array.of(index, 1, 2)], { type: 'image/jpeg' }),
  status: 'pending',
  bubbles: [],
  ...more,
});

async function add(id: string, pages: Page[], updatedAt = 10): Promise<void> {
  await db.savePages(pages);
  await db.saveChapter({ id, title: id, createdAt: 5, updatedAt, pageIds: pages.map((p) => p.id), sourceLang: 'en', targetLang: 'fr' } as Chapter);
}

beforeEach(async () => {
  await db.clearAll();
  memory.clear();
});

describe('the state of the pages of a chapter', () => {
  it('follows what is written, without reading the pages again', async () => {
    await add('a', [page('a', 0), page('a', 1), page('a', 2)]);
    expect(await db.countPages('a')).toEqual({ total: 3, done: 0, errors: 0 });
    await db.patchPage('a-0', { status: 'done', bubbles: [bubble('Salut'), bubble(' '), bubble('Suite', { seam: 'prev' })] });
    await db.patchPage('a-1', { status: 'error', error: 'x' });
    expect(await db.countPages('a')).toEqual({ total: 3, done: 1, errors: 1 });
    expect((await db.standings('a')).get('a-0')).toEqual({ status: 'done', lines: 1, byDevice: false });
    await db.patchPage('a-2', { status: 'done', bubbles: [bubble('Oui')], readBy: 'device' });
    expect((await db.standings('a')).get('a-2')?.byDevice).toBe(true);
    await db.addPages('a', [page('a', 9, { id: 'new', status: 'done' })], ['a-0', 'new', 'a-1', 'a-2']);
    expect(await db.countPages('a')).toEqual({ total: 4, done: 3, errors: 1 });
    expect((await db.getChapter('a'))?.sizes).toEqual([800, 1000, 800, 1009, 800, 1001, 800, 1002]);
    await db.deleteChapter('a');
    expect(await db.countPages('a')).toEqual({ total: 0, done: 0, errors: 0 });
  });

  it('gives some pages in the order asked for', async () => {
    await add('a', [page('a', 0), page('a', 1), page('a', 2)]);
    expect((await db.getPagesById(['a-2', 'gone', 'a-0'])).map((p) => p.index)).toEqual([2, 0]);
    expect((await db.pageKeys('a')).sort()).toEqual(['a-0', 'a-1', 'a-2']);
  });

  it('puts those just read in their place', () => {
    const column = [page('a', 0), page('a', 1, { hollow: true }), page('a', 2, { hollow: true })];
    const read = withRead(column, [page('a', 2)]);
    expect(read.map((p) => Boolean(p.hollow))).toEqual([false, true, false]);
    expect(read[0]).toBe(column[0]);
    expect(withRead([page('a', 3)], [page('a', 1)]).map((p) => p.index)).toEqual([1, 3]);
  });
});

describe('the work left when the app was closed', () => {
  it('looks at the chapters that were being worked on, and only at them', async () => {
    await add('a', [page('a', 0, { status: 'ocr' }), page('a', 1)]);
    await add('b', [page('b', 0, { status: 'translating' })]);
    noteUnderWay(['a'], true);
    expect(await db.resetStalePages(underWay() ?? undefined)).toEqual(['a']);
    expect((await db.getPage('a-0'))?.status).toBe('pending');
    expect((await db.getPage('b-0'))?.status).toBe('translating');
  });

  it('looks at all of them when nothing was ever noted', async () => {
    await add('a', [page('a', 0, { status: 'ocr' })]);
    await add('b', [page('b', 0, { status: 'translating', stalled: 1 })]);
    expect(underWay()).toBeNull();
    expect((await db.resetStalePages(underWay() ?? undefined)).sort()).toEqual(['a', 'b']);
    // In flight at two deaths in a row: set aside.
    expect((await db.getPage('b-0'))?.status).toBe('error');
    noteUnderWay([], false);
    expect(underWay()).toEqual([]);
  });

  it('notes several chapters, each once', () => {
    noteUnderWay(['a'], true);
    noteUnderWay(['b'], true);
    noteUnderWay(['a'], true);
    expect(underWay()).toEqual(['b', 'a']);
    noteUnderWay(['b'], false);
    expect(underWay()).toEqual(['a']);
    memory.set('webtrad.jobs', '{broken');
    expect(underWay()).toBeNull();
  });
});

describe('the library in memory', () => {
  it('has what changed, the last changed first', async () => {
    await add('a', [page('a', 0)], 10);
    await add('b', [page('b', 0)], 20);
    const titles = async () => (await chaptersNow()).map((c) => c.title);
    await vi.waitFor(async () => expect(await titles()).toEqual(['b', 'a']));
    await db.patchChapter('a', { title: 'A' });
    await vi.waitFor(async () => expect(await titles()).toEqual(['A', 'b']));
    await db.deleteChapter('b');
    await vi.waitFor(async () => expect(await titles()).toEqual(['A']));
  });
});

describe('where a chapter opens', () => {
  it('goes back to the place it was left at', () => {
    expect(placeToOpen(null)).toBeNull();
    expect(placeToOpen({ page: 0, offset: 0.001, ratio: 0, finished: false })).toBeNull();
    expect(placeToOpen({ page: 0, offset: 0.4, ratio: 0.1, finished: false })).toEqual({ page: 0, offset: 0.4 });
    expect(placeToOpen({ page: 7, offset: 0.2, ratio: 0.5, finished: true })).toEqual({ page: 7, offset: 0.2 });
    // Read to its end: from the beginning again.
    expect(placeToOpen({ page: 9, offset: 0.9, ratio: 0.99, finished: true })).toBeNull();
  });
});

describe('the width of texts', () => {
  it('is measured once, whatever the size', () => {
    const asked: string[] = [];
    let font = '';
    const c = {
      set font(f: string) {
        font = f;
      },
      measureText: (s: string) => (asked.push(`${font} ${s}`), { width: s.length * parseFloat(font.split(' ')[1]) * 0.5 }),
    };
    globalThis.document = { createElement: () => ({ getContext: () => c }) } as unknown as Document;
    clearLayoutCache();
    const comic = { family: '"Comic Neue"', weight: 700 };
    expect([12, 20, 40].map((size) => widthIn(comic, size)('Salut'))).toEqual([30, 50, 100].map((v) => expect.closeTo(v)));
    expect(asked).toEqual(['700 100px "Comic Neue" Salut']);
    // The letters of the system are not the same at every size.
    const system = { family: 'system-ui, sans-serif', weight: 600 };
    expect(widthIn(system, 20)('Salut')).toBeCloseTo(50);
    expect(widthIn(system, 40)('Salut')).toBeCloseTo(100);
    expect(asked).toHaveLength(3);
  });
});
