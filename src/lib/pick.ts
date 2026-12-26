/**
 * Which images of a website's page are the pages of the chapter, from their
 * addresses alone. No DOM here, so the logic can be unit tested.
 */

/** Words that name something else than a page of a chapter, in the name of the file ("logo.png", "site-banner-2.jpg"). */
const NOT_A_PAGE = /(?:^|[^a-z])(?:logos?|icons?|favicon|avatars?|banners?|sprites?|emojis?|buttons?|thumbs?|thumbnails?|badges?|loader|loading|spinner|placeholder|pixel)(?:[^a-z]|$)|\.svg$/i;

function parts(url: string): { host: string; folder: string; file: string } | null {
  try {
    const u = new URL(url);
    const cut = u.pathname.lastIndexOf('/') + 1;
    let file = u.pathname.slice(cut);
    try {
      file = decodeURIComponent(file);
    } catch {
      /* kept as it is */
    }
    return { host: u.host, folder: u.pathname.slice(0, cut), file };
  } catch {
    return null;
  }
}

/** "sitelogo", in one word; not the words that end that way ("prologo", "epilogo"…). */
const LOGO = /(?<!pro|epi|dia|cata|mono|deca|ana|tri|homo)logos?(?![a-z])/i;

/** A logo, an icon, a banner… by the name of its file. */
export function notAPage(url: string): boolean {
  const p = parts(url);
  if (!p) return false;
  if (NOT_A_PAGE.test(p.file)) return true;
  const name = p.file.replace(/\.\w+$/, '').toLowerCase();
  if (!name.includes('logo')) return false;
  // The logo of a website is often named after it ("sitelogo2.webp" on site.com).
  const rest = name.replace(/logos?/, '').replace(/[^a-z]/g, '');
  return (rest.length > 2 && p.host.replace(/[^a-z]/g, '').includes(rest)) || (!/\d/.test(name) && LOGO.test(name));
}

/** The name of the file an address points to ("001.webp"). */
export function fileName(url: string): string {
  return parts(url)?.file ?? '';
}

function directoryOf(url: string): string {
  const p = parts(url);
  return p ? `//${p.host}${p.folder}` : url;
}

/**
 * The folder without what changes from one image to the next on some sites:
 * the number of the server (img1, img2…) and folders named by a number or a
 * code, one per image ("/media/368932/conversions/").
 */
function familyOf(url: string): string {
  const p = parts(url);
  if (!p) return url;
  const folder = p.folder
    .split('/')
    .map((s) => (/^[\da-f-]*\d[\da-f-]*$/i.test(s) ? '#' : s))
    .join('/');
  return `//${p.host.replace(/\d+/g, '#')}${folder}`;
}

/**
 * The number of each page in the names of the files, when they have one: the
 * digits that change from one name to the next ("12-003.jpg" is page 3 of
 * chapter 12, "001_1200x1800.jpg" page 1). Null when the names do not tell.
 */
export function pageNumbers(urls: string[]): number[] | null {
  const digits = urls.map((u) => (fileName(u).replace(/\.\w+$/, '').match(/\d+/g) ?? []).map(Number));
  const count = digits[0]?.length ?? 0;
  if (count === 0 || digits.some((d) => d.length === 0)) return null;
  const distinct = (list: number[]) => new Set(list).size === list.length;
  if (digits.every((d) => d.length === count)) {
    for (let k = count - 1; k >= 0; k--) {
      const list = digits.map((d) => d[k]);
      if (distinct(list)) return list;
    }
    return null;
  }
  const last = digits.map((d) => d[d.length - 1]);
  return distinct(last) ? last : null;
}

/** Are these files the pages 1, 2, 3… of something (a few missing at most)? */
export function isPageRun(urls: string[]): boolean {
  const numbers = urls.length > 0 ? pageNumbers(urls) : null;
  if (!numbers) return false;
  return Math.max(...numbers) - Math.min(...numbers) + 1 - numbers.length <= Math.max(2, numbers.length * 0.1);
}

