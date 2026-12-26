/**
 * A page in black and white → the layer that colours it (tint.ts), as a small
 * image to multiply it by. The page itself is never changed.
 */
import { app } from './appside';
import { bytesOf } from './bytes';
import { bitmapPixels, context2d, createCanvas, decodeImage, jpegOf, type DecodedImage } from './image';
import type { Pixels } from './imageproc';
import type { Erased } from './layout';
import { STEP } from './smallnets';

/** How wide the network looks at a page: its faces are then the size of those it learned from. */
const WIDE = 640;
/** Rows given at once, and those two pieces share: one fades into the other. */
const TALL = 1024;
const SHARED = 128;
/** Width a page is looked at to tell whether it has colours. */
const GLANCE = 160;

/**
 * Whether a picture is in black and white. A yellowed paper, a bluish scan are:
 * all their greys lean the same way. So is a page with a small coloured stamp.
 */
export function isGrey({ data, width, height }: Pixels): boolean {
  const n = width * height;
  // How the lightest greys lean: that of the paper.
  let light = 0, lr = 0, lb = 0;
  for (let i = 0; i < data.length; i += 4) {
    const g = data[i + 1];
    if (g < 170) continue;
    light++;
    lr += data[i] - g;
    lb += data[i + 2] - g;
  }
  const own = light > n * 0.05 && Math.abs(lr / light) < 40 && Math.abs(lb / light) < 60;
  const [r, b] = own ? [lr / light, lb / light] : [0, 0];
  let coloured = 0, sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const g = data[i + 1];
    const far = Math.max(Math.abs(data[i] - g - (r * g) / 255), Math.abs(data[i + 2] - g - (b * g) / 255));
    sum += far;
    if (far > 26) coloured++;
  }
  return coloured < n * 0.012 && sum < n * 6;
}

const glance = (image: DecodedImage): Pixels => bitmapPixels(image, Math.min(1, GLANCE / image.width));

/** Whether a page is in black and white. */
export const greyPage = async (image: DecodedImage): Promise<boolean> => isGrey(glance(image));

/** The size a page is coloured at, and the pieces it is cut in (from which row, how many). */
export function plan(width: number, height: number): { w: number; h: number; pieces: { at: number; h: number }[] } {
  // (Two pages side by side are looked at as two pages.)
  const one = width > height ? height / 1.4 : width;
  const w = Math.max(STEP * 4, Math.round((width * Math.min(1, WIDE / one)) / STEP) * STEP);
  const h = Math.max(1, Math.round((height * w) / width));
  const up = (n: number) => Math.ceil(n / STEP) * STEP;
  if (h <= TALL * 1.25) return { w, h, pieces: [{ at: 0, h: up(h) }] };
  const pieces: { at: number; h: number }[] = [];
  for (let at = 0; ; at += TALL - SHARED) {
    const last = at + TALL * 1.25 >= h;
    pieces.push({ at, h: last ? up(h - at) : TALL });
    if (last) return { w, h, pieces };
  }
}

/** Takes the original letters off a drawing, as the reader does. */
function clean(c: CanvasRenderingContext2D, erased: Erased[], patches: (DecodedImage | undefined)[]): void {
  for (const [i, e] of erased.entries()) {
    const patch = patches[i];
    if (patch) {
      c.drawImage(patch.source, e.x, e.y, e.w, e.h);
      continue;
    }
    c.save();
    c.translate(e.x + e.w / 2, e.y + e.h / 2);
    c.rotate(((e.turn ?? 0) * Math.PI) / 180);
    c.fillStyle = e.fill;
    c.fillRect(-e.w / 2, -e.h / 2, e.w, e.h);
    c.restore();
  }
}

/**
 * The layer of colour of a page, a JPEG written as text; null: the page has its own colours; undefined: the device cannot make it.
 * `erased`: what hides its original letters. Coloured with them on it, the
 * drawing repaired under them still showed their shape, in its colours.
 */
export async function tintPage(image: DecodedImage, signal: AbortSignal, erased: Erased[] = []): Promise<string | null | undefined> {
  if (!isGrey(glance(image))) return null;
  const { w, h, pieces } = plan(image.width, image.height);
  const layer = createCanvas(w, h);
  const c = context2d(layer);
  // (One that does not open is hidden by its band.)
  const patches = await Promise.all(
    erased.map(async ({ patch }) => (patch ? decodeImage(new Blob([bytesOf(patch.slice(patch.indexOf(',') + 1))], { type: 'image/jpeg' })).catch(() => undefined) : undefined)),
  );
  try {
    for (const { at, h: tall } of pieces) {
      if (signal.aborted) return undefined;
      const own = Math.min(tall, h - at);
      const k = image.width / w;
      const canvas = createCanvas(w, own);
      const from = context2d(canvas);
      from.imageSmoothingQuality = 'high';
      from.drawImage(image.source, 0, at * k, image.width, own * k, 0, 0, w, own);
      from.setTransform(1 / k, 0, 0, 1 / k, 0, -at);
      clean(from, erased, patches);
      const { data } = from.getImageData(0, 0, w, own);
      canvas.width = canvas.height = 0;
      const grey = new Uint8ClampedArray(w * tall);
      for (let i = 0, p = 0; p < w * own; p++, i += 4) grey[p] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      // (Past its end, its last row goes on.)
      for (let y = own; y < tall; y++) grey.copyWithin(y * w, (own - 1) * w, own * w);
      const colours = await app().seeColours(grey, w, tall);
      if (!colours) return undefined;
      const rgba = new Uint8ClampedArray(colours.buffer as ArrayBuffer, colours.byteOffset, w * own * 4);
      if (at > 0) {
        for (let y = 0; y < Math.min(SHARED, own); y++) for (let x = 0, i = y * w * 4 + 3; x < w; x++, i += 4) rgba[i] = (255 * (y + 0.5)) / SHARED;
        const piece = createCanvas(w, own);
        context2d(piece).putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, own), 0, 0);
        c.drawImage(piece, 0, at);
        piece.width = piece.height = 0;
      } else c.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, own), 0, 0);
    }
    return await jpegOf(layer, 0.86);
  } finally {
    layer.width = layer.height = 0;
    for (const patch of patches) patch?.close();
  }
}
