import { beforeEach, describe, expect, it, vi } from 'vitest';

/** What the website answers for each address: a size, or a failure (how many times, then the size). */
let site: Record<string, { size?: [number, number]; fails?: number; weight?: number }> = {};
let asked: string[] = [];

vi.mock('../src/lib/plugin', () => ({ isNativeApp: () => false, nativeHas: () => false, downloadNatively: async () => [], readFile: async () => new Blob(), WebTradBrowser: {} }));
vi.mock('../src/lib/net', async (original) => ({
  ...(await original<typeof import('../src/lib/net')>()),
  pause: async () => undefined,
  fetchImage: async (url: string) => {
    asked.push(url);
    const image = site[url];
    if (!image?.size || (image.fails && image.fails-- > 0)) throw new Error('HTTP 429');
    return { blob: new Blob([new Uint8Array(image.weight ?? 100 + asked.length)]), width: image.size[0], height: image.size[1] };
  },
}));

const { downloadFound, downloadPages, isPageSize, isShell, usualWidth } = await import('../src/lib/download');
const url = (n: number) => `https://cdn.site.com/12/${String(n).padStart(2, '0')}.jpg`;
const pages = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ url: url(from + i), fromPage: true, referer: 'https://site.com/12' }));
const get = (list: { url: string; fromPage: boolean }[]) => downloadPages(list, { proxy: '' });

beforeEach(() => {
  asked = [];
  site = {};
  for (let n = 1; n <= 12; n++) site[url(n)] = { size: [800, 1200] };
});

describe('downloading a chapter', () => {
  it('asks again for the pages refused for a moment', async () => {
    site[url(3)].fails = 1;
    site[url(7)].fails = 3;
    const { images, missing } = await get(pages(1, 12));
    expect(images.map((i) => i.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(missing).toEqual([]);
    expect(images[2]).toMatchObject({ name: '003-03.jpg', src: url(3), width: 800 });
  });

  it('says which pages are missing, at their place', async () => {
    delete site[url(5)].size;
    const { images, missing } = await get(pages(1, 12));
    expect(images).toHaveLength(11);
    expect(missing).toEqual([{ n: 5, url: url(5) }]);
    expect(images[4]).toMatchObject({ n: 6, name: '006-06.jpg' });
  });

  it('keeps the thin slices of a strip, not the icons', async () => {
    site[url(4)].size = [800, 90];
    site[url(9)].size = [120, 120];
    const { images, missing } = await get(pages(1, 12));
    expect(images.map((i) => i.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12]);
    expect(missing).toEqual([]);
  });

  it('asks for the pages the website has not shown, by their number', async () => {
    const { images } = await get(pages(1, 5));
    expect(images.map((i) => i.src)).toEqual(Array.from({ length: 12 }, (_, i) => url(i + 1)));
    // Nothing further than the first ones that do not exist.
    expect(asked).not.toContain(url(16));
  });

  it('is not fooled by a website that answers everything with one picture', async () => {
    for (let n = 13; n <= 60; n++) site[url(n)] = { size: [800, 1200], weight: 5000 };
    const { images } = await get(pages(1, 12));
    expect(images.length).toBeLessThanOrEqual(13);
  });

  it('fails when no page comes at all', async () => {
    site = {};
    await expect(get(pages(1, 4))).rejects.toThrow();
  });
});

describe('a chapter and what is around it', () => {
  const one = (name: string, size: [number, number]) => {
    const address = `https://site.com/${name}`;
    site[address] = { size };
    return { url: address, fromPage: true, referer: 'https://site.com/12' };
  };
  const found = (list: ReturnType<typeof one>[], other?: ReturnType<typeof one>[]) => downloadFound(list, other, { proxy: '' });

  it('never makes a chapter of a logo, however big', async () => {
    expect((await found([one('header.webp', [3900, 650])])).images).toEqual([]);
    // Two banners of one width are no strip either.
    expect((await found([one('a.webp', [1200, 300]), one('b.webp', [1200, 300])])).images).toEqual([]);
    // A double page, a long strip: pages.
    expect((await found([one('double.webp', [1900, 1350])])).images).toHaveLength(1);
    expect((await found([one('strip.webp', [800, 14000])])).images).toHaveLength(1);
  });

  it('takes the list of the reader when what is shown is not the chapter', async () => {
    expect((await found([one('header.webp', [3900, 650])], pages(1, 12))).images).toHaveLength(12);
    // One page shown at a time.
    expect((await found([one('now.webp', [900, 1300])], pages(1, 12))).images).toHaveLength(12);
    // The whole chapter in one strip: the other list is something else.
    asked = [];
    expect((await found([one('strip.webp', [800, 14000])], pages(1, 12))).images).toHaveLength(1);
    expect(asked).not.toContain(url(1));
  });

  it('says that the pages are refused, rather than show the logo', async () => {
    site = {};
    await expect(found(pages(1, 12), [one('header.webp', [3900, 650])])).rejects.toThrow();
    // An ad that does not load does not stop the chapter.
    for (let n = 1; n <= 12; n++) site[url(n)] = { size: [800, 1200] };
    expect((await found([{ url: 'https://ads.net/x.webp', fromPage: true, referer: 'https://site.com/12' }], pages(1, 12))).images).toHaveLength(12);
  });

  it('knows the chapters of which only that was kept', () => {
    expect(isShell([{ width: 3900, height: 650 }])).toBe(true);
    expect(isShell([{ width: 3900, height: 650 }, { width: 900, height: 1300 }])).toBe(true);
    expect(isShell([{ width: 900, height: 1300 }])).toBe(false);
    expect(isShell([{ width: 800, height: 14000 }, { width: 800, height: 200 }])).toBe(false);
    expect(isShell([])).toBe(false);
  });
});

it('tells a slice from an icon by the other pages', () => {
  expect(usualWidth([{ width: 800, height: 1200 }, { width: 800, height: 900 }, { width: 1080, height: 400 }])).toBe(800);
  expect(isPageSize({ width: 800, height: 40 }, 800)).toBe(true);
  expect(isPageSize({ width: 728, height: 90 }, 800)).toBe(false);
  expect(isPageSize({ width: 800, height: 4 }, 800)).toBe(false);
});
