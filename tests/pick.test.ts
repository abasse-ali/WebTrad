import { describe, expect, it } from 'vitest';
import { fullerList } from '../src/lib/importers';
import { isPageRun, notAPage, numberedPages, pageNumbers, pickChapterImages, urlsInScripts } from '../src/lib/pick';

const run = (n: number, at: (i: number) => string, from = 1) => Array.from({ length: n }, (_, i) => at(i + from));
const pad = (i: number) => String(i).padStart(3, '0');

describe('the images of a chapter', () => {
  it('keeps the pages served by several servers', () => {
    const urls = run(20, (i) => `https://img${1 + (i % 3)}.site.com/hero/12/${pad(i)}.webp`);
    expect(pickChapterImages(['https://site.com/logo.png', ...urls])).toEqual(urls);
  });

  it('keeps the last pages when they come from somewhere else', () => {
    const first = run(24, (i) => `https://cdn.site.com/hero/12/${pad(i)}.jpg`);
    const rest = run(16, (i) => `https://backup.host.net/x/${pad(i)}.jpg`, 25);
    expect(pickChapterImages([...first, ...rest])).toEqual([...first, ...rest]);
  });

  it('keeps one folder per page', () => {
    const urls = run(12, (i) => `https://site.com/media/${368900 + i}/conversions/page-${i}.webp`);
    expect(pickChapterImages(['https://site.com/covers/a.jpg', 'https://site.com/covers/b.jpg', ...urls])).toEqual(urls);
  });

  it('leaves the covers of other series and the icons', () => {
    const urls = run(8, (i) => `https://cdn.site.com/hero/12/${i}.jpg`);
    const covers = ['one', 'two', 'three', 'four'].map((n) => `https://cdn.site.com/covers/${n}.jpg`);
    expect(pickChapterImages([...covers, ...urls, 'https://cdn.site.com/hero/12/loading.gif'])).toEqual(urls);
  });

  it('is not misled by the name of the series', () => {
    const icon = run(14, (i) => `https://cdn.site.com/the-icon-of-war/ch-3/icon-${pad(i)}.jpg`);
    expect(pickChapterImages(icon)).toEqual(icon);
    const folder = run(6, (i) => `https://cdn.site.com/avatar-king/3/${pad(i)}.jpg`);
    expect(pickChapterImages(folder)).toEqual(folder);
    expect(notAPage('https://cdn.site.com/avatar-king/3/001.jpg')).toBe(false);
    expect(notAPage('https://cdn.site.com/img/site-logo.png')).toBe(true);
  });
});

describe('page numbers', () => {
  it('finds the digits that change', () => {
    expect(pageNumbers(['https://s/12-001.jpg', 'https://s/12-002.jpg', 'https://s/12-003.jpg'])).toEqual([1, 2, 3]);
    expect(pageNumbers(['https://s/001_1200x1800.jpg', 'https://s/002_1200x1800.jpg'])).toEqual([1, 2]);
    expect(pageNumbers(['https://s/a.jpg', 'https://s/b.jpg'])).toBeNull();
    expect(isPageRun(run(10, (i) => `https://s/${i}.jpg`))).toBe(true);
    expect(isPageRun(['https://s/4.jpg', 'https://s/90.jpg', 'https://s/512.jpg'])).toBe(false);
  });

  it('asks for the numbers a website has not shown', () => {
    const series = numberedPages(['https://s/c/01.jpg?v=2', 'https://s/c/02.jpg?v=2', 'https://s/c/04.jpg?v=2'])!;
    expect(series.gaps).toEqual([3]);
    expect(series.at(3)).toBe('https://s/c/03.jpg?v=2');
    expect(series.at(11)).toBe('https://s/c/11.jpg?v=2');
    expect(numberedPages(['https://s/c/1a.jpg', 'https://s/c/2b.jpg', 'https://s/c/3c.jpg'])).toBeNull();
    expect(numberedPages(run(4, (i) => `https://s/c/${1700000000 + i}.jpg`))).toBeNull();
  });
});

describe('lists kept in scripts', () => {
  const page = 'https://site.com/hero/12/';
  it('reads the addresses however they are written', () => {
    const html = `<script>window.pages = ["https:\\/\\/cdn.site.com\\/12\\/001.webp","https:\\u002F\\u002Fcdn.site.com\\u002F12\\u002F002.webp", "\\/12\\/003.webp?a=1\\u0026b=2"]</script>`;
    expect(urlsInScripts(html, page)).toEqual(['https://cdn.site.com/12/001.webp', 'https://cdn.site.com/12/002.webp', 'https://site.com/12/003.webp?a=1&b=2']);
  });

  it('takes the list when it goes on with the images shown, not another one', () => {
    const all = run(30, (i) => `https://cdn.site.com/12/${pad(i)}.webp`);
    expect(fullerList(all.slice(0, 5), all)).toEqual(all);
    expect(fullerList(all, all.slice(0, 5))).toEqual(all);
    expect(fullerList(all.slice(0, 5), run(30, (i) => `https://cdn.site.com/other/${i}.webp`))).toEqual(all.slice(0, 5));
  });
});
