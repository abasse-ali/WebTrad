import { describe, expect, it } from 'vitest';
import { chapterPages, isPageRun, listsInScripts, nextInScripts, notAPage, numberedPages, pageNumbers, pickChapterImages, realNext, urlsInScripts } from '../src/lib/pick';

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

  it('knows a logo written in one word with the name of its website', () => {
    expect(notAPage('https://toonplace.com/uploads/toonplacelogo.webp')).toBe(true);
    expect(notAPage('https://toonplace.com/uploads/LogoToonPlace2.png')).toBe(true);
    expect(notAPage('https://cdn.host.net/toonplacelogo.webp')).toBe(true);
    // Words that end that way, and pages of a series about logos.
    expect(notAPage('https://site.com/hero/prologo.jpg')).toBe(false);
    expect(notAPage('https://site.com/hero/epilogo.jpg')).toBe(false);
    expect(notAPage('https://site.com/x/supplogo012.jpg')).toBe(false);
  });

  it('takes the same pages on a second server once', () => {
    const at = (server: number) => run(12, (i) => `https://s${server}.site.com/hero/12/${pad(i)}.webp`);
    expect(pickChapterImages([...at(1), ...at(2)])).toEqual(at(1));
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

  const listed = (urls: string[], name = 'images') => `<script>reader.run({"loader":"\\/img\\/wait.webp","${name}":${JSON.stringify(urls).replace(/\//g, '\\/')},"lazy":false})</script>`;
  const all = run(30, (i) => `https://cdn.site.com/12/${pad(i)}.webp`);
  const hashed = run(24, (i) => `https://cdn.site.com/12/${(i * 7919 + 104729).toString(36)}q${'xyzw'[i % 4]}.webp`);

  it('keeps each list whole, apart from what is around it', () => {
    expect(listsInScripts(listed(all), page).map((l) => l.urls.length)).toEqual([1, 30]);
    const objects = `<script>var pages=[${all.map((u, i) => `{"n":${i + 1},"url":"${u}","w":${800 + i}}`).join(',')}],covers=[{"cover":"/c/a.jpg"},{"cover":"/c/b.jpg"},{"cover":"/c/d.jpg"}]</script>`;
    const [first, second] = listsInScripts(objects, page);
    expect(first).toEqual({ urls: all, pages: true });
    expect(second.pages).toBe(false);
    // Several addresses in one string.
    expect(listsInScripts(`<script>var chapter = '${all.join(',')}';</script>`, page)[0].urls).toEqual(all);
    // What a page says of itself to the search engines is no list of pages.
    expect(listsInScripts(`<script type="application/ld+json">{"image":["https://site.com/a-1.jpg","https://site.com/a-2.jpg","https://site.com/a-3.jpg"]}</script>`, page)).toEqual([]);
  });

  it('takes the list when it goes on with the images shown, not another one', () => {
    expect(chapterPages(all.slice(0, 5), listed(all), page)).toEqual({ pages: all });
    expect(chapterPages(all, listed(all.slice(0, 5)), page)).toEqual({ pages: all });
    const others = run(30, (i) => `https://cdn.site.com/other/${i}.webp`);
    expect(chapterPages(all.slice(0, 5), listed(others), page).pages).toEqual(all.slice(0, 5));
    expect(chapterPages(all, '', page)).toEqual({ pages: all });
  });

  it('finds the chapter of a reader that shows one page at a time, or none', () => {
    const logo = 'https://site.com/uploads/sitelogo.webp';
    for (const list of [all, hashed]) {
      expect(chapterPages([logo], listed(list), page).pages).toEqual(list);
      expect(chapterPages([], listed(list), page).pages).toEqual(list);
      expect(chapterPages([logo, list[0]], listed(list), page).pages).toEqual(list);
    }
    // Kept in the folder of the pages: a logo of another name, a banner, the page shown.
    const uploads = run(40, (i) => `https://site.com/uploads/Hero-${pad(i)}.webp`);
    expect(chapterPages(['https://site.com/uploads/header.webp', 'https://site.com/uploads/join-us.webp', uploads[0]], listed(uploads), page).pages).toEqual(uploads);
    // Two servers: the chapter once.
    const mirror = uploads.map((u) => u.replace('site.com', 'backup.net'));
    expect(chapterPages([logo], listed(uploads) + listed(mirror), page).pages).toEqual(uploads);
  });

  it('is not misled by the covers of other series', () => {
    const covers = run(7, (i) => `https://site.com/uploads/2024/series-${'abcdefgh'[i]}.jpg`);
    expect(chapterPages(covers, listed(all), page, new Set(covers))).toEqual({ pages: all, other: covers });
    expect(chapterPages(all.slice(0, 1), listed(covers, 'thumbs'), page)).toEqual({ pages: all.slice(0, 1) });
  });

  it('leaves the choice open for one or two images: they can be a whole strip', () => {
    const strip = ['https://site.com/uploads/whole-chapter.webp'];
    expect(chapterPages(strip, listed(all), page)).toEqual({ pages: strip, other: all });
  });

  it('does not take a button that leads to its own page for the next chapter', () => {
    expect(realNext('https://site.com/hero/13/', page)).toBe('https://site.com/hero/13/');
    expect(realNext('https://site.com/hero/12/#/next/', page)).toBeUndefined();
    expect(realNext('https://site.com/hero/12/#', page)).toBeUndefined();
    expect(realNext('https://site.com/#/hero/13', 'https://site.com/#/hero/12')).toBe('https://site.com/#/hero/13');
    expect(realNext('', page)).toBeUndefined();
  });

  it('reads the link to the next chapter', () => {
    const script = (next: string) => `<script>reader.run({"prevUrl":"https:\\/\\/site.com\\/hero\\/11\\/","nextUrl":"${next}","mode":"single"})</script>`;
    expect(nextInScripts(script('https:\\/\\/site.com\\/hero\\/13\\/'), page)).toBe('https://site.com/hero/13/');
    expect(nextInScripts(script('\\/hero\\/13'), page)).toBe('https://site.com/hero/13');
    // The last chapter: none, the page itself, the one of the series, another website.
    for (const none of ['', 'https:\\/\\/site.com\\/hero\\/12\\/', 'https:\\/\\/site.com\\/hero\\/', 'https:\\/\\/ads.net\\/13']) expect(nextInScripts(script(none), page)).toBeUndefined();
  });
});
