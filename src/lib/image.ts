import type { Pixels } from './imageproc';
import type { Box } from './text';

/** A decoded image that can be drawn on a canvas, whatever API produced it. */
export interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

function fromBitmap(b: ImageBitmap): DecodedImage {
  return { source: b, width: b.width, height: b.height, close: () => b.close() };
}

/** On the thread of the pages (pages.worker.ts) there is no document: canvases are off the screen. */
const OFF_SCREEN = typeof document === 'undefined' && typeof OffscreenCanvas === 'function';

async function viaElement(blob: Blob): Promise<DecodedImage> {
  if (OFF_SCREEN) throw new Error('image not decoded off the screen');
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try {
    await img.decode();
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    close: () => {
      URL.revokeObjectURL(url);
      img.removeAttribute('src');
    },
  };
}

/**
 * Decodes an image blob. Safari sometimes refuses `createImageBitmap` on
 * blobs read back from IndexedDB ("An error occured reading the Blob
 * argument") while it still displays them: fall back to a fresh in-memory
 * copy, then to a plain <img> element.
 */
export async function decodeImage(blob: Blob): Promise<DecodedImage> {
  try {
    return fromBitmap(await createImageBitmap(blob));
  } catch {
    /* try the fallbacks below */
  }
  let copy: Blob | null = null;
  try {
    copy = new Blob([await blob.arrayBuffer()], { type: blob.type || 'image/jpeg' });
  } catch {
    /* the bytes cannot be read directly: an object URL may still work */
  }
  if (copy) {
    try {
      return fromBitmap(await createImageBitmap(copy));
    } catch {
      return viaElement(copy);
    }
  }
  return viaElement(blob);
}

/** (Off the screen, a canvas of another kind that draws the same way: what it does not have, `jpegOf` and `toSend` do.) */
export function createCanvas(width: number, height: number): HTMLCanvasElement {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (OFF_SCREEN) return new OffscreenCanvas(w, h) as unknown as HTMLCanvasElement;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => failed(reader.error ?? new Error('Image encoding failed'));
    reader.readAsDataURL(blob);
  });
}

const offScreen = (canvas: HTMLCanvasElement) => canvas as unknown as OffscreenCanvas;

/** The canvas as a JPEG written as text (a data URL). */
export async function jpegOf(canvas: HTMLCanvasElement, quality: number): Promise<string> {
  if (!OFF_SCREEN) return canvas.toDataURL('image/jpeg', quality);
  return dataUrl(await offScreen(canvas).convertToBlob({ type: 'image/jpeg', quality }));
}

/** The canvas in a form that goes from one thread to the other. */
export async function toSend(canvas: HTMLCanvasElement): Promise<HTMLCanvasElement | Blob> {
  return OFF_SCREEN ? offScreen(canvas).convertToBlob() : canvas;
}

export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D unavailable');
  return ctx;
}

/** Draws (part of) a bitmap at `scale` and returns its RGBA pixels. */
export function bitmapPixels(bitmap: DecodedImage, scale = 1, crop?: Box): Pixels {
  const sx = crop?.x ?? 0;
  const sy = crop?.y ?? 0;
  const sw = crop?.w ?? bitmap.width;
  const sh = crop?.h ?? bitmap.height;
  const canvas = createCanvas(sw * scale, sh * scale);
  const ctx = context2d(canvas);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap.source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { data: img.data, width: img.width, height: img.height };
}

export function pixelsToCanvas(px: Pixels): HTMLCanvasElement {
  const canvas = createCanvas(px.width, px.height);
  context2d(canvas).putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/jpeg', quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))), type, quality),
  );
}

/** Small cover for the library: top part of the first page. */
export async function makeThumbnail(blob: Blob, width = 240): Promise<string> {
  const bitmap = await decodeImage(blob);
  const scale = width / bitmap.width;
  const height = Math.min(bitmap.height * scale, width * 1.4);
  const canvas = createCanvas(width, height);
  const ctx = context2d(canvas);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap.source, 0, 0, bitmap.width, height / scale, 0, 0, width, height);
  bitmap.close();
  return jpegOf(canvas, 0.75);
}

/** Library artwork: the image cropped to a 3:4 card, centred, from the top. */
export async function makeCover(blob: Blob, width = 300): Promise<string> {
  const bitmap = await decodeImage(blob);
  const height = Math.round(width * (4 / 3));
  const scale = Math.max(width / bitmap.width, height / bitmap.height);
  const sw = width / scale;
  const sh = height / scale;
  const canvas = createCanvas(width, height);
  const ctx = context2d(canvas);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap.source, (bitmap.width - sw) / 2, 0, sw, sh, 0, 0, width, height);
  bitmap.close();
  return jpegOf(canvas, 0.82);
}

export async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await decodeImage(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}
