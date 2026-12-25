import { describe, expect, it, vi } from 'vitest';
import { followingOf, lastOnes, newChapter, type PageSeen } from '../src/lib/fresh';
import type { Chapter } from '../src/lib/types';

const chapter = (over: Partial<Chapter>): Chapter => ({ id: over.title!, updatedAt: 1, createdAt: 1, pageIds: ['p'], sourceLang: 'en', targetLang: 'fr', ...over }) as Chapter;
const SITE = 'https://site.example/overgeared';

describe('new chapters', () => {
  it('looks after the last chapter of each series, unless its website already has one after it', () => {
    const list = [
      chapter({ title: 'Overgeared Chapitre 10', origin: `${SITE}/chapitre-10/` }),
      chapter({ title: 'Overgeared Chapitre 9', origin: `${SITE}/chapitre-9/`, nextUrl: `${SITE}/chapitre-10/` }),
      chapter({ title: 'Solo Leveling Chapitre 3', origin: 'https://site.example/solo/3/', nextUrl: 'https://site.example/solo/4/' }),
      chapter({ title: 'Mes images' }),
      chapter({ title: 'Une image', origin: 'https://site.example/001.jpg' }),
    ];
    expect(lastOnes(list).map((c) => c.title)).toEqual(['Overgeared Chapitre 10']);
  });

  it('follows the link the page of the last chapter now has', async () => {
    const look = vi.fn(async (): Promise<PageSeen> => ({ title: 'Overgeared Chapitre 10', next: `${SITE}/chapitre-10-5/`, images: 40 }));
    expect(await followingOf(chapter({ title: 'Overgeared Chapitre 10', origin: `${SITE}/chapitre-10/` }), look)).toBe(`${SITE}/chapitre-10-5/`);
    expect(look).toHaveBeenCalledTimes(1);
  });

  it('else tries the next number, and only believes a page that is that chapter', async () => {
    const last = chapter({ title: 'Overgeared Chapitre 10', origin: `${SITE}/chapitre-10/` });
    const pages = (after: PageSeen | null | Error) => async (url: string) => {
      if (url === last.origin) return { title: last.title, images: 40 };
      expect(url).toBe(`${SITE}/chapitre-11/`);
      if (after instanceof Error) throw after;
      return after;
    };
    expect(await followingOf(last, pages({ title: 'Overgeared Chapitre 11', images: 38 }))).toBe(`${SITE}/chapitre-11/`);
    // The home page, the list of the chapters, another series, a missing page: nothing new.
    expect(await followingOf(last, pages({ title: 'Lire des scans en ligne', images: 60 }))).toBeUndefined();
    expect(await followingOf(last, pages({ title: 'Overgeared Chapitre 10', images: 40 }))).toBeUndefined();
    expect(await followingOf(last, pages({ title: 'Solo Leveling Chapitre 11', images: 40 }))).toBeUndefined();
    expect(await followingOf(last, pages({ title: 'Overgeared Chapitre 11', images: 1 }))).toBeUndefined();
    expect(await followingOf(last, pages(null))).toBeUndefined();
    expect(await followingOf(last, pages(new Error('404')))).toBeUndefined();
    await expect(followingOf(last, async () => Promise.reject(new Error('hors ligne')))).rejects.toThrow();
  });

  it('is offered until it is imported', () => {
    const last = chapter({ title: 'Overgeared Chapitre 10', nextUrl: `${SITE}/chapitre-11/` });
    expect(newChapter([last])).toBeUndefined();
    expect(newChapter([{ ...last, nextFoundAt: 5 }])).toBe(`${SITE}/chapitre-11/`);
    expect(newChapter([{ ...last, nextFoundAt: 5 }, chapter({ title: 'Overgeared Chapitre 11', origin: `${SITE}/chapitre-11/` })])).toBeUndefined();
    expect(newChapter([])).toBeUndefined();
  });
});
