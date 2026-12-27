/**
 * What the work on the pages (vision.ts, ocr.ts) needs of the app: the AI, the
 * iPhone's own reader, Tesseract, the small networks, the chapters kept on
 * the device. That work is done on a thread of its own, which has none
 * of them: it asks for them with messages (pagelink.ts). On the app's own
 * thread they are called as they are (services.ts).
 */
import type { OcrResult } from './nativeocr';
import type { NativeLine } from './plugin';
import type { Drawn } from './tint';
import type { visionTranslate } from './translate/llm';
import type { Chapter } from './types';

/** What the work on a page knows of its chapter (its covers and the list of its pages stay behind). */
export type ChapterOf = Pick<Chapter, 'id' | 'title' | 'sourceLang' | 'targetLang' | 'autoSource' | 'layout'>;

/** An image for the AI, and the size it has. */
export interface Sent {
  image: string;
  width: number;
  height: number;
}

/** What of the settings and of the device changes how a page is read. */
export interface PagePrefs {
  /** How many times taller than usual the passages read by the AI are. */
  passages: number;
  minConfidence: number;
  /** The iPhone reads texts itself. */
  canReadText: boolean;
}

export interface AppSide {
  prefs(): PagePrefs;
  /** One image read and translated by the AI. `texts`: how many are seen on it from here. */
  askImage(image: Sent, chapter: ChapterOf, signal: AbortSignal, context?: string, texts?: number): ReturnType<typeof visionTranslate>;
  /** Texts the AI read and left without a translation. */
  translateApart(texts: string[], chapter: ChapterOf, signal: AbortSignal): Promise<string[]>;
  /** The language the AI told, kept with the chapter unless one was found meanwhile; the one kept. */
  foundLanguage(chapter: ChapterOf, code: string, signal: AbortSignal): Promise<string>;
  /** The lines of an image (base64) read by the iPhone. */
  readNatively(image: string, languages: string[]): Promise<NativeLine[]>;
  readByTesseract(lang: string, image: HTMLCanvasElement | Blob, psm: string): Promise<OcrResult>;
  /** The two maps of a picture (see smallnets.ts); null when the device cannot run the network. */
  seeLetters(rgba: Uint8ClampedArray, w: number, h: number): Promise<Uint8Array[] | null>;
  /** The layer of colour of a page in black and white, then what is known of its series (see tint.ts); null when the device cannot make them. */
  seeColours(grey: Uint8ClampedArray, w: number, h: number, drawn: Drawn): Promise<Uint8Array[] | null>;
}

let side: AppSide | undefined;

export function setAppSide(to: AppSide): void {
  side = to;
}

export function app(): AppSide {
  if (!side) throw new Error('No app to ask');
  return side;
}
