/**
 * What is done on the picture of a page, by name: the same functions on the
 * thread of the pages (pages.worker.ts) and, where there is none, on the
 * app's.
 */
import type { ChapterOf } from './appside';
import { bitmapPixels, context2d, coverOf, createCanvas, decodeImage, drawPart, thumbnailOf, type DecodedImage } from './image';
import type { Erased } from './layout';
import { looksOn } from './looks';
import { numberedStrip } from './numbered';
import { detectPageLanguage, ocrPage, ocrRegion, type PageOcrOptions } from './ocr';
import type { Box } from './text';
import type { Drawn } from './tint';
import { greyPage, studyPage, tintPage, tryPalettes } from './tintpage';
import type { Bubble } from './types';
import { cutAtEnd, guardRows, hasLettering, joinCut, rowBusy, showsLetters, visionPage, type VisionOptions } from './vision';

/** A file, an image or what opens one, and which rows of it go where in a picture (all of it when not said). */
export interface Part {
  file: Blob | ImageBitmap | (() => Promise<DecodedImage>);
  from?: number;
  at?: number;
  h?: number;
}

async function opened(file: Part['file']): Promise<DecodedImage> {
  if (typeof file === 'function') return file();
  return file instanceof Blob ? decodeImage(file) : { source: file, width: file.width, height: file.height, close: () => file.close() };
}

const canvasPicture = (canvas: HTMLCanvasElement): DecodedImage => ({
  source: canvas,
  width: canvas.width,
  height: canvas.height,
  close: () => void (canvas.width = canvas.height = 0),
});

/** The picture made of these parts, one under the other; `size`: that of the whole. */
export async function drawn(parts: Part[], size?: { width: number; height: number }): Promise<DecodedImage> {
  if (!size) return opened(parts[0].file);
  const canvas = createCanvas(size.width, size.height);
  const c = context2d(canvas);
  c.imageSmoothingQuality = 'high';
  for (const { file, from = 0, at = 0, h } of parts) {
    const image = await opened(file);
    try {
      const rows = Math.min(h ?? image.height, image.height - from);
      drawPart(c, image, { x: 0, y: from, w: image.width, h: rows }, { x: 0, y: at, w: size.width, h: rows });
    } finally {
      image.close();
    }
  }
  return canvasPicture(canvas);
}

/** Some rows of a picture, as a picture of their own. */
export function cutFrom(image: DecodedImage, top: number, height: number): DecodedImage {
  const canvas = createCanvas(image.width, height);
  drawPart(context2d(canvas), image, { x: 0, y: top, w: image.width, h: height }, { x: 0, y: 0, w: image.width, h: height });
  return canvasPicture(canvas);
}

/** The rows of a picture: how busy each is, and those not to cut through (see planChunks). */
export interface Rows {
  busy: Uint16Array;
  guard?: Uint8Array;
}

export const pageJobs = {
  vision: (image: DecodedImage, signal: AbortSignal, chapter: ChapterOf, context?: string, opts?: VisionOptions) => visionPage(image, chapter, signal, context, opts),
  read: (image: DecodedImage, signal: AbortSignal, lang: string, opts: PageOcrOptions) => ocrPage(image, lang, { ...opts, signal }),
  readBox: (image: DecodedImage, _signal: AbortSignal, box: Box, lang: string, minConfidence: number) => ocrRegion(image, box, lang, minConfidence),
  language: (image: DecodedImage) => detectPageLanguage(image),
  hasText: async (image: DecodedImage, signal: AbortSignal) => hasLettering(image) || showsLetters(image, signal),
  rows: async (image: DecodedImage, _signal: AbortSignal, guarded: boolean): Promise<Rows> => {
    const px = bitmapPixels(image);
    let guard: Uint8Array | undefined;
    try {
      if (guarded) guard = guardRows(px, bitmapPixels(image, 0.5));
    } catch {
      // Not known: such a stretch goes to the next gutter, as before.
    }
    return { busy: rowBusy(px), guard };
  },
  looks: async (image: DecodedImage, _signal: AbortSignal, items: Bubble[], all: Bubble[]) => looksOn(image, items, all),
  numbered: (image: DecodedImage, _signal: AbortSignal, places: Box[]) => numberedStrip(image, places),
  thumbnail: (image: DecodedImage) => thumbnailOf(image),
  cover: (image: DecodedImage, _signal: AbortSignal, width: number) => coverOf(image, width),
  grey: (image: DecodedImage) => greyPage(image),
  tint: (image: DecodedImage, signal: AbortSignal, erased: Erased[], drawn: Drawn) => tintPage(image, signal, erased, drawn),
  study: (image: DecodedImage, signal: AbortSignal, drawn: Drawn) => studyPage(image, signal, drawn),
  palettes: (image: DecodedImage, _signal: AbortSignal, erased: Erased[], drawn: Drawn) => tryPalettes(image, erased, drawn),
  cutAtEnd: async (image: DecodedImage) => cutAtEnd(image),
  joinCut: (image: DecodedImage, signal: AbortSignal, chapter: ChapterOf, at: number, first: { height: number; bubbles: Bubble[] }, context?: string) => joinCut(image, chapter, signal, at, first, context),
};

export type PageJobs = typeof pageJobs;
export type JobName = keyof PageJobs;
/** What a job is given after the picture and the signal. */
export type JobArgs<K extends JobName> = Parameters<PageJobs[K]> extends [unknown, unknown, ...infer Rest] ? Rest : [];
export type JobResult<K extends JobName> = Awaited<ReturnType<PageJobs[K]>>;
