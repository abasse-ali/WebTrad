import JSZip from 'jszip';
import { deleteChapter, listChapters, saveChapter, savePages, uid } from './db';
import { seriesCoverOf, shareSeriesCover } from './cover';
import { downloadFound, downloadPages, isShell, sizesOf, type Candidate, type ImportedImage, type MissingPage } from './download';
import { imageSize } from './image';
import { makeCover, makeThumbnail } from './pagework';
import { logInfo, logWarn, since } from './log';
import { fetchAny, fetchRendered } from './net';
import { chapterPages, nextInScripts, notAPage, pickChapterImages, realNext, type PagesFound } from './pick';
import { clearPosition } from './progress';
import type { Chapter, Page } from './types';

export type { ImportedImage, MissingPage } from './download';
export { blockedBy, fetchAny, ImportError, proxied, routesFor } from './net';
export { pickChapterImages } from './pick';

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const ARCHIVE_EXT = /\.(zip|cbz)$/i;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function naturalSort<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => collator.compare(a.name, b.name));
}

/** True for the address of an image file (as opposed to a chapter page). */
export function isImageUrl(url: string): boolean {
  try {
    return IMAGE_EXT.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

function mimeFor(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return (
    { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp' }[
      ext
    ] ?? 'application/octet-stream'
  );
}

async function readArchive(file: Blob): Promise<ImportedImage[]> {
  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter(
    (f) => !f.dir && IMAGE_EXT.test(f.name) && !f.name.startsWith('__MACOSX/') && !/(^|\/)\./.test(f.name),
  );
  const images = await Promise.all(
    entries.map(async (f) => ({ name: f.name, blob: new Blob([await f.async('arraybuffer')], { type: mimeFor(f.name) }) })),
  );
  return naturalSort(images);
}

/** Accepts images, folders and .zip/.cbz archives (in any mix). */
export async function filesToImages(files: File[]): Promise<ImportedImage[]> {
  const out: ImportedImage[] = [];
  const sorted = [...files].sort((a, b) =>
    collator.compare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name),
  );
  for (const file of sorted) {
    const name = file.webkitRelativePath || file.name;
    if (ARCHIVE_EXT.test(file.name) || file.type === 'application/zip') out.push(...(await readArchive(file)));
    else if (file.type.startsWith('image/') || IMAGE_EXT.test(file.name)) out.push({ name, blob: file });
  }
  return out;
}

// --- URL import -----------------------------------------------------------------

/** Attributes in which websites keep the address of an image shown only when the reader comes to it. */
const LAZY = ['data-src', 'data-original', 'data-lazy-src', 'data-url', 'data-lazy', 'data-cfsrc', 'data-full', 'data-image'];
const lastOf = (srcset: string | null) => srcset?.split(',').pop()?.trim().split(/\s+/)[0];

/**
 * The pages of the chapter in an HTML page: the images it shows, in document
 * order, or the list its reader keeps in a script (see chapterPages).
 */
export function pagesInHtml(html: string, pageUrl: string): PagesFound {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const absolute = (raw: string | null | undefined): string | undefined => {
    const value = raw?.trim();
    if (!value || /^(?:data|blob|javascript):/i.test(value)) return undefined;
    try {
      const url = new URL(value, pageUrl).href;
      return /^https?:/.test(url) ? url : undefined;
    } catch {
      return undefined;
    }
  };
  const urls: string[] = [];
  /** Images in a link to another page, with that page: covers of other series, each to its own. */
  const links = new Map<string, string>();
  const here = pageUrl.replace(/[?#].*$/, '');
  doc.querySelectorAll('img').forEach((img) => {
    const lazy = LAZY.map((name) => img.getAttribute(name)).find((v) => v && !v.startsWith('data:')) ?? lastOf(img.getAttribute('data-srcset'));
    const url = absolute(lazy ?? lastOf(img.getAttribute('srcset')) ?? img.getAttribute('src'));
    if (!url) return;
    urls.push(url);
    const link = absolute(img.closest('a[href]')?.getAttribute('href'));
    if (link && !link.startsWith(here) && !isImageUrl(link)) links.set(url, link);
  });
  const leading = new Set(links.values()).size >= 3 ? new Set(links.keys()) : undefined;
  return chapterPages(urls, html, pageUrl, leading);
}

/**
 * Address of the series artwork announced by the page (the image shared on
 * social networks, or the cover of the series header on manga sites).
 */
export function coverFromHtml(html: string, pageUrl: string): string | undefined {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const raw =
    doc.querySelector('meta[property="og:image"], meta[property="og:image:url"], meta[name="og:image"]')?.getAttribute('content') ??
    doc.querySelector('meta[name="twitter:image"], meta[property="twitter:image"]')?.getAttribute('content') ??
    doc.querySelector('.summary_image img, .thumb img, .manga-cover img, .series-cover img')?.getAttribute('src');
  if (!raw) return undefined;
  try {
    const url = new URL(raw.trim(), pageUrl).href;
    return /^https?:/.test(url) && !notAPage(url) ? url : undefined;
  } catch {
    return undefined;
  }
}

/** "Series - Chapter 12 - Site name - Read online" → "Series - Chapter 12". */
export function titleFromHtml(html: string): string {
  return cleanTitle(new DOMParser().parseFromString(html, 'text/html').title);
}

/** Chapter title out of a page title: the site name and "read online" go. */
export function cleanTitle(pageTitle: string): string {
  const raw = pageTitle.trim();
  if (!raw) return '';
  const parts = raw.split(/\s+[-|–—:]\s+/).filter(Boolean);
  const chapterIdx = parts.findIndex((p) => /(chap|ch\.|episode|ép|ep\.?\s*\d|第|화|話|回)/i.test(p));
  const kept = chapterIdx >= 0 ? parts.slice(0, chapterIdx + 1) : parts.slice(0, Math.min(2, parts.length));
  return kept.join(' - ').slice(0, 80);
}

const NEXT_WORD =
  /^\s*(?:next(?:\s+(?:chapter|episode|ep|page))?|(?:chapitre|[ée]pisode)?\s*suivante?|siguiente(?:\s+cap[ií]tulo)?|pr[óo]ximo(?:\s+cap[ií]tulo)?|weiter|n[äa]chstes?(?:\s+kapitel)?|다음\s*(?:화|회|편)?|次(?:へ|の話|話|の章)?|下一(?:章|话|話|页|頁|篇))\s*[›»→>]*\s*$/iu;
const NEXT_CLASS = /(?:^|[\s_-])next(?:$|[\s_-]|chap|page|ep)/i;

/**
 * Finds the link to the following chapter in a chapter page: rel="next",
 * the one its reader keeps in a script (the button leads nowhere before it
 * has run), a "next" class, or a link simply called "Next" / "Suivant" /
 * "다음화"… Only links to the same website count.
 */
export function findNextChapterUrl(html: string, pageUrl: string): string | undefined {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const page = new URL(pageUrl);
  const resolve = (el: Element | null | undefined): string | undefined => {
    const raw = el?.getAttribute('href')?.trim();
    if (!raw || raw.startsWith('#') || /^javascript:/i.test(raw)) return undefined;
    try {
      const u = new URL(raw, pageUrl);
      u.hash = '';
      if (!/^https?:$/.test(u.protocol) || u.hostname !== page.hostname) return undefined;
      // The page itself or the home page is not a next chapter.
      if (u.pathname === page.pathname && u.search === page.search) return undefined;
      if (u.pathname === '/' && !u.search) return undefined;
      return u.href;
    } catch {
      return undefined;
    }
  };
  for (const el of doc.querySelectorAll('link[rel~="next"][href], a[rel~="next"][href]')) {
    const url = resolve(el);
    if (url) return url;
  }
  const written = nextInScripts(html, pageUrl);
  if (written) return written;
  const anchors = [...doc.querySelectorAll('a[href]')];
  const byClass = anchors.find(
    (a) =>
      (NEXT_CLASS.test(a.getAttribute('class') ?? '') ||
        NEXT_CLASS.test(a.getAttribute('id') ?? '') ||
        NEXT_CLASS.test(a.parentElement?.getAttribute('class') ?? '')) &&
      resolve(a),
  );
  if (byClass) return resolve(byClass);
  const byText = anchors.find(
    (a) =>
      (NEXT_WORD.test(a.textContent ?? '') ||
        NEXT_WORD.test(a.getAttribute('title') ?? '') ||
        NEXT_WORD.test(a.getAttribute('aria-label') ?? '')) &&
      resolve(a),
  );
  return resolve(byText);
}

export interface UrlImportProgress {
  (done: number, total: number): void;
}

export interface UrlImportResult {
  images: ImportedImage[];
  /** Pages of the website that could not be downloaded. */
  missing?: MissingPage[];
  title: string;
  /** Artwork of the series (cover), when the page names one and it could be downloaded. */
  coverBlob?: Blob;
  /** Link to the following chapter found in the page, if any. */
  nextUrl?: string;
}

export interface ChapterPageFound {
  /** Addresses of the pages of the chapter, in order. */
  images: string[];
  /** Another list the page holds (see PagesFound). */
  other?: string[];
  title: string;
  nextUrl?: string;
  cover?: string;
}

/** Reads the page of a chapter: the addresses of its images, nothing downloaded. Null when the address is an image itself. */
export async function readChapterPage(url: string, proxy: string, signal?: AbortSignal): Promise<ChapterPageFound | null> {
  const { res, route } = await fetchAny(url, 'page', proxy, signal);
  if ((res.headers.get('content-type') ?? '').startsWith('image/')) return null;
  let html = await res.text();
  let found = pagesInHtml(html, url);
  // Images put in the page by its scripts: the relay that runs them is asked for the page.
  if (found.pages.length < 3 && !found.other && route !== 'jina') {
    const rendered = await fetchRendered(url, signal);
    const more = rendered ? pagesInHtml(rendered, url) : undefined;
    if (more && (more.other ?? more.pages).length > found.pages.length) {
      html = rendered!;
      found = more;
    }
  }
  const { pages: images, other } = found;
  const cover = coverFromHtml(html, url);
  return { images, other, title: titleFromHtml(html), nextUrl: findNextChapterUrl(html, url), cover: cover && !images.includes(cover) ? cover : undefined };
}

/**
 * Each line can be a direct image URL or the URL of a chapter page; in the
 * latter case the images of the page are downloaded (small ones are skipped).
 * Websites that block cross-site reads are fetched through free relays.
 */
export async function urlsToImages(
  lines: string[],
  proxy: string,
  onProgress?: UrlImportProgress,
  signal?: AbortSignal,
  onPage?: (url: string) => void,
): Promise<UrlImportResult> {
  const start = performance.now();
  const candidates: Candidate[] = [];
  let other: Candidate[] | undefined;
  let title = '';
  let nextUrl: string | undefined;
  let cover: { url: string; referer: string } | undefined;
  for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
    if (isImageUrl(line)) {
      candidates.push({ url: line, fromPage: false });
      continue;
    }
    onPage?.(line);
    const page = await readChapterPage(line, proxy, signal);
    if (!page) {
      candidates.push({ url: line, fromPage: false });
      continue;
    }
    title ||= page.title;
    nextUrl ??= page.nextUrl;
    if (!cover && page.cover) cover = { url: page.cover, referer: line };
    page.images.forEach((url) => candidates.push({ url, fromPage: true, referer: line }));
    other = page.other?.map((url) => ({ url, fromPage: true, referer: line }));
  }
  // (Several addresses given at once: their pages add up, nothing to choose.)
  const { images, missing } = await downloadFound(candidates, candidates.every((c) => c.referer === candidates[0].referer) ? other : undefined, { proxy, signal, onProgress });
  const coverBlob = cover ? await downloadCover(cover.url, proxy, cover.referer, signal) : undefined;
  logInfo('import', `Import par lien : ${images.length} image(s) sur ${candidates.length} trouvée(s)`, {
    titre: title,
    suivant: nextUrl,
    couverture: coverBlob ? cover?.url : undefined,
    manquantes: missing.length || undefined,
    ms: since(start),
  });
  return { images, missing, title, nextUrl, coverBlob };
}

/** What the "WebTrad" bookmark sends from a chapter page open in the browser. */
export interface PageHandoff {
  images: string[];
  /** Series artwork named by the page (og:image). */
  cover?: string;
  title?: string;
  page?: string;
  next?: string;
}

/**
 * Import from the image addresses of a page the reader opened in their own
 * browser (see the bookmarklet): websites that turn away relays (Cloudflare…)
 * still serve their images, which are downloaded as usual.
 */
export async function importFromHandoff(
  handoff: PageHandoff,
  proxy: string,
  onProgress?: UrlImportProgress,
  signal?: AbortSignal,
): Promise<UrlImportResult> {
  const { images, missing } = await downloadPages(
    pickChapterImages(handoff.images).map((url) => ({ url, fromPage: true, referer: handoff.page })),
    { proxy, signal, onProgress },
  );
  const coverBlob = handoff.cover ? await downloadCover(handoff.cover, proxy, handoff.page, signal) : undefined;
  return { images, missing, title: cleanTitle(handoff.title ?? ''), nextUrl: realNext(handoff.next, handoff.page), coverBlob };
}

/**
 * The series artwork, when it looks like one: portrait or square and big
 * enough (sites often announce their logo or a wide banner instead).
 */
export async function usableCover(blob: Blob): Promise<boolean> {
  try {
    const { width, height } = await imageSize(blob);
    return width >= 120 && height >= 120 && height >= width * 0.8;
  } catch {
    return false;
  }
}

export async function downloadCover(url: string, proxy: string, referer?: string, signal?: AbortSignal): Promise<Blob | undefined> {
  try {
    const { res } = await fetchAny(url, 'image', proxy, signal, referer);
    const blob = await res.blob();
    return (await usableCover(blob)) ? blob : undefined;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return undefined;
  }
}

// --- chapter creation -----------------------------------------------------------

const plainAddress = (url: string) => url.replace(/#.*$/, '').replace(/\/$/, '');

/** The same chapter, imported before with nothing but the logo of its website: this one takes its place. */
async function dropShells(chapter: Chapter): Promise<void> {
  if (isShell(sizesOf(chapter))) return;
  for (const c of await listChapters()) {
    if (c.id === chapter.id || !c.origin || plainAddress(c.origin) !== plainAddress(chapter.origin!) || !isShell(sizesOf(c))) continue;
    await deleteChapter(c.id);
    clearPosition(c.id);
    logInfo('import', `« ${c.title} » n’avait que le logo du site : remplacé`);
  }
}

export async function createChapter(input: {
  title: string;
  images: ImportedImage[];
  sourceLang: string;
  targetLang: string;
  origin?: string;
  nextUrl?: string;
  coverBlob?: Blob;
  layout?: Chapter['layout'];
  /** Read as it is: no OCR, no translation (the pages are ready at once). */
  raw?: boolean;
  /** Read as it is because the series is already in the target language. */
  sameLanguage?: boolean;
  /** Translated when it is first opened (downloaded ahead). */
  deferred?: boolean;
  /** Pages of the website that could not be downloaded: asked for again later (complete.ts). */
  missing?: MissingPage[];
}): Promise<Chapter> {
  const chapterId = uid();
  const pages: Page[] = [];
  const missing = [...(input.missing ?? [])];
  for (const [index, image] of input.images.entries()) {
    let size: { width: number; height: number };
    try {
      size = image.width && image.height ? { width: image.width, height: image.height } : await imageSize(image.blob);
    } catch (err) {
      // A damaged file, or of a kind the device does not read: never without a word.
      logWarn('import', `Image illisible laissée de côté : ${image.name}`, { type: image.blob.type, erreur: (err as Error).message });
      if (image.src && image.n) missing.push({ n: image.n, url: image.src });
      continue;
    }
    pages.push({
      id: uid(),
      chapterId,
      index,
      name: image.name,
      width: size.width,
      height: size.height,
      blob: image.blob,
      status: input.raw ? 'done' : 'pending',
      bubbles: [],
      ...(image.src ? { src: image.src } : {}),
    });
  }
  if (pages.length === 0) throw new Error('NO_IMAGES');
  pages.forEach((p, i) => (p.index = i));
  const now = Date.now();
  const chapter: Chapter = {
    id: chapterId,
    title: input.title.trim() || 'Chapitre',
    createdAt: now,
    updatedAt: now,
    sourceLang: input.sourceLang,
    targetLang: input.targetLang,
    pageIds: pages.map((p) => p.id),
    sizes: pages.flatMap((p) => [p.width, p.height]),
    cover: await makeThumbnail(pages[0].blob).catch(() => undefined),
    // The series artwork: from the site, else the one already chosen for its other chapters.
    seriesCover: input.coverBlob ? await makeCover(input.coverBlob, 480).catch(() => undefined) : undefined,
    origin: input.origin,
    nextUrl: input.nextUrl,
    layout: input.layout,
    ...(input.raw ? { raw: true, stats: { done: pages.length, errors: 0, total: pages.length } } : {}),
    ...(input.sameLanguage ? { sameLanguage: true } : {}),
    ...(input.deferred ? { deferred: true } : {}),
    ...(missing.length > 0 ? { missing: missing.sort((a, b) => a.n - b.n) } : {}),
    // Downloaded with what makes sure nothing is left out: not looked at again when it is opened.
    ...(input.images.some((i) => i.src) ? { checkedAt: now } : {}),
  };
  const known = await seriesCoverOf(chapter.title).catch(() => undefined);
  if (known?.chosen || (known && !chapter.seriesCover)) {
    // The reader's choice wins over what the site announces.
    chapter.seriesCover = known.cover;
    chapter.coverChosen = known.chosen || undefined;
  } else if (chapter.seriesCover) await shareSeriesCover(chapter.title, chapter.seriesCover).catch(() => undefined);
  await savePages(pages);
  await saveChapter(chapter);
  if (chapter.origin) await dropShells(chapter).catch(() => undefined);
  // Ask the browser not to evict the library when the device runs low on
  // space (Safari otherwise clears sites that were not opened for a week).
  void navigator.storage?.persist?.().catch(() => false);
  return chapter;
}

/** Guesses a chapter title from file names or a URL. */
export function guessTitle(source: string): string {
  if (/^https?:\/\//i.test(source)) {
    try {
      const url = new URL(source);
      const parts = url.pathname
        .split('/')
        .filter(Boolean)
        .map((p) => p.replace(/\.(html?|php|aspx?)$/i, ''));
      const name = parts.slice(-2).join(' ') || url.hostname;
      return decodeURIComponent(name).replace(/[_+-]+/g, ' ').trim().slice(0, 80);
    } catch {
      return source.slice(0, 80);
    }
  }
  const base = source.split(/[\\/]/).filter(Boolean).at(-2) ?? source;
  return decodeURIComponent(base)
    .replace(/\.(zip|cbz|jpe?g|png|webp)$/i, '')
    .replace(/[_+-]+/g, ' ')
    .trim()
    .slice(0, 80);
}
