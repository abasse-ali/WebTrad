/**
 * "Download the rest of the series": the chapters after one, imported one by
 * one from the link to the following chapter of each page (else the chapter
 * number of the address, plus one), until the last one. Only the images are
 * downloaded: a chapter is translated when it is opened (no AI request for
 * the ones never read), or shown as it is when the series is already in the
 * target language. Chapters already in the library are skipped, so a stopped
 * download goes on where it stopped when started again.
 *
 * It runs in the background: on the iPhone the pages behind an anti-bot
 * wall are opened in the in-app browser out of sight (the reader goes on
 * reading meanwhile), and the app keeps running when the reader leaves it.
 */
import { useSyncExternalStore } from 'react';
import { translate, type MessageKey } from '../i18n';
import { numberName } from './chaptername';
import { completeLater } from './complete';
import { listChapters, patchChapter } from './db';
import { isShell, sizesOf } from './download';
import { keepWorking } from './keepalive';
import { createChapter, guessTitle, ImportError, isImageUrl } from './importers';
import { AUTO } from './languages';
import { logError, logInfo } from './log';
import { startChapter } from './pipeline';
import { fetchChapter, seriesInLanguage } from './quick';
import { guessNextUrl, neighbours, seriesOf } from './series';
import { getSettings } from './settings';
import type { Chapter } from './types';

/** A safety stop: a website whose "next" link loops forever is not followed past this. */
export const MAX_CHAPTERS = 200;

export interface BatchState {
  series: string;
  done: number;
  skipped: number;
  message: string;
  running: boolean;
  error?: boolean;
  /** Number of the chapter being downloaded, when the series says it. */
  chapter?: number;
}

let state: BatchState | null = null;
let controller: AbortController | null = null;
const listeners = new Set<() => void>();

function set(next: BatchState | null): void {
  state = next;
  listeners.forEach((l) => l());
}

export function useBatch(): BatchState | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function batchRunning(): boolean {
  return controller !== null;
}

/** Stops the download (the chapters already downloaded stay). */
export function stopBatch(): void {
  controller?.abort();
}

export function dismissBatch(): void {
  if (!controller) set(null);
}

/** The address of the chapter after `chapter`, when it is known or can be guessed. */
export function nextUrlOf(chapter: Pick<Chapter, 'nextUrl' | 'origin'>): string | null {
  return chapter.nextUrl ?? (chapter.origin && !isImageUrl(chapter.origin) ? guessNextUrl(chapter.origin) : null);
}

/** A page that is not a chapter of the same series (a redirect to the home page…) ends the download. */
export function sameSeries(a: string, b: string): boolean {
  const ka = seriesOf(a).key;
  const kb = seriesOf(b).key;
  return !ka || !kb || ka === kb;
}

/** How the chapters after `from` are kept: read as they are when it is, or when the series is already in the target language. */
async function sameWay(from: Chapter): Promise<{ raw: boolean; sameLang: boolean }> {
  const sameLang = Boolean(from.sameLanguage) || (await seriesInLanguage(from.title, from.targetLang));
  return { raw: Boolean(from.raw) || sameLang, sameLang };
}

/**
 * The chapter at `url`, imported the way `from` was: 'end' when the series
 * stops before it (no such page, or one of something else), null when the
 * reader stopped it. `visited`: the pages already gone through.
 */
async function importFollowing(
  url: string,
  from: Chapter,
  lastTitle: string,
  way: { raw: boolean; sameLang: boolean },
  visited: Set<string>,
  signal: AbortSignal,
  onImages: (done: number, total: number) => void,
): Promise<{ chapter: Chapter; page: string; next: string | null } | 'end' | null> {
  const settings = getSettings();
  const t = (key: MessageKey) => translate(settings.uiLang, key);
  let found;
  try {
    found = await fetchChapter(url, t, onImages, signal, undefined, true);
  } catch (err) {
    if (signal.aborted) return null;
    // The chapter after the last one does not exist: the end of the series.
    if (err instanceof ImportError && err.code === 'PAGE_UNREACHABLE') return 'end';
    throw err;
  }
  // The in-app browser closed by the reader: stopped there.
  if (signal.aborted || !found) return null;
  const title = found.title || guessTitle(url);
  if (found.images.length === 0 || !sameSeries(title, lastTitle) || (found.page && visited.has(found.page) && found.page !== url)) return 'end';
  const chapter = await createChapter({
    title,
    images: found.images,
    sourceLang: from.sourceLang !== AUTO ? from.sourceLang : settings.sourceLang,
    targetLang: from.targetLang,
    layout: from.layout,
    origin: found.page ?? url,
    nextUrl: found.nextUrl,
    coverBlob: found.coverBlob,
    missing: found.missing,
    raw: way.raw,
    sameLanguage: way.sameLang || undefined,
    deferred: way.raw ? undefined : true,
  });
  if (found.missing?.length) completeLater(chapter.id);
  const page = found.page ?? url;
  return { chapter, page, next: found.nextUrl ?? (isImageUrl(page) ? null : guessNextUrl(page)) };
}

