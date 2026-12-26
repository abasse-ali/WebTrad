/**
 * What the iPhone app does for the page beyond the web: its own browser, the
 * share sheet, the text recogniser, the volume buttons (see plugin.ts).
 */
import type { PluginListenerHandle } from '@capacitor/core';
import { downloadFound } from './download';
import { cleanTitle, ImportError, usableCover, type UrlImportResult } from './importers';
import { logInfo } from './log';
import { chapterPages, nextInScripts, realNext, type PagesFound } from './pick';
import { downloadNatively, isNativeApp, nativeHas, readFile, WebTradBrowser, type BrowserPage, type NativeLine } from './plugin';
import { getSettings } from './settings';

export { isNativeApp, type NativeLine } from './plugin';

/** The iPhone app reads text with the system's own recogniser (TextReader.swift): better than the web's, and nothing to download. */
export function canReadText(): boolean {
  return nativeHas('readText');
}

/** The lines of an image (base64); no language: the system tells which. Rejects for a language it does not read. */
export async function readTextNatively(image: string, languages: string[]): Promise<NativeLine[]> {
  return (await WebTradBrowser.readText({ image, languages })).lines;
}

export interface BrowserImport extends UrlImportResult {
  /** Address of the chapter page the images come from. */
  page?: string;
}

const scriptsIn = (found: BrowserPage) => (found.scripts && found.page ? `<script>${found.scripts}</script>` : '');

/** The pages of the chapter among what the browser found: the images shown, or the list its reader keeps in a script (see chapterPages). */
const pagesFound = (found: BrowserPage): PagesFound => chapterPages(found.images ?? [], scriptsIn(found), found.page ?? '');

/** The link to the next chapter: the one of the page, else the one its reader keeps in a script. */
const nextFound = (found: BrowserPage): string | undefined => realNext(found.next, found.page) ?? (found.page ? nextInScripts(scriptsIn(found), found.page) : undefined);

/**
 * Opens the in-app browser; when the reader taps "Get pages", the images of
 * the page are downloaded with the browser's session. Null when closed.
 * `background`: the page is loaded out of sight while the app stays usable
 * (an older app shows it, as before); a page with no chapter on it is then
 * PAGE_UNREACHABLE, as a missing page is.
 */
export async function importFromBrowser(
  url: string | undefined,
  labels: Record<string, string>,
  onProgress?: (done: number, total: number) => void,
  auto = false,
  background = false,
  signal?: AbortSignal,
): Promise<BrowserImport | null> {
  const found = await WebTradBrowser.open({ url, labels, auto, background });
  if (found.empty) {
    logInfo('import', 'Navigateur intégré (en arrière-plan) : aucun chapitre sur la page', { url });
    throw new ImportError('PAGE_UNREACHABLE', url ?? '', 'no chapter on the page');
  }
  if (found.cancelled || !found.images?.length) {
    logInfo('import', 'Navigateur intégré fermé sans récupérer de pages', { url });
    return null;
  }
  logInfo('import', `Navigateur intégré : ${found.images.length} image(s) sur la page`, { page: found.page, auto });
  const { pages: urls, other } = pagesFound(found);
  onProgress?.(0, urls.length);
  const candidates = (list: string[]) => list.map((address) => ({ url: address, fromPage: true, referer: found.page }));
  const { images, missing } = await downloadFound(candidates(urls), other && candidates(other), { proxy: getSettings().corsProxy, signal, onProgress });
  // The series artwork, with the same session (Cloudflare…).
  const coverBlob = found.cover && !urls.includes(found.cover) ? await coverOf(found.cover, found.page).catch(() => undefined) : undefined;
  return { images, missing, title: cleanTitle(found.title ?? ''), nextUrl: nextFound(found), page: found.page, coverBlob };
}

/** An image downloaded by the phone, when it looks like the artwork of a series. */
async function coverOf(url: string, referer?: string): Promise<Blob | undefined> {
  const [file] = await downloadNatively([url], referer);
  const blob = file && (await readFile(file.path));
  return blob && (await usableCover(blob)) ? blob : undefined;
}

