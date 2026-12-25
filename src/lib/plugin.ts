/**
 * The native part of the iPhone app (WebTradBrowserPlugin.swift), as the page
 * sees it. In the web version none of this runs: `isNativeApp()` is false and
 * the plugin is never called.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface BrowserPage {
  cancelled?: boolean;
  images?: string[];
  title?: string;
  page?: string;
  next?: string;
  /** Series artwork named by the page (og:image). */
  cover?: string;
  /** Opened out of sight: the page loaded but shows no chapter (the one after the last). */
  empty?: boolean;
  /** The scripts of the page that name images: many readers keep the list of the pages there. */
  scripts?: string;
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

export interface DownloadedFile {
  url: string;
  path: string;
}

interface WebTradBrowserPlugin {
  open(options: { url?: string; labels: Record<string, string>; auto?: boolean; background?: boolean }): Promise<BrowserPage>;
  download(options: { urls: string[]; referer?: string }): Promise<{ files: DownloadedFile[]; failed: number }>;
  readClipboard(): Promise<{ text: string }>;
  keepAlive(options: { on: boolean }): Promise<void>;
  otherAudio(): Promise<{ playing: boolean }>;
  readText(options: { image: string; languages: string[] }): Promise<{ lines: NativeLine[] }>;
  volumeButtons(options: { on: boolean }): Promise<void>;
  addListener(event: 'progress', listener: (e: { done: number; total: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'volumeButton', listener: (e: { direction: 'up' | 'down' }) => void): Promise<PluginListenerHandle>;
}

export const WebTradBrowser = registerPlugin<WebTradBrowserPlugin>('WebTradBrowser');

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/** Does the installed app have this method? (Its native code is older than the page after an update without a computer.) */
export function nativeHas(method: string): boolean {
  if (!isNativeApp()) return false;
  const headers = (Capacitor as unknown as { PluginHeaders?: { name: string; methods: { name: string }[] }[] }).PluginHeaders;
  return Boolean(headers?.find((h) => h.name === 'WebTradBrowser')?.methods.some((m) => m.name === method));
}

/** What the page can read of a file written by the native part. */
export async function readFile(path: string): Promise<Blob> {
  return (await fetch(Capacitor.convertFileSrc(path))).blob();
}

/**
 * Files downloaded by the phone itself, with the session of the in-app
 * browser; the ones that did not come are simply not in the answer. The
 * position of each in `urls` comes with it: the phone may write an address
 * another way than the page does.
 */
export async function downloadNatively(urls: string[], referer?: string, onDone?: (done: number) => void): Promise<{ at: number; path: string }[]> {
  if (urls.length === 0) return [];
  const listener = onDone ? await WebTradBrowser.addListener('progress', (e) => e.total === urls.length && onDone(e.done)) : undefined;
  try {
    const { files } = await WebTradBrowser.download({ urls, referer });
    const used = new Set<number>();
    return files.flatMap((f) => {
      let at = urls.findIndex((u, i) => u === f.url && !used.has(i));
      // "007.webp" is the seventh address asked for.
      if (at < 0) at = Number(/(\d+)\.\w+$/.exec(f.path)?.[1] ?? 0) - 1;
      if (at < 0 || at >= urls.length || used.has(at)) return [];
      used.add(at);
      return [{ at, path: f.path }];
    });
  } finally {
    await listener?.remove();
  }
}