/**
 * The chapter that follows `from`, for reading on without a touch (the voice
 * goes from one chapter to the next): the one of the library, else imported
 * from the website. Null when the series ends there, or when it was stopped.
 */
export async function bringNext(from: Chapter, signal: AbortSignal): Promise<Chapter | null> {
  const there = async () => neighbours(await listChapters(), from).next ?? null;
  let next = await there();
  // "Download the rest" is under way: it brings it.
  while (!next && controller && !signal.aborted) {
    await new Promise((r) => setTimeout(r, 1500));
    next = await there();
  }
  if (next || signal.aborted) return next;
  const url = nextUrlOf(from);
  if (!url) return null;
  logInfo('import', `Chapitre suivant préparé pour la lecture à voix haute : ${url}`);
  const got = await importFollowing(url, from, from.title, await sameWay(from), new Set(from.origin ? [from.origin] : []), signal, () => undefined);
  return got && got !== 'end' ? got.chapter : null;
}

/** Translates now a chapter that would wait for its opening (or whose translation was interrupted). */
export async function makeReady(chapter: Chapter): Promise<void> {
  if (chapter.raw) return;
  if (chapter.deferred) await patchChapter(chapter.id, { deferred: false }, false);
  else if (chapter.stats && chapter.stats.done >= chapter.stats.total) return;
  void startChapter(chapter.id);
}

/** Downloads the chapters after `from`, until the last one (or a stop). */
export async function downloadRest(from: Chapter): Promise<void> {
  if (controller) return;
  const own = new AbortController();
  controller = own;
  const settings = getSettings();
  const t = (key: MessageKey, vars?: Record<string, string | number>) => translate(settings.uiLang, key, vars);
  const series = seriesOf(from.title).name || from.title;
  const way = await sameWay(from);
  const { raw } = way;
  let done = 0;
  let skipped = 0;
  let endReached = false;
  let lastTitle = from.title;
  /** The chapter after the last one gone through: its number, else how many were. */
  const upcoming = () => {
    const { number } = seriesOf(lastTitle);
    return number === null ? undefined : Math.floor(number) + 1;
  };
  const show = (message: string, running = true, error = false) => set({ series, done, skipped, message, running, error, chapter: running ? upcoming() : undefined });
  show(t('batch.start'));
  logInfo('import', `Téléchargement de la suite de « ${series} »${raw ? ' (tel quel)' : ' (traduit à l’ouverture)'}, en arrière-plan`);
  // Goes on when the reader leaves the app or locks the phone.
  keepWorking('batch', true);
  try {
    const library = await listChapters();
    // (A chapter of which only the logo of the website came is not there.)
    const known = new Map(library.filter((c) => c.origin && !isShell(sizesOf(c))).map((c) => [c.origin!, c]));
    const visited = new Set<string>();
    let url = nextUrlOf(from);
    while (url && done + skipped < MAX_CHAPTERS && !own.signal.aborted) {
      if (visited.has(url)) break;
      visited.add(url);
      // Already in the library: skipped, its own link leads on.
      const have = known.get(url);
      if (have) {
        skipped++;
        lastTitle = have.title;
        url = nextUrlOf(have);
        continue;
      }
      const what = numberName(t, upcoming() ?? done + skipped + 1, seriesOf(lastTitle).volume);
      show(t('batch.fetching', { what }));
      const got = await importFollowing(url, from, lastTitle, way, visited, own.signal, (images, total) => show(t('batch.images', { what, done: images, total })));
      if (got === 'end') endReached = true;
      if (!got || got === 'end') break;
      done++;
      lastTitle = got.chapter.title;
      visited.add(got.page);
      url = got.next;
      // A short pause between chapters: the website is not hammered.
      await new Promise((r) => setTimeout(r, 800));
    }
    if (!url) endReached = true;
    const key: MessageKey = own.signal.aborted ? 'batch.stopped' : endReached ? 'batch.end' : 'batch.limit';
    logInfo('import', `Suite de « ${series} » : ${done} chapitre(s) téléchargé(s), ${skipped} déjà là`);
    controller = null;
    show(t(key, { done, skipped, max: MAX_CHAPTERS }) + (done > 0 && !raw ? ` ${t('batch.later')}` : ''), false);
  } catch (err) {
    controller = null;
    const message = (err as Error).message || String(err);
    logError('import', `Suite de « ${series} » interrompue : ${message}`);
    show(t('batch.error', { done, message }), false, true);
  } finally {
    if (controller === own) controller = null;
    keepWorking('batch', false);
  }
}