/** The addresses of the pages of a chapter, its page opened out of sight; null when there is no chapter on it. */
export async function pagesWithBrowser(url: string, labels: Record<string, string>): Promise<{ images: string[]; other?: string[]; page?: string } | null> {
  const found = await WebTradBrowser.open({ url, labels, auto: true, background: true });
  if (found.empty || found.cancelled || !found.images?.length) return null;
  const { pages, other } = pagesFound(found);
  return { images: pages, other, page: found.page };
}

/** iPhone app: a page opened out of sight only to see what it is (nothing downloaded); null when there is no chapter on it. */
export async function peekWithBrowser(url: string, labels: Record<string, string>): Promise<{ title: string; next?: string; images: number } | null> {
  const found = await WebTradBrowser.open({ url, labels, auto: true, background: true });
  if (found.empty || found.cancelled) return null;
  const { pages, other = [] } = pagesFound(found);
  return { title: cleanTitle(found.title ?? ''), next: nextFound(found), images: Math.max(pages.length, other.length) };
}

/** iPhone app: files are handed to the share sheet (save to Files, send…). */
export async function shareFile(blob: Blob, filename: string): Promise<void> {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  const { uri } = await Filesystem.writeFile({ path: filename, data, directory: Directory.Cache });
  await Share.share({ title: filename, files: [uri] });
}

/** iPhone app: several images handed to the share sheet at once ("Save N images"). */
export async function shareFiles(files: { blob: Blob; name: string }[]): Promise<void> {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const uris: string[] = [];
  for (const file of files) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file.blob);
    });
    const { uri } = await Filesystem.writeFile({ path: `export/${file.name}`, data, directory: Directory.Cache, recursive: true });
    uris.push(uri);
  }
  await Share.share({ files: uris });
}

/**
 * iPhone app: opens a chapter page in the in-app browser (behind its
 * progress card) only to get the series artwork it names.
 */
export async function coverWithBrowser(url: string, labels: Record<string, string>): Promise<Blob | undefined> {
  const found = await WebTradBrowser.open({ url, labels, auto: true });
  if (found.cancelled || !found.cover) return undefined;
  return coverOf(found.cover, found.page);
}

/**
 * Text of the clipboard. In the iPhone app it is read natively: no "Paste"
 * bubble at each tap (iOS asks once, and can be told to always allow).
 */
export async function readClipboard(): Promise<string> {
  if (isNativeApp()) {
    try {
      return (await WebTradBrowser.readClipboard()).text;
    } catch {
      /* older app build: the web way below */
    }
  }
  return navigator.clipboard.readText();
}

/** iPhone app: keeps the app running in the background while `on` (silent audio, see the plugin). */
export async function nativeKeepAlive(on: boolean): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await WebTradBrowser.keepAlive({ on });
  } catch {
    /* older app build */
  }
}

/** iPhone app: is another app (a video in Safari, YouTube, music) playing sound right now? */
export async function otherAudioPlaying(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    return (await WebTradBrowser.otherAudio()).playing;
  } catch {
    /* older app build: assume nothing plays */
    return false;
  }
}

/**
 * iPhone app: the volume buttons turn the pages while `on` (the volume
 * itself does not change). Returns a function that stops it. Nothing
 * happens with an app installed before this feature (its native code has
 * no such method): the buttons stay the volume.
 */
export function volumeButtonsTurnPages(onPress: (direction: 'up' | 'down') => void): () => void {
  if (!isNativeApp()) return () => undefined;
  let stopped = false;
  let handle: PluginListenerHandle | undefined;
  void (async () => {
    try {
      handle = await WebTradBrowser.addListener('volumeButton', (e) => onPress(e.direction));
      if (stopped) {
        void handle.remove();
        return;
      }
      await WebTradBrowser.volumeButtons({ on: true });
      logInfo('app', 'Boutons de volume : ils font défiler les pages du lecteur');
    } catch {
      /* older app build: the buttons stay the volume */
      void handle?.remove();
    }
  })();
  return () => {
    stopped = true;
    void handle?.remove();
    void WebTradBrowser.volumeButtons({ on: false }).catch(() => undefined);
  };
}