function biggest(urls: string[], keyOf: (url: string) => string): string[] {
  const groups = new Map<string, string[]>();
  for (const u of urls) {
    const key = keyOf(u);
    const list = groups.get(key);
    if (list) list.push(u);
    else groups.set(key, [u]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length)[0] ?? [];
}

/** Folders of other things than pages, their names whole ("/thumbs/12.jpg"). */
const OTHER_FOLDER = /\/(?:thumbs?|thumbnails?|avatars?|icons?|logos?|banners?|emojis?|sprites?|ads?|covers?)\//i;

/**
 * Keeps the images of the chapter: the ones of the folder holding most of
 * them, when it holds at least 3 (logos, covers and ads live elsewhere).
 *
 * Its pages can be spread over several folders or servers (img1, img2…, one
 * folder per page, a second server for the last ones): those are kept too.
 * Only the biggest folder was, and the rest of the chapter was lost.
 */
export function pickChapterImages(urls: string[]): string[] {
  const list = [...new Set(urls)].filter((u) => /^https?:/i.test(u) && parts(u));
  const others = list.filter(notAPage);
  // A series whose own name is one of those words ("Avatar-012.jpg"): the word says nothing.
  const named = others.length >= 5 && isPageRun(biggest(others, directoryOf));
  const pages = named ? list : list.filter((u) => !others.includes(u));
  const usual = pages.filter((u) => !OTHER_FOLDER.test(parts(u)!.folder));
  const kept = usual.length > 0 ? usual : pages;

  const main = biggest(kept, directoryOf);
  const family = biggest(kept, familyOf);
  // One folder per page: told from a few covers in one folder by the numbers of the files.
  if (main.length < 3) return family.length >= 3 ? family : kept;
  if (family.length > main.length && !family.includes(main[0]) && isPageRun(family) && !isPageRun(main)) return family;

  const home = parts(main[0])!;
  const first = kept.indexOf(main[0]);
  const last = kept.indexOf(main[main.length - 1]);
  const keep = new Set(main);
  const folders = new Map<string, string[]>();
  for (const u of kept) if (!keep.has(u)) folders.set(directoryOf(u), [...(folders.get(directoryOf(u)) ?? []), u]);
  const names = new Set(main.map(fileName));
  for (const l of folders.values()) {
    if (familyOf(l[0]) !== familyOf(main[0])) continue;
    // The same files on a second server, for the day the first is down: each page would be there twice.
    if (parts(l[0])!.folder === home.folder && l.every((u) => names.has(fileName(u)))) continue;
    // Another server of the same website (img2 for img1), or folders of the same kind among the pages.
    if (parts(l[0])!.folder === home.folder || l.some((u) => kept.indexOf(u) > first && kept.indexOf(u) < last)) l.forEach((u) => keep.add(u));
  }
  // Somewhere else, but the numbers of the files go on (pages 1 to 24 here, 25 to 40 there).
  for (const l of [...folders.values()].sort((a, b) => b.length - a.length)) {
    if (l.some((u) => keep.has(u)) || !isPageRun([...keep])) continue;
    if (isPageRun([...keep, ...l])) l.forEach((u) => keep.add(u));
  }
  return kept.filter((u) => keep.has(u));
}

export interface Numbered {
  /** Address of the page of a given number. */
  at: (n: number) => string;
  first: number;
  last: number;
  /** Numbers between the first and the last that the page does not show. */
  gaps: number[];
}

/**
 * Pages whose files are numbered ("…/01.jpg", "…/02.jpg"…), in one folder and
 * named alike: the ones the website has not put in its page yet (it adds them
 * as the reader scrolls) can be asked for by their number. Null when the
 * names do not follow each other.
 */
export function numberedPages(urls: string[]): Numbered | null {
  if (urls.length < 3) return null;
  const split = urls.map((u) => {
    const cut = u.search(/[?#]/);
    const path = cut >= 0 ? u.slice(0, cut) : u;
    const m = /^(.*?)(\d+)(\D*)$/.exec(path);
    return m && { head: m[1], digits: m[2], tail: m[3] + (cut >= 0 ? u.slice(cut) : ''), n: Number(m[2]) };
  });
  const a = split[0];
  if (!a || !split.every((s) => s && s.head === a.head && s.tail === a.tail) || !a.head.includes('/') || /\d$/.test(a.head)) return null;
  const all = split as NonNullable<(typeof split)[number]>[];
  const numbers = new Set(all.map((s) => s.n));
  if (numbers.size !== all.length) return null;
  const first = Math.min(...numbers);
  const last = Math.max(...numbers);
  if (last > 999 || first > 2 || last - first + 1 - all.length > Math.max(2, all.length * 0.3)) return null;
  // "01, 02… 10" (zeros before) or "1, 2… 10".
  const width = Math.min(...all.map((s) => s.digits.length));
  if (all.some((s) => s.digits !== String(s.n).padStart(width, '0'))) return null;
  const gaps: number[] = [];
  for (let n = first; n < last; n++) if (!numbers.has(n)) gaps.push(n);
  return { at: (n) => a.head + String(n).padStart(width, '0') + a.tail, first, last, gaps };
}

/** The scripts of a page, their addresses written plainly: "https:\/\/…" and "\u002F" as in JSON inside a script, \" inside a string of a string. */
function* scriptsOf(html: string): Generator<string> {
  for (const [, attributes, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    // What the page says of itself to the search engines: covers, logos.
    if (/ld\+json/i.test(attributes)) continue;
    yield code.replace(/\\+u002f/gi, '/').replace(/\\+\//g, '/').replace(/\\+u0026/gi, '&').replace(/\\+"/g, '"');
  }
}

/** Between two addresses of one list there is little: more, and they have nothing to do with each other. */
const MOST_BETWEEN = 400;
/** What a list is called in the script when it is not one of pages: "covers": […], {"thumb": "…"}. */
const OTHER_LIST = /(?:cover|thumb|poster|avatar|banner|slide|logo|icon|emoji|related|recommend|popular)\w*["'`\]]*\s*[:=(,[]?[\s"'`[({]*$/i;

/**
 * The addresses of images written in the scripts of a page, list by list:
 * the ones that follow each other with the same text between them ("a", "b",
 * "c", or {"url":"a","w":800},{"url":"b","w":820}). Many readers keep the
 * pages of the chapter there, next to other things (a logo, covers…).
 */
export function listsInScripts(html: string, pageUrl: string): { urls: string[]; pages: boolean }[] {
  const lists: { urls: string[]; pages: boolean }[] = [];
  for (const text of scriptsOf(html)) {
    let list: { url: string; at: number }[] = [];
    let end = -1;
    /** What was between the last two; null for a list that has only one yet. */
    let shape: string | null = null;
    const close = () => {
      if (list.length > 0) lists.push({ urls: [...new Set(list.map((l) => l.url))], pages: !OTHER_LIST.test(text.slice(Math.max(0, list[0].at - 60), list[0].at)) });
    };
    for (const m of text.matchAll(/["'`]((?:https?:)?\/[^"'`\s<>\\]+?\.(?:jpe?g|png|webp|avif)(?:\?[^"'`\s<>\\]*)?)["'`]/gi)) {
      // (Several in one string: "a.jpg,b.jpg,c.jpg".)
      for (const [i, raw] of m[1].split(/,(?=(?:https?:)?\/\/)/).entries()) {
        let url: string;
        try {
          url = new URL(raw, pageUrl).href;
        } catch {
          continue;
        }
        const between = i > 0 ? ',' : end < 0 || m.index - end > MOST_BETWEEN ? null : text.slice(end, m.index).replace(/\s+/g, ' ').replace(/\d+/g, '#');
        if (between !== null && list.length > 0 && (shape === null || between === shape)) list.push({ url, at: m.index });
        else {
          // Of two only, the second was the first of this list ("logo", then "pages": ["a", "b"…).
          const own = between !== null && list.length === 2 ? list.pop() : undefined;
          close();
          list = own ? [own, { url, at: m.index }] : [{ url, at: m.index }];
        }
        shape = list.length > 1 ? between : null;
        end = m.index + m[0].length;
      }
    }
    close();
  }
  return lists;
}

/** All the addresses of images written in the scripts of a page. */
export function urlsInScripts(html: string, pageUrl: string): string[] {
  return [...new Set(listsInScripts(html, pageUrl).flatMap((l) => l.urls))];
}

export interface PagesFound {
  /** Addresses of the pages of the chapter, in order. */
  pages: string[];
  /** Another list the page of the website holds: the chapter, when hardly anything of the first turns out to be a page. */
  other?: string[];
}

/**
 * The pages of a chapter out of a page of its website: the images it shows,
 * or the list its reader keeps in a script, when the page shows only the
 * first of them, one at a time, or none (its scripts have not run). The logo
 * of the website was then all there was to see, and was taken for the chapter.
 *
 * `leading`: images shown that lead somewhere else (covers of other series).
 */
export function chapterPages(images: string[], html: string, pageUrl: string, leading: ReadonlySet<string> = new Set()): PagesFound {
  const shown = pickChapterImages(images);
  const written = listsInScripts(html, pageUrl).filter((l) => l.pages);
  const good = (l: string[]) => l.length >= 3 && !l.every((u) => notAPage(u) || OTHER_FOLDER.test(parts(u)!.folder));
  const lists = written.map((l) => pickChapterImages(l.urls)).filter(good);
  const all = [...lists, pickChapterImages(written.flatMap((l) => l.urls))].filter(good);
  const longest = (some: string[][]) => some.reduce<string[] | undefined>((a, b) => (a && a.length >= b.length ? a : b), undefined);
  const common = (list: string[]) => {
    const among = new Set(list);
    return shown.filter((u) => among.has(u)).length;
  };
  // Pages follow each other; a logo, a banner and an ad are named anyhow.
  const mixed = shown.length >= 3 && !isPageRun(shown);
  const clearly = (l: string[]) => mixed && l.length >= shown.length * 2 && isPageRun(l);

  // The list the images shown come from.
  const same = longest(all.filter((l) => common(l) > 0 && (shown.length < 3 || common(l) * 2 >= shown.length || clearly(l))));
  if (same) return { pages: same.length > shown.length ? same : shown };
  // Nothing of it is shown yet: files numbered like pages, else a long list.
  const numbered = longest(all.filter((l) => l.length >= (shown.length === 0 ? 3 : 5) && common(l) === 0 && isPageRun(l)));
  const other = numbered ?? longest(lists.filter((l) => l.length >= 5 && common(l) === 0));
  const own = shown.filter((u) => !leading.has(u));
  if (other && (own.length === 0 || clearly(other))) return { pages: other, ...(shown.length > 0 ? { other: shown } : {}) };
  // (One or two images can be a whole chapter, in a long strip: only a look at them tells, see downloadFound.)
  return { pages: shown, ...(other ? { other } : {}) };
}

/** The link of a "next" button: nothing when it only leads to its own page ("#/next/", on the last chapter or before its scripts have run). */
export function realNext(next: string | undefined, pageUrl: string | undefined): string | undefined {
  if (!next || !/^https?:/i.test(next)) return undefined;
  const [address, hash = ''] = next.split('#');
  // (Some websites have one page for everything: "#/chapter/13".)
  return address === pageUrl?.split('#')[0] && !/\d/.test(hash) ? undefined : next;
}

/** The chapter after this one, when the reader of the website names it in a script ("nextUrl": "…"). */
export function nextInScripts(html: string, pageUrl: string): string | undefined {
  for (const text of scriptsOf(html)) {
    for (const [, raw] of text.matchAll(/["']?\bnext_?(?:chapter)?_?(?:url|link)["']?\s*[:=]\s*["'`]([^"'`\s<>]+)["'`]/gi)) {
      try {
        const page = new URL(pageUrl);
        const url = new URL(raw, page);
        url.hash = '';
        // (The page of the series, or the home page, after the last one.)
        if (/^https?:$/.test(url.protocol) && url.hostname === page.hostname && url.href !== page.href && url.pathname !== '/' && /\d/.test(url.pathname + url.search)) return url.href;
      } catch {
        /* not an address */
      }
    }
  }
  return undefined;
}
