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
import { listChapters } from './db';
import { keepWorking } from './keepalive';
import { createChapter, guessTitle, ImportError, isImageUrl } from './importers';
import { AUTO } from './languages';
import { logError, logInfo } from './log';
import { fetchChapter, seriesInLanguage } from './quick';
import { guessNextUrl, seriesOf } from './series';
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

/** Downloads the chapters after `from`, until the last one (or a stop). */
export async function downloadRest(from: Chapter): Promise<void> {
  if (controller) return;
  const own = new AbortController();
  controller = own;
  const settings = getSettings();
  const t = (key: MessageKey, vars?: Record<string, string | number>) => translate(settings.uiLang, key, vars);
  const series = seriesOf(from.title).name || from.title;
  // Read as it is: when chosen for this chapter, or when the series is already in the target language.
  const sameLang = Boolean(from.sameLanguage) || (await seriesInLanguage(from.title, from.targetLang));
  const raw = Boolean(from.raw) || sameLang;
  let done = 0;
  let skipped = 0;
  let endReached = false;
  const show = (message: string, running = true, error = false) => set({ series, done, skipped, message, running, error });
  show(t('batch.start'));
  logInfo('import', `Téléchargement de la suite de « ${series} »${raw ? ' (tel quel)' : ' (traduit à l’ouverture)'}, en arrière-plan`);
  // Goes on when the reader leaves the app or locks the phone.
  keepWorking('batch', true);
  try {
    const library = await listChapters();
    const known = new Map(library.filter((c) => c.origin).map((c) => [c.origin!, c]));
    const visited = new Set<string>();
    let url = nextUrlOf(from);
    let lastTitle = from.title;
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
      const n = done + skipped + 1;
      show(t('batch.fetching', { n }));
      let found;
      try {
        found = await fetchChapter(url, t, (got, total) => show(t('batch.images', { n, done: got, total })), own.signal, undefined, true);
      } catch (err) {
        if (own.signal.aborted) break;
        // The chapter after the last one does not exist: the end of the series.
        if (err instanceof ImportError && err.code === 'PAGE_UNREACHABLE') {
          endReached = true;
          break;
        }
        throw err;
      }
      if (own.signal.aborted) break;
      // The in-app browser closed by the reader: stopped there.
      if (!found) break;
      const title = found.title || guessTitle(url);
      if (found.images.length === 0 || !sameSeries(title, lastTitle) || (found.page && visited.has(found.page) && found.page !== url)) {
        endReached = true;
        break;
      }
      await createChapter({
        title,
        images: found.images,
        sourceLang: from.sourceLang !== AUTO ? from.sourceLang : settings.sourceLang,
        targetLang: from.targetLang,
        layout: from.layout,
        origin: found.page ?? url,
        nextUrl: found.nextUrl,
        coverBlob: found.coverBlob,
        raw,
        sameLanguage: sameLang || undefined,
        deferred: raw ? undefined : true,
      });
      done++;
      lastTitle = title;
      const page = found.page ?? url;
      visited.add(page);
      url = found.nextUrl ?? (isImageUrl(page) ? null : guessNextUrl(page));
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
