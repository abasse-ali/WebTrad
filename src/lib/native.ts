/**
 * Bridge to the iPhone app (Capacitor). In the web version none of this runs:
 * `isNativeApp()` is false and the plugins are never called.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { imageSize } from './image';
import { logInfo } from './log';
import { cleanTitle, ImportError, pickChapterImages, usableCover, type ImportedImage, type UrlImportResult } from './importers';

interface BrowserPage {
  cancelled?: boolean;
  images?: string[];
  title?: string;
  page?: string;
  next?: string;
  /** Series artwork named by the page (og:image). */
  cover?: string;
  /** Opened out of sight: the page loaded but shows no chapter (the one after the last). */
  empty?: boolean;
}

/** A line read by the iPhone's text recogniser; boxes in pixels: [x0, y0, x1, y1]. */
export interface NativeLine {
  text: string;
  /** 0 to 1 (in practice 0.3, 0.5 or 1). */
  confidence: number;
  box: number[];
  /** Height of the line itself (its box is higher when it is tilted). */
  height: number;
  /** Degrees, clockwise. */
  angle: number;
  words: { text: string; box: number[] }[];
}

interface WebTradBrowserPlugin {
  open(options: { url?: string; labels: Record<string, string>; auto?: boolean; background?: boolean }): Promise<BrowserPage>;
  download(options: { urls: string[]; referer?: string }): Promise<{ files: { url: string; path: string }[]; failed: number }>;
  readClipboard(): Promise<{ text: string }>;
  keepAlive(options: { on: boolean }): Promise<void>;
  otherAudio(): Promise<{ playing: boolean }>;
  readText(options: { image: string; languages: string[] }): Promise<{ lines: NativeLine[] }>;
  volumeButtons(options: { on: boolean }): Promise<void>;
  addListener(event: 'progress', listener: (e: { done: number; total: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'volumeButton', listener: (e: { direction: 'up' | 'down' }) => void): Promise<PluginListenerHandle>;
}

const WebTradBrowser = registerPlugin<WebTradBrowserPlugin>('WebTradBrowser');

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/** Does the installed app have this method? (Its native code is older than the page after an update without a computer.) */
function nativeHas(method: string): boolean {
  if (!isNativeApp()) return false;
  const headers = (Capacitor as unknown as { PluginHeaders?: { name: string; methods: { name: string }[] }[] }).PluginHeaders;
  return Boolean(headers?.find((h) => h.name === 'WebTradBrowser')?.methods.some((m) => m.name === method));
}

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
  const urls = pickChapterImages(found.images);
  // The series artwork comes with the pages, with the same session (Cloudflare…).
  const cover = found.cover && !urls.includes(found.cover) ? found.cover : undefined;
  onProgress?.(0, urls.length);
  const listener = await WebTradBrowser.addListener('progress', (e) => onProgress?.(e.done, e.total));
  let files: { url: string; path: string }[];
  try {
    ({ files } = await WebTradBrowser.download({ urls: cover ? [...urls, cover] : urls, referer: found.page }));
  } finally {
    await listener.remove();
  }
  const images: ImportedImage[] = [];
  let coverBlob: Blob | undefined;
  for (const [i, file] of files.entries()) {
    try {
      if (cover && file.url === cover) {
        const blob = await (await fetch(Capacitor.convertFileSrc(file.path))).blob();
        if (await usableCover(blob)) coverBlob = blob;
        continue;
      }
      const blob = await (await fetch(Capacitor.convertFileSrc(file.path))).blob();
      const { width, height } = await imageSize(blob);
      if (width < 300 || height < 300) continue; // icons, ads, avatars
      const name = decodeURIComponent(new URL(file.url).pathname.split('/').pop() || 'image');
      images.push({ name: `${String(i + 1).padStart(3, '0')}-${name}`, blob });
    } catch {
      /* unreadable image: skipped */
    }
  }
  return { images, title: cleanTitle(found.title ?? ''), nextUrl: found.next || undefined, page: found.page, coverBlob };
}

/** iPhone app: a page opened out of sight only to see what it is (nothing downloaded); null when there is no chapter on it. */
export async function peekWithBrowser(url: string, labels: Record<string, string>): Promise<{ title: string; next?: string; images: number } | null> {
  const found = await WebTradBrowser.open({ url, labels, auto: true, background: true });
  if (found.empty || found.cancelled) return null;
  return { title: cleanTitle(found.title ?? ''), next: found.next || undefined, images: pickChapterImages(found.images ?? []).length };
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
  const { files } = await WebTradBrowser.download({ urls: [found.cover], referer: found.page });
  if (files.length === 0) return undefined;
  const blob = await (await fetch(Capacitor.convertFileSrc(files[0].path))).blob();
  return (await usableCover(blob)) ? blob : undefined;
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
