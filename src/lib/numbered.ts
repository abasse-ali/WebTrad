/**
 * A strip of the pages as the AI is shown it to say who speaks: each text
 * numbered in red beside its bubble, the tails of the bubbles prolonged by an
 * arrow towards the one who speaks.
 */
import { context2d, createCanvas, drawPart, jpegOf, type DecodedImage } from './image';
import { tailsOf, type Tail } from './tails';
import type { Box } from './text';

/** Longest side of a strip sent to the AI. */
const MAX_SIDE = 1536;

/** The strip with the texts at `places` numbered from 1; `arrows`: how many tails were found. */
export async function numberedStrip(image: DecodedImage, places: Box[]): Promise<{ image: string; arrows: number }> {
  const k = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = createCanvas(image.width * k, image.height * k);
  const c = context2d(canvas);
  drawPart(c, image, { x: 0, y: 0, w: image.width, h: image.height }, { x: 0, y: 0, w: canvas.width, h: canvas.height });
  // The tails of the bubbles, found on the image as it is (before anything is drawn on it).
  const tails = new Map<Box, Tail[]>();
  try {
    const px = { data: c.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
    for (const b of places) {
      const found = tailsOf(px, { x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k });
      if (found.length > 0) tails.set(b, found);
    }
  } catch {
    /* no arrows: the AI follows the tails by itself */
  }
  // A red number beside each text (left of it, or right when there is no room).
  const r = Math.max(10, Math.round(canvas.width * 0.025));
  // Each tail found is prolonged by a red arrow carrying the number of its
  // bubble, towards the one who says it: the AI follows it more surely.
  places.forEach((b, i) => {
    for (const tail of tails.get(b) ?? []) drawArrow(c, tail, String(i + 1), r, canvas.width, canvas.height);
  });
  places.forEach((b, i) => {
    const cy = Math.min(canvas.height - r, (b.y + b.h / 2) * k);
    let cx = b.x * k - r * 1.4;
    if (cx < r) cx = (b.x + b.w) * k + r * 1.4;
    c.fillStyle = '#e11d48';
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#ffffff';
    c.font = `bold ${Math.round(r * 1.3)}px sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(i + 1), cx, cy + 1);
  });
  const out = { image: await jpegOf(canvas, 0.85), arrows: [...tails.values()].reduce((n, list) => n + list.length, 0) };
  canvas.width = canvas.height = 0;
  return out;
}

/** A red arrow from the end of a tail, on in its way, with the number of its bubble at the head. */
function drawArrow(c: CanvasRenderingContext2D, t: Tail, label: string, r: number, W: number, H: number): void {
  const len = Math.max(r * 3, W * 0.09);
  const small = Math.round(r * 0.75);
  const hx = Math.min(W - small, Math.max(small, t.x + t.dx * len));
  const hy = Math.min(H - small, Math.max(small, t.y + t.dy * len));
  c.strokeStyle = '#e11d48';
  c.fillStyle = '#e11d48';
  c.lineWidth = Math.max(3, Math.round(r * 0.3));
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(t.x, t.y);
  c.lineTo(hx, hy);
  c.stroke();
  c.beginPath();
  c.arc(hx, hy, small, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#ffffff';
  c.font = `bold ${Math.round(small * 1.3)}px sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(label, hx, hy + 1);
}
