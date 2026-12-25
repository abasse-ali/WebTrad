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

/** A logo, an icon, a banner… by the name of its file. */
export function notAPage(url: string): boolean {
  return NOT_A_PAGE.test(fileName(url));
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
  for (const l of folders.values()) {
    if (familyOf(l[0]) !== familyOf(main[0])) continue;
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

/** Addresses of images written in the scripts of a page (many readers keep the list of the pages there). */
export function urlsInScripts(html: string, pageUrl: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const [, code] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    // "https:\/\/…" and "\u002F", as in JSON inside a script; \" inside a string of a string.
    const text = code.replace(/\\+u002f/gi, '/').replace(/\\+\//g, '/').replace(/\\+u0026/gi, '&').replace(/\\+"/g, '"');
    for (const [, raw] of text.matchAll(/["'`]((?:https?:)?\/[^"'`\s<>\\]+?\.(?:jpe?g|png|webp|avif)(?:\?[^"'`\s<>\\]*)?)["'`]/gi)) {
      try {
        const url = new URL(raw, pageUrl).href;
        if (!seen.has(url)) {
          seen.add(url);
          out.push(url);
        }
      } catch {
        /* not an address */
      }
    }
  }
  return out;
}
