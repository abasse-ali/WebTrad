import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chapter, Page } from '../src/lib/types';

/** The pages the website lists, and the ones it gives. */
let listed: string[] | null = [];
let given = new Set<string>();
const started = vi.fn();

const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: () => null, length: 0 });
vi.mock('../src/lib/pipeline', () => ({ startWhenIdle: started, startChapter: vi.fn() }));
vi.mock('../src/lib/quick', () => ({ browserLabels: () => ({}), isKnownBlocked: () => false, rememberBlocked: () => undefined }));
vi.mock('../src/lib/native', () => ({ isNativeApp: () => false, pagesWithBrowser: async () => null }));
vi.mock('../src/lib/importers', () => ({
  ImportError: class extends Error {},
  isImageUrl: (u: string) => /\.jpg$/.test(u),
  readChapterPage: async () => {
    if (!listed) throw new Error('unreachable');
    return { images: listed, title: '', nextUrl: 'https://site.com/hero/13' };
  },
}));
vi.mock('../src/lib/pagework', () => ({ makeThumbnail: async () => 'data:first' }));
vi.mock('../src/lib/download', async (original) => ({
  ...(await original<typeof import('../src/lib/download')>()),
  downloadPages: async (list: { url: string }[]) => ({
    images: list.flatMap((c, i) => (given.has(c.url) ? [{ name: '', blob: new Blob(['x']), width: 800, height: 1200, n: i + 1, src: c.url }] : [])),
    missing: list.flatMap((c, i) => (given.has(c.url) ? [] : [{ n: i + 1, url: c.url }])),
  }),
}));

const { getChapter, getPages, saveChapter, savePages } = await import('../src/lib/db');
const { completeChapter, completeOnOpen, gapsIn, hasHoles, inOrder, matchPages } = await import('../src/lib/complete');
const { loadPosition, savePosition } = await import('../src/lib/progress');

const url = (n: number) => `https://cdn.site.com/12/${n}.webp`;
let count = 0;

/** A chapter holding these pages of its website (`src`: known address, as chapters downloaded now have). */
async function chapterWith(places: number[], extra: Partial<Chapter> = {}, src = true): Promise<string> {
  const id = `c${++count}`;
  const pages: Page[] = places.map((n, index) => ({
    id: `${id}-${n}`, chapterId: id, index, name: `${String(n).padStart(3, '0')}-${n}.webp`, width: 800, height: 1200, blob: new Blob(['x']), status: 'done', bubbles: [], ...(src ? { src: url(n) } : {}),
  }));
  await savePages(pages);
  await saveChapter({ id, title: 'Hero 12', createdAt: 0, updatedAt: 0, sourceLang: 'en', targetLang: 'fr', pageIds: pages.map((p) => p.id), origin: 'https://site.com/hero/12', stats: { done: places.length, errors: 0, total: places.length }, ...extra });
  return id;
}
const namesOf = async (id: string) => (await getPages(id)).map((p) => p.name.slice(0, 3));

beforeEach(() => {
  store.clear();
  started.mockClear();
  listed = [1, 2, 3, 4, 5, 6].map(url);
  given = new Set(listed);
});

describe('completing a chapter', () => {
  it('puts the missing pages back in their place, and has them translated', async () => {
    const id = await chapterWith([1, 3, 6], { missing: [2, 4, 5].map((n) => ({ n, url: url(n) })) });
    savePosition(id, { page: 1, offset: 0.4, ratio: 0.5, finished: false });
    given.delete(url(4));
    expect(await completeChapter(id)).toEqual({ result: 'left', added: 2, left: 1 });
    expect(await namesOf(id)).toEqual(['001', '002', '003', '005', '006']);
    const pages = await getPages(id);
    expect(pages.map((p) => p.index)).toEqual([0, 1, 2, 3, 4]);
    expect(pages.map((p) => p.status)).toEqual(['done', 'pending', 'done', 'pending', 'done']);
    const chapter = (await getChapter(id))!;
    expect(chapter.missing).toEqual([{ n: 4, url: url(4) }]);
    expect(chapter.pageIds).toEqual(pages.map((p) => p.id));
    expect(chapter.stats).toMatchObject({ total: 5, done: 3 });
    expect(started).toHaveBeenCalledWith(id);
    // The reader is still on the page they were on.
    expect(loadPosition(id)).toMatchObject({ page: 2, offset: 0.4 });
    given.add(url(4));
    expect(await completeChapter(id)).toEqual({ result: 'added', added: 1, left: 0 });
    expect((await getChapter(id))!.missing).toBeUndefined();
  });

  it('compares an older chapter with its website', async () => {
    const id = await chapterWith([1, 2, 5], {}, false);
    expect(hasHoles(await getPages(id))).toBe(true);
    await completeOnOpen((await getChapter(id))!, await getPages(id));
    expect(await namesOf(id)).toEqual(['001', '002', '003', '004', '005', '006']);
  });

  it('shows the pages of a chapter read as it is at once', async () => {
    const id = await chapterWith([1, 2, 3, 4, 5], { raw: true });
    expect(await completeChapter(id, true)).toMatchObject({ result: 'added', added: 1 });
    expect((await getPages(id)).at(-1)).toMatchObject({ status: 'done', index: 5 });
    expect(started).not.toHaveBeenCalled();
  });

  it('has a chapter taken for one in colour looked at again', async () => {
    const missing = [2, 4, 5].map((n) => ({ n, url: url(n) }));
    const colour = await chapterWith([1, 3, 6], { missing, grey: false });
    await completeChapter(colour);
    expect((await getChapter(colour))!.grey).toBeUndefined();
    // (One in black and white is shown in colour: it must not lose them for a moment.)
    const grey = await chapterWith([1, 3, 6], { missing, grey: true });
    await completeChapter(grey);
    expect((await getChapter(grey))!.grey).toBe(true);
  });

  /** A chapter of which only the logo of the website had been kept. */
  async function shell(extra: Partial<Chapter> = {}): Promise<string> {
    const id = `s${++count}`;
    const logo = { id: `${id}-logo`, chapterId: id, index: 0, name: '001-sitelogo.webp', width: 3900, height: 650, blob: new Blob(['x']), status: 'done' as const, bubbles: [], src: 'https://site.com/sitelogo.webp' };
    await savePages([logo]);
    await saveChapter({ id, title: 'Hero 12', createdAt: 0, updatedAt: 0, sourceLang: 'es', autoSource: true, targetLang: 'fr', pageIds: [logo.id], sizes: [3900, 650], cover: 'data:logo', origin: 'https://site.com/hero/12', stats: { done: 1, errors: 0, total: 1 }, checkedAt: 1, ...extra });
    return id;
  }

  it('puts the chapter in the place of the logo, when it is opened', async () => {
    const id = await shell();
    savePosition(id, { page: 0, offset: 1, ratio: 1, finished: true });
    await completeOnOpen((await getChapter(id))!, await getPages(id));
    const pages = await getPages(id);
    expect(pages.map((p) => p.src)).toEqual(listed);
    expect(pages.map((p) => p.status)).toEqual(Array(6).fill('pending'));
    expect(await getChapter(id)).toMatchObject({ pageIds: pages.map((p) => p.id), stats: { total: 6, done: 0 }, sourceLang: 'auto', cover: 'data:first', nextUrl: 'https://site.com/hero/13' });
    expect((await getChapter(id))!.missing).toBeUndefined();
    expect(started).toHaveBeenCalledWith(id);
    // It had been read to its end: a chapter never seen now.
    expect(loadPosition(id)).toBeNull();
  });

  it('keeps the logo until a page has come, and goes on from there', async () => {
    const id = await shell({ sameLanguage: true, raw: true });
    given = new Set();
    expect(await completeChapter(id, true)).toEqual({ result: 'left', added: 0, left: 6 });
    expect(await getPages(id)).toHaveLength(1);
    expect(gapsIn(await getPages(id), (await getChapter(id))!.missing).get(-1)).toHaveLength(6);
    given = new Set([1, 2, 5].map(url));
    expect(await completeChapter(id)).toEqual({ result: 'left', added: 3, left: 3 });
    expect(await namesOf(id)).toEqual(['001', '002', '005']);
    expect((await getPages(id)).map((p) => p.status)).toEqual(Array(3).fill('pending'));
    expect((await getChapter(id))!.raw).toBeFalsy();
  });

  it('leaves the logo when the website gives nothing better', async () => {
    const id = await shell();
    listed = ['https://site.com/sitelogo.webp'];
    expect(await completeChapter(id, true)).toMatchObject({ result: 'unreadable' });
    expect(await getPages(id)).toHaveLength(1);
  });

  it('says when the website cannot be read, and changes nothing', async () => {
    const id = await chapterWith([1, 2]);
    listed = null;
    expect(await completeChapter(id, true)).toMatchObject({ result: 'unreadable' });
    listed = Array.from({ length: 60 }, (_, i) => `https://other.net/${i}-x.webp`);
    expect(await completeChapter(id, true)).toMatchObject({ result: 'unreadable' });
    expect(await namesOf(id)).toEqual(['001', '002']);
  });
});

describe('matching the pages of a website', () => {
  const page = (name: string, src?: string) => ({ name, src, width: 800, height: 1200 });
  it('by address, by file name, else by place', () => {
    expect(matchPages([page('001-1.webp', url(1)), page('002-2.webp', url(2))], [url(0), url(1), url(2)])).toEqual([1, 2]);
    expect(matchPages([page('001-a.webp'), page('003-c.webp')], ['https://new.site/a.webp', 'https://new.site/b.webp', 'https://new.site/c.webp'])).toEqual([0, 2]);
    expect(matchPages([page('001-x1'), page('002-x2')], ['https://s/y1', 'https://s/y2', 'https://s/y3'])).toEqual([0, 1]);
    // The same chapter cut in many more slices: the places mean nothing.
    expect(matchPages([page('001-x1'), page('002-x2')], Array.from({ length: 40 }, (_, i) => `https://s/z${i}`))).toEqual([null, null]);
  });
  it('orders the pages', () => {
    const pages = ['a', 'b', 'own', 'c'].map((id) => ({ id }));
    expect(inOrder(pages, [0, 2, null, 5], [{ id: 'n1', at: 1 }, { id: 'n2', at: 3 }, { id: 'n3', at: 9 }])).toEqual(['a', 'n1', 'b', 'own', 'n2', 'c', 'n3']);
  });
  it('tells where the holes are', () => {
    const gaps = gapsIn([page('002-b'), page('005-e')], [1, 3, 4, 6].map((n) => ({ n, url: '' })));
    expect([...gaps].map(([after, list]) => [after, list.map((m) => m.n)])).toEqual([[-1, [1]], [0, [3, 4]], [1, [6]]]);
  });
});
