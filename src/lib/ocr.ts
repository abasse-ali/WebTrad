import { createWorker, type Worker } from 'tesseract.js';
import { bitmapPixels, context2d, createCanvas, pixelsToCanvas, type DecodedImage } from './image';
import {
  cleanBubble,
  detectAllBubbles,
  findBareText,
  findCries,
  findTextBlocks,
  findTiltedText,
  innerBox,
  lettersAlone,
  parseHex,
  regionFill,
  textSkew,
  inpaintText,
  maskedCrop,
  smoothFill,
  fillHole,
  sampleBackground,
  sampleInk,
  toneMask,
  type BubbleRegion,
  type Pixels,
} from './imageproc';
import { sourceLanguage, type SourceLanguage } from './languages';
import { bangsAtEnd, isOnlyOutline, isWorthReading, textsSeen, type Seen, type SeenText } from './lettering';
import { mapLetters, type LetterMap } from './nets';
import { canReadText } from './native';
import { recogniseNatively, type OcrResult } from './nativeocr';
import {
  classifyScript,
  cleanLine,
  dedupeBlocks,
  groupLines,
  guessLatinLanguage,
  isLatin,
  isLikelyLettering,
  isLeftText,
  isMeaningful,
  isNoiseBlock,
  trimStrayTokens,
  joinLines,
  plausibility,
  scriptLetters,
  scriptStats,
  textsApart,
  type Box,
  type LangRules,
  type OcrLine,
  type TextBlock,
} from './text';
import type { TextBlock as Lettering } from './imageproc';

/** A text block found on a page, before translation. */
export interface DetectedText {
  box: Box;
  area?: Box;
  text: string;
  confidence: number;
  vertical: boolean;
  fontSize: number;
  fill: string;
  outline: boolean;
  /** Colour of the original letters. */
  color?: string;
  /** Tilt of the original lines in degrees, clockwise. */
  rotation?: number;
  align?: 'left' | 'right';
  /** Artwork repaired under the lettering, for text that is not in a bubble. */
  patch?: string;
  patchBox?: Box;
  /** Lettering that could not be taken off the drawing: hidden under a plain band. */
  covered?: boolean;
  /** Colour of the outline of outlined letters (white letters in black, black in white…). */
  outlineColor?: string;
}

type StatusFn = (message: string, progress?: number) => void;
let statusListener: StatusFn | null = null;

/** Receives model download / OCR progress messages. */
export function setOcrStatusListener(fn: StatusFn | null): void {
  statusListener = fn;
}

// --- Tesseract workers ------------------------------------------------------

interface ManagedWorker {
  worker: Promise<Worker>;
  queue: Promise<unknown>;
}

const workers = new Map<string, ManagedWorker>();

function managed(lang: string): ManagedWorker {
  let entry = workers.get(lang);
  if (!entry) {
    const worker = createWorker(lang, 1 /* OEM.LSTM_ONLY */, {
      logger: (m) => {
        if (m.status && m.status.startsWith('loading') && statusListener) statusListener(m.status, m.progress);
      },
    });
    entry = { worker, queue: Promise.resolve() };
    workers.set(lang, entry);
    // Drop failed workers so the next call can retry (e.g. offline at first try).
    worker.catch(() => workers.delete(lang));
  }
  return entry;
}

/** Page segmentation of vertical text, which the iPhone's recogniser does not read. */
const VERTICAL = '5';

/** Reads an image: with the iPhone's own recogniser in the app, else with Tesseract. */
async function recognize(lang: string, image: HTMLCanvasElement, psm: string): Promise<OcrResult> {
  return (psm !== VERTICAL && (await recogniseNatively(lang, image))) || recognizeOnWorker(lang, image, psm);
}

/** Runs one recognition on a worker, serialised with other jobs on that worker. */
function recognizeOnWorker(lang: string, image: HTMLCanvasElement, psm: string): Promise<OcrResult> {
  const entry = managed(lang);
  const job = entry.queue.then(async () => {
    const worker = await entry.worker;
    await worker.setParameters({ tessedit_pageseg_mode: psm as never, preserve_interword_spaces: '1' });
    return worker.recognize(image, {}, { blocks: true, text: false });
  });
  entry.queue = job.catch(() => undefined);
  return job;
}

/** Stops a worker that is no longer needed (frees its memory). */
async function releaseWorker(lang: string): Promise<void> {
  const entry = workers.get(lang);
  if (!entry) return;
  workers.delete(lang);
  await entry.queue;
  (await entry.worker.catch(() => null))?.terminate();
}

export async function terminateOcr(): Promise<void> {
  const all = [...workers.values()];
  workers.clear();
  await Promise.all(all.map(async (w) => (await w.worker.catch(() => null))?.terminate()));
}

// --- helpers ------------------------------------------------------------------

type RawLine = OcrLine;

function linesOf(result: OcrResult, scale: number, dx: number, dy: number): RawLine[] {
  const out: RawLine[] = [];
  for (const block of result.data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        out.push({
          x: line.bbox.x0 / scale + dx,
          y: line.bbox.y0 / scale + dy,
          w: (line.bbox.x1 - line.bbox.x0) / scale,
          h: (line.bbox.y1 - line.bbox.y0) / scale,
          text: line.text,
          confidence: line.confidence,
          angle: lineAngle(line),
          ...(line.size ? { size: line.size / scale } : {}),
        });
      }
    }
  }
  return out;
}

/**
 * Slope of a line in degrees. The centres of its first and last words give a
 * steadier answer than Tesseract's baseline, which flattens tilted text.
 */
function lineAngle(line: { words?: { bbox: { x0: number; y0: number; x1: number; y1: number } }[]; baseline?: { x0: number; y0: number; x1: number; y1: number }; bbox: { y0: number; y1: number } }): number {
  const words = line.words ?? [];
  const deg = (dy: number, dx: number) => (Math.atan2(dy, dx) * 180) / Math.PI;
  if (words.length >= 2) {
    const a = words[0].bbox;
    const b = words[words.length - 1].bbox;
    const dx = (b.x0 + b.x1) / 2 - (a.x0 + a.x1) / 2;
    if (dx > (line.bbox.y1 - line.bbox.y0) * 2) return deg((b.y0 + b.y1) / 2 - (a.y0 + a.y1) / 2, dx);
  }
  return line.baseline ? deg(line.baseline.y1 - line.baseline.y0, line.baseline.x1 - line.baseline.x0) : 0;
}

/**
 * `lenient`: the lines come from a speech bubble, where short texts ("I...",
 * "UGH!", "HNGH!") are real lettering, not artwork misread as text.
 */
function keepLines(lines: RawLine[], rules: LangRules, minConfidence: number, lenient = false): RawLine[] {
  return lines
    .map((l) => ({ ...l, text: cleanLine(l.text, rules) }))
    .filter((l) => {
      if (l.confidence < minConfidence) return false;
      if (lenient && isLatin(rules) && l.confidence >= 55 && isLikelyLettering(l.text)) return true;
      return (
        isMeaningful(l.text, rules) &&
        // Lines that look like misread artwork are dropped unless read very confidently.
        (l.confidence >= STRONG_LINE || !isNoiseBlock(l.text, l.confidence, rules))
      );
    });
}

function intersect(a: Box, b: Box): Box | null {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** The part of the room `area` of a text that does not go past half way to another text of the same shape. */
export function awayFrom(area: Box, text: Box, other: Box): Box {
  const beside = Math.max(text.x, other.x) - Math.min(text.x + text.w, other.x + other.w);
  const below = Math.max(text.y, other.y) - Math.min(text.y + text.h, other.y + other.h);
  let { x, y } = area;
  let x1 = area.x + area.w;
  let y1 = area.y + area.h;
  if (beside >= below) {
    if (other.x > text.x) x1 = Math.min(x1, (text.x + text.w + other.x) / 2);
    else x = Math.max(x, (other.x + other.w + text.x) / 2);
  } else if (other.y > text.y) y1 = Math.min(y1, (text.y + text.h + other.y) / 2);
  else y = Math.max(y, (other.y + other.h + text.y) / 2);
  return { x, y, w: Math.max(0, x1 - x), h: Math.max(0, y1 - y) };
}

/**
 * Whether one goes from the foot of a text to the head of the one under it
 * without crossing a line of the drawing, the rim of a bubble first of all
 * (both in the pixels of `px`).
 */
export function openBetween(px: Pixels, above: Box, under: Box): boolean {
  const x0 = Math.max(0, Math.floor(Math.max(above.x, under.x)));
  const x1 = Math.min(px.width, Math.ceil(Math.min(above.x + above.w, under.x + under.w)));
  const y0 = Math.max(0, Math.floor(above.y + above.h));
  const y1 = Math.min(px.height, Math.ceil(under.y));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 4) return false;
  if (h < 2) return true;
  const lum = (x: number, y: number) => {
    const i = ((y0 + y) * px.width + x0 + x) * 4;
    return px.data[i] * 0.299 + px.data[i + 1] * 0.587 + px.data[i + 2] * 0.114;
  };
  // The paper at the top and at the bottom: a shaded bubble gets darker on the
  // way. (On a few rows: one alone may go through the dots of a tone.)
  const rows = Math.min(h, 8);
  const middle = (y: number) => Array.from({ length: w * rows }, (_, k) => lum(k % w, y + Math.floor(k / w))).sort((a, b) => a - b)[(w * rows) >> 1];
  const [from, to] = [middle(0), middle(h - rows)];
  const paper = (x: number, y: number) => Math.abs(lum(x, y) - from - ((to - from) * y) / (h - 1)) < 55;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const see = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x] || !paper(x, y)) return;
    seen[y * w + x] = 1;
    stack.push(y * w + x);
  };
  for (let x = 0; x < w; x++) {
    see(x, 0);
    see(x, 1);
  }
  while (stack.length > 0) {
    const p = stack.pop()!;
    const x = p % w;
    const y = (p - x) / w;
    if (y >= h - 2) return true;
    see(x, y + 1);
    see(x - 1, y);
    see(x + 1, y);
    see(x, y - 1);
  }
  return false;
}

function unionBox(boxes: Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

function rulesFor(lang: SourceLanguage): LangRules {
  return { script: lang.script, noSpaces: lang.noSpaces };
}

interface RecognizedText {
  text: string;
  confidence: number;
  lines: RawLine[];
  vertical: boolean;
}

/** OCRs a small image (one bubble / one box), trying the likely orientation first. */
async function recognizeBlock(
  canvas: HTMLCanvasElement,
  lang: SourceLanguage,
  preferVertical: boolean,
  minConfidence: number,
  scale: number,
  dx: number,
  dy: number,
  lenient = false,
): Promise<RecognizedText | null> {
  const rules = rulesFor(lang);
  const modes: { vertical: boolean }[] = [];
  const canVertical = lang.tesseract.length > 1;
  if (canVertical && preferVertical) modes.push({ vertical: true }, { vertical: false });
  else {
    modes.push({ vertical: false });
    if (canVertical) modes.push({ vertical: true });
  }
  let best: RecognizedText | null = null;
  for (const mode of modes) {
    const tessLang = mode.vertical ? lang.tesseract[1] : lang.tesseract[0];
    const result = await recognize(tessLang, canvas, mode.vertical ? VERTICAL : '6');
    const lines = keepLines(linesOf(result, scale, dx, dy), rules, minConfidence, lenient);
    if (lines.length === 0) continue;
    const text = joinLines(
      lines.map((l) => l.text),
      rules,
    );
    const weight = lines.reduce((s, l) => s + l.text.length, 0) || 1;
    const confidence = lines.reduce((s, l) => s + l.confidence * l.text.length, 0) / weight;
    const text2 = lenient && isLatin(rules) ? trimStrayTokens(text) : text;
    if (!text2) continue;
    const lettering = lenient && isLatin(rules) && confidence >= 55 && isLikelyLettering(text2);
    if (!lettering && isNoiseBlock(text2, confidence, rules)) continue;
    const candidate = { text: text2, confidence, lines, vertical: mode.vertical };
    if (!best || candidate.confidence > best.confidence) best = candidate;
    if (confidence >= 75) break;
  }
  return best;
}

function fontSizeOf(lines: RawLine[], vertical: boolean): number {
  return median(lines.map((l) => (vertical ? l.w : (l.size ?? l.h)))) || 20;
}

/** Copy of a canvas scaled by `k` (smooth), or the canvas itself for k = 1. */
function enlarged(source: HTMLCanvasElement, k: number): HTMLCanvasElement {
  if (k <= 1) return source;
  const out = createCanvas(source.width * k, source.height * k);
  const c = context2d(out);
  c.imageSmoothingQuality = 'high';
  c.drawImage(source, 0, 0, out.width, out.height);
  return out;
}

/** Copy of a crop turned back by `degrees`, on a white ground (or on that of the corners of `like`). */
function straightened(source: HTMLCanvasElement, degrees: number, like?: HTMLCanvasElement): HTMLCanvasElement {
  const out = createCanvas(source.width, source.height);
  const c = context2d(out);
  c.fillStyle = '#ffffff';
  if (like) {
    const corners = [0, like.width - 1].flatMap((x) => [0, like.height - 1].map((y) => context2d(like).getImageData(x, y, 1, 1).data));
    c.fillStyle = `rgb(${[0, 1, 2].map((k) => Math.round(corners.reduce((n, d) => n + d[k], 0) / corners.length)).join(',')})`;
  }
  c.fillRect(0, 0, out.width, out.height);
  c.translate(out.width / 2, out.height / 2);
  c.rotate((-degrees * Math.PI) / 180);
  c.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

/** Tilt of a block: lettering on signs and objects is rarely level. */
function rotationOf(lines: RawLine[], vertical: boolean): number | undefined {
  if (vertical) return undefined;
  const angles = lines.filter((l) => l.text.length >= 3 && l.w > l.h * 1.5).map((l) => l.angle ?? 0);
  if (angles.length === 0) return undefined;
  const angle = median(angles);
  // Small slopes are OCR jitter; steep ones are not something Tesseract reads.
  return Math.abs(angle) >= 2.5 && Math.abs(angle) <= 45 ? Math.round(angle * 10) / 10 : undefined;
}

/** Left- or right-aligned lines (anything else is laid out centred). */
function alignOf(lines: RawLine[], vertical: boolean): 'left' | 'right' | undefined {
  if (vertical || lines.length < 2) return undefined;
  const width = Math.max(...lines.map((l) => l.x + l.w)) - Math.min(...lines.map((l) => l.x));
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  const left = spread(lines.map((l) => l.x));
  const right = spread(lines.map((l) => l.x + l.w));
  if (left < width * 0.06 && right > width * 0.2) return 'left';
  if (right < width * 0.06 && left > width * 0.2) return 'right';
  return undefined;
}

function contrastOf(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = parseHex(hex);
    return (r * 299 + g * 587 + bl * 114) / 1000;
  };
  return Math.abs(lum(a) - lum(b));
}

/**
 * Share of the letter edges of `box` (in `px`) still found in `repaired`
 * (the pixels of `area`, which holds the box), in the worst band of
 * `band` rows: one line left whole is as bad as a whole text left.
 */
export function lettersLeft(px: Pixels, repaired: Pixels, area: Box, box: Box, band = Infinity): number {
  const lum = (d: Uint8ClampedArray, i: number) => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  const x0 = Math.max(area.x, Math.round(box.x));
  const y0 = Math.max(area.y, Math.round(box.y));
  const x1 = Math.min(area.x + repaired.width - 1, Math.round(box.x + box.w));
  const y1 = Math.min(area.y + repaired.height, Math.round(box.y + box.h));
  const step = Math.max(4, Math.min(band, y1 - y0));
  let worst = 0;
  for (let top = y0; top < y1; top += step) {
    let before = 0;
    let after = 0;
    for (let y = top; y < Math.min(y1, top + step); y++)
      for (let x = x0; x < x1 - 1; x++) {
        const i = (y * px.width + x) * 4;
        if (Math.abs(lum(px.data, i) - lum(px.data, i + 4)) > 60) before++;
        const j = ((y - area.y) * repaired.width + (x - area.x)) * 4;
        if (Math.abs(lum(repaired.data, j) - lum(repaired.data, j + 4)) > 60) after++;
      }
    if (before > 20) worst = Math.max(worst, after / before);
  }
  return worst;
}

/** Share of the pixels of two crops of the same size that clearly differ. */
function differs(a: Pixels, b: Pixels): number {
  let n = 0;
  const total = Math.min(a.data.length, b.data.length) / 4;
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (d > 54) n++;
  }
  return n / Math.max(1, total);
}

export interface TextLook {
  fill: string;
  outline: boolean;
  color?: string;
  patch?: string;
  patchBox?: Box;
  /** Lettering that could not be taken off the drawing: hidden under a plain band. */
  covered?: boolean;
  /** Colour of the outline of outlined letters (white letters in black, black in white…). */
  outlineColor?: string;
  /** Its thickness, as a share of the size of the letters. */
  outlineWidth?: number;
  /** It is a glow: how far it fades around the letters, as a share of their size. */
  glow?: number;
}

/**
 * How the original lettering looks, so the translation can look the same:
 * colour behind it, colour of the letters and, for text drawn over artwork
 * (signs, objects, sound effects…), the artwork repaired underneath.
 * `box` is in page pixels, `px` the page scaled by `scale`.
 */
export function lookOfText(px: Pixels, box: Box, scale: number, fontSize: number, flat: boolean, rotation = 0): TextLook {
  const scaled = { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale };
  // Over artwork, look a little further out: right around outlined letters
  // there is only their outline.
  const bg = sampleBackground(px, scaled, flat ? 3 : Math.max(3, Math.round(fontSize * scale * 0.25)));
  const ink = sampleInk(px, scaled, bg.fill);
  const outlined = !flat && (ink?.tones.length ?? 0) > 1;
  const look: TextLook = { fill: bg.fill, outline: !flat && (outlined || bg.uniformity < 0.6), color: ink?.color };
  if (outlined && ink) look.outlineColor = '#' + ink.tones[1].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  if (flat && look.color) {
    // Letters barely different from their background were misjudged: let the
    // renderer pick black or white for the fill instead.
    const lum = (hex: string) => {
      const [r, g, b] = parseHex(hex);
      return (r * 299 + g * 587 + b * 114) / 1000;
    };
    if (Math.abs(lum(look.color) - lum(look.fill)) < 80) look.color = undefined;
  }
  // A level line in a plain bubble is erased perfectly with one colour;
  // anything else gets the artwork under the letters repaired.
  if (flat || !ink) return look;
  const pad = Math.max(4, fontSize * 0.35);
  const x = Math.max(0, Math.floor((box.x - pad) * scale));
  const y = Math.max(0, Math.floor((box.y - pad) * scale));
  const area = {
    x,
    y,
    w: Math.min(px.width, Math.ceil((box.x + box.w + pad) * scale)) - x,
    h: Math.min(px.height, Math.ceil((box.y + box.h + pad) * scale)) - y,
  };
  // The upright box of tilted lines takes in what sits above and below them:
  // only the tilted band the lines really occupy may be erased.
  let within: ((x: number, y: number) => boolean) | undefined;
  const t = (rotation * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.abs(Math.sin(t));
  if (rotation && cos * cos - sin * sin > 0.2) {
    const halfH = ((scaled.h * cos - scaled.w * sin) / (cos * cos - sin * sin) / 2 + fontSize * scale * 0.3);
    const cx = scaled.x + scaled.w / 2;
    const cy = scaled.y + scaled.h / 2;
    const sinT = Math.sin(t);
    within = (px0, py0) => Math.abs(-(px0 - cx) * sinT + (py0 - cy) * cos) <= halfH;
  }
  const margin = Math.max(1.5, fontSize * scale * 0.08);
  /**
   * Only the letters taken off, with their outline and the light halo right
   * around them (too close to the background to be found as a colour of its
   * own: what differs clearly from `ref`, the background as it would be
   * without them), and `extra` pixels more around. They are filled from the
   * drawing right next to them; the rest of the drawing stays as it is
   * (a rebuilt box showed as a blurred patch over a window, a kettle, hair).
   */
  const onLetters = (ref: Pixels, extra = 0): Pixels | null => {
    const mask = toneMask(px, area, ink.tones, Math.max(2, Math.round(fontSize * scale * 0.15)), within);
    if (!mask) return null;
    const reach = Math.max(2, Math.round(fontSize * scale * 0.3));
    const off = (p: number) => {
      const i = ((area.y + Math.floor(p / area.w)) * px.width + area.x + (p % area.w)) * 4;
      return Math.abs(px.data[i] - ref.data[p * 4]) + Math.abs(px.data[i + 1] - ref.data[p * 4 + 1]) + Math.abs(px.data[i + 2] - ref.data[p * 4 + 2]) > 36;
    };
    const ring = (keep: (p: number) => boolean) => {
      const was = mask.slice();
      for (let p = 0; p < mask.length; p++) {
        if (was[p]) continue;
        const x = p % area.w;
        const near = (x > 0 && was[p - 1]) || (x < area.w - 1 && was[p + 1]) || was[p - area.w] || was[p + area.w];
        if (near && keep(p)) mask[p] = 1;
      }
    };
    for (let pass = 0; pass < reach; pass++) ring(off);
    // A pixel more for the soft edge, and the extra rings.
    for (let pass = 0; pass < 1 + extra; pass++) ring(() => true);
    return fillHole(px, area, mask, margin);
  };
  try {
    const line = fontSize * scale * 1.3;
    let repaired = inpaintText(px, area, ink.tones, margin, within, Math.max(12, fontSize * scale * 1.8));
    // Lines still there once repaired: white letters with a black outline
    // on a light, shaded drawing joined the light background, were taken
    // for a long mark of the drawing and kept; the English stayed readable
    // under the translation. Tried again taking off every mark of the
    // letters' colours, then hidden under a plain band of the background.
    if (repaired && lettersLeft(px, repaired, area, scaled, line) > 0.35) {
      repaired = inpaintText(px, area, ink.tones, margin, within) ?? repaired;
    }
    // Tilted, leaning letters stick out of the band of their lines: the
    // whole box then.
    if (repaired && within && lettersLeft(px, repaired, area, scaled, line) > 0.35) {
      repaired = inpaintText(px, area, ink.tones, margin) ?? repaired;
    }
    // Letters still readable (screen tones, grainy shading, white letters
    // on a light drawing): the background rebuilt from around the box, its
    // gradient and its grain, instead of a plain grey card.
    const left = repaired ? lettersLeft(px, repaired, area, scaled, line) : 1;
    // Soft halos left where outlined letters were, on a smooth background
    // (white blotches on skin): no sharp edge, yet readable. The background
    // rebuilt from around is then cleaner.
    if (repaired && left <= 0.2) {
      const smooth = smoothFill(px, area, within);
      if (smooth && smooth.texture < 6 && differs(repaired, smooth) > 0.06) repaired = onLetters(smooth) ?? repaired;
    }
    if (left > 0.2) {
      const lines = scaled.h / Math.max(1, fontSize * scale * 1.2);
      // A box as big as a panel (the model framed the whole drawing): the original stays.
      if (lines > 7 || scaled.w > px.width * 0.85) return look;
      // Letters still readable: their halo taken too, then a little more
      // around them. Never the whole box rebuilt: the real drawing behind
      // the text stays.
      const smooth = smoothFill(px, area, within);
      let best = repaired;
      let bestLeft = left;
      if (smooth) {
        for (const extra of [0, Math.max(2, Math.round(fontSize * scale * 0.2)), Math.max(3, Math.round(fontSize * scale * 0.4))]) {
          const kept = onLetters(smooth, extra);
          const k = kept ? lettersLeft(px, kept, area, scaled, line) : 1;
          if (kept && k < bestLeft) {
            best = kept;
            bestLeft = k;
          }
          if (bestLeft <= 0.2) break;
        }
      }
      if (bestLeft > 0.45) {
        look.outline = true;
        look.covered = true;
        return look;
      }
      repaired = best;
    }
    if (repaired) {
      look.patch = pixelsToCanvas(repaired).toDataURL('image/jpeg', 0.92);
      look.patchBox = { x: area.x / scale, y: area.y / scale, w: area.w / scale, h: area.h / scale };
    }
  } catch {
    /* the flat fill is used instead */
  }
  return look;
}

// --- page OCR -----------------------------------------------------------------

export interface PageOcrOptions {
  minConfidence: number;
  signal?: AbortSignal;
}

const MAX_PIXELS = 12_000_000;
/** Confidence of a line that can be trusted on its own (outside bubbles). */
const STRONG_LINE = 80;
const TILE = 2400;
const OVERLAP = 200;

/**
 * Finds and reads every piece of text on a page.
 * 1. speech bubbles are detected and read one by one (most reliable);
 * 2. a sparse-text pass over the page catches captions, narration boxes and
 *    text that is not inside a white bubble.
 */
export async function ocrPage(bitmap: DecodedImage, sourceCode: string, opts: PageOcrOptions): Promise<DetectedText[]> {
  const lang = sourceLanguage(sourceCode);
  const rules = rulesFor(lang);
  const W = bitmap.width;
  const H = bitmap.height;
  // Work on a downscaled copy for huge pages to keep memory reasonable.
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (W * H)));
  const px = bitmapPixels(bitmap, scale);
  const found: DetectedText[] = [];
  const claimed: Box[] = [];
  // Where its letters are, for the reader of the iPhone: shown each text on its
  // own it reads it right, when the one of the browser does better as before.
  const letters = lang.vertical || !canReadText() ? null : mapLetters(px, undefined, opts.signal);

  // 1. Speech bubbles.
  const shapes = detectAllBubbles(px);
  const map = await letters;
  if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const regions = shapes
    .filter((r) => !map || !isOnlyOutline(r, map, px.width))
    .sort((a, b) => b.ink - a.ink)
    .slice(0, 60);
  // Narrow pages (720 px webtoons) have lettering only ~9 px tall, below what
  // the OCR reads reliably: bubbles are read enlarged.
  const up = Math.min(2.5, Math.max(1, 1400 / px.width));
  for (const region of regions) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const crop = maskedCrop(px, region);
    const canvas = enlarged(pixelsToCanvas(crop.pixels), up);
    const preferVertical = Boolean(lang.vertical) && region.inkBox.h > region.inkBox.w * 1.15;
    const res = await recognizeBlock(canvas, lang, preferVertical, opts.minConfidence, scale * up, crop.x / scale, crop.y / scale, true);
    if (!res) continue;
    const readBox = unionBox(res.lines);
    // A bright region much bigger than its text is a white page background
    // holding artwork, not a speech bubble: only the text itself is used then.
    const regionArea = (region.w / scale) * (region.h / scale);
    const readArea = readBox.w * readBox.h;
    // A short line in a big bubble is still a bubble: round or boxy shape,
    // and no ink inside it beyond what was read.
    // The lettering's own ink: the specks of a grainy or spiky rim do not count.
    const letterInk = crop.ink ?? region.inkBox;
    const inkArea = (letterInk.w / scale) * (letterInk.h / scale);
    const roundish = region.area >= region.w * region.h * 0.6;
    const isBubble = regionArea <= readArea * 12 || (roundish && inkArea <= readArea * 4 + (fontSizeOf(res.lines, res.vertical) * 3) ** 2);
    // Measured on the ink itself: OCR boxes of enlarged, tilted text are cut
    // into level pieces and lose the slope.
    const skew = res.vertical ? 0 : textSkew(px, region);
    const rotation = Math.abs(skew) >= 2.5 ? skew : rotationOf(res.lines, res.vertical);
    let text = res.text;
    let confidence = res.confidence;
    let textBox = readBox;
    if (rotation !== undefined) {
      // Tilted lettering is read badly (whole lines go missing): straighten
      // the crop and read it again.
      const level = await recognizeBlock(straightened(canvas, rotation), lang, false, opts.minConfidence, scale * up, 0, 0, true);
      const more = level ? scriptLetters(level.text, rules) - scriptLetters(text, rules) : 0;
      // Straightened text is read better: keep it when it finds more, or as much more surely.
      if (level && (more > 2 || (more >= -1 && level.confidence > confidence))) {
        text = level.text;
        confidence = level.confidence;
        // Its boxes are in the straightened image: fall back on the ink of the region.
        textBox = unionBox([textBox, { x: region.inkBox.x / scale, y: region.inkBox.y / scale, w: region.inkBox.w / scale, h: region.inkBox.h / scale }]);
      }
    }
    // Tilted text (a poster, a sign) or text on a bright piece of artwork:
    // only what was read is replaced, by repairing the artwork under it.
    const flat = isBubble && rotation === undefined;
    // Two bubbles drawn joined: a text in each.
    const apart = flat && !res.vertical ? textsApart(res.lines, rules) : [];
    const texts =
      apart.length > 1
        ? apart.map((b) => ({ text: isLatin(rules) ? trimStrayTokens(b.text) || b.text : b.text, confidence: b.confidence, textBox: unionBox(b.lines), lines: b.lines as RawLine[] }))
        : [{ text, confidence, textBox, lines: res.lines }];
    for (const t of texts) {
      const fontSize = fontSizeOf(t.lines, res.vertical);
      // Erase the dark pixels right around the text too (OCR boxes miss
      // periods, dots, accents…) but never the artwork further away.
      const margin = Math.max(6, fontSize * 0.8);
      const around = texts.length > 1 ? t.textBox : readBox;
      const ink = intersect(
        { x: letterInk.x / scale, y: letterInk.y / scale, w: letterInk.w / scale, h: letterInk.h / scale },
        { x: around.x - margin, y: around.y - margin, w: around.w + margin * 2, h: around.h + margin * 2 },
      );
      const box = ink && flat && texts.length === 1 ? unionBox([t.textBox, ink]) : t.textBox;
      let area: Box | undefined;
      if (flat) {
        const inner = innerBox(region, (box.x + box.w / 2) * scale, (box.y + box.h / 2) * scale, box.h * scale);
        if (inner.w > 0) area = { x: inner.x / scale, y: inner.y / scale, w: inner.w / scale, h: inner.h / scale };
        if (area) for (const o of texts) if (o !== t) area = awayFrom(area, box, o.textBox);
        if (area && area.w * area.h < box.w * box.h * 0.6) area = undefined;
      }
      // A big bright region holding artwork is treated like text over artwork.
      const look = lookOfText(px, box, scale, fontSize, flat, rotation);
      if (flat) {
        look.fill = regionFill(px, region);
        if (look.color && contrastOf(look.color, look.fill) < 80) look.color = undefined;
        // Erase within the bubble's own shape: every stray letter goes, the
        // outline stays, and nothing square sticks out of a round bubble.
        const pad = Math.max(2, fontSize * 0.5) * scale;
        const erase = texts.length > 1 && ink ? unionBox([box, ink]) : box;
        try {
          const cleaned = cleanBubble(
            px,
            region,
            { x: erase.x * scale - pad, y: erase.y * scale - pad, w: erase.w * scale + pad * 2, h: erase.h * scale + pad * 2 },
            look.fill,
          );
          look.patch = pixelsToCanvas(cleaned.pixels).toDataURL('image/jpeg', 0.92);
          look.patchBox = { x: cleaned.x / scale, y: cleaned.y / scale, w: cleaned.pixels.width / scale, h: cleaned.pixels.height / scale };
        } catch {
          /* the flat fill is used instead */
        }
      }
      found.push({
        box,
        area,
        text: t.text,
        confidence: t.confidence,
        vertical: res.vertical,
        fontSize,
        ...look,
        outline: false,
        rotation,
      });
      if (!isBubble) claimed.push(box);
    }
    if (isBubble) claimed.push(regionBox(region, scale));
  }

  const inBubbles = found.length;

  // 2. Sparse text pass, tile by tile.
  const lines: RawLine[] = [];
  const tileH = Math.round(TILE * scale);
  const overlap = Math.round(OVERLAP * scale);
  for (let top = 0; top < px.height; top += tileH - overlap) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const h = Math.min(tileH, px.height - top);
    const tile = pixelsToCanvas(slicePixels(px, top, h));
    const result = await recognize(lang.tesseract[0], tile, '11');
    const isFirst = top === 0;
    const isLast = top + h >= px.height;
    const ownTop = isFirst ? 0 : top + overlap / 2;
    const ownBottom = isLast ? px.height : top + h - overlap / 2;
    for (const line of linesOf(result, 1, 0, top)) {
      const cy = line.y + line.h / 2;
      if (cy < ownTop || cy >= ownBottom) continue;
      lines.push({ ...line, x: line.x / scale, y: line.y / scale, w: line.w / scale, h: line.h / scale, ...(line.size ? { size: line.size / scale } : {}) });
    }
    if (isLast) break;
  }
  // Outside bubbles the OCR reads a lot of artwork as text. A block is kept
  // only if one of its lines was read with high confidence; weaker lines
  // may join such a block (e.g. the last line of a caption) but never stand alone.
  const minLetters = isLatin(rules) ? 3 : 2;
  const free = keepLines(lines, rules, opts.minConfidence)
    .filter((l) => !claimed.some((c) => contains(c, l.x + l.w / 2, l.y + l.h / 2)))
    .map((l) => ({ ...l, strong: l.confidence >= STRONG_LINE && scriptLetters(l.text, rules) >= minLetters }))
    .filter((l) => l.strong || plausibility(l.text, rules) >= 0.6);
  let rereads = 0;
  for (const block of groupLines(free, rules)) {
    let text = block.text;
    let confidence = block.confidence;
    let vertical = block.vertical;
    let lineBoxes: RawLine[] = block.lines;
    if (!block.lines.some((l) => l.strong)) {
      // Thin or coloured lettering is often read at 60-79 %: give lines that
      // look like real words a second, enlarged reading instead of dropping them.
      if (rereads >= MAX_REREADS || !worthRereading(block, rules)) continue;
      rereads++;
      const res = await rereadEnlarged(bitmap, block, lang);
      if (!res) continue;
      ({ text, confidence } = res);
      lineBoxes = res.lines;
    }
    // Vertical manga text is misread by horizontal models: read the box again.
    if (lang.vertical && block.h > block.w * 1.3) {
      const pad = Math.round(Math.max(block.w, 12) * 0.25);
      const crop = clampBox({ x: block.x - pad, y: block.y - pad, w: block.w + pad * 2, h: block.h + pad * 2 }, W, H);
      const canvas = pixelsToCanvas(bitmapPixels(bitmap, 1, crop));
      const res = await recognizeBlock(canvas, lang, true, opts.minConfidence, 1, crop.x, crop.y);
      if (res) {
        text = res.text;
        confidence = res.confidence;
        vertical = res.vertical;
        lineBoxes = res.lines;
      }
    }
    if (!isMeaningful(text, rules) || isNoiseBlock(text, confidence, rules)) continue;
    const box = { x: block.x, y: block.y, w: block.w, h: block.h };
    const fontSize = fontSizeOf(lineBoxes, vertical);
    found.push({
      box,
      text,
      confidence,
      vertical,
      fontSize,
      ...lookOfText(px, box, scale, fontSize, false, rotationOf(lineBoxes, vertical)),
      rotation: rotationOf(lineBoxes, vertical),
      align: alignOf(lineBoxes, vertical),
    });
  }

  // The light part of a shaded bubble was read alone, and its other lines as a
  // text of their own: one text again.
  for (let i = 0; i < inBubbles; i++) {
    for (let j = inBubbles; j < found.length; j++) {
      const [a, b] = [found[i], found[j]];
      const [above, under] = a.box.y <= b.box.y ? [a, b] : [b, a];
      const size = Math.max(a.fontSize, b.fontSize);
      const gap = under.box.y - above.box.y - above.box.h;
      const across = Math.min(a.box.x + a.box.w, b.box.x + b.box.w) - Math.max(a.box.x, b.box.x);
      if (a.vertical || b.vertical || Math.min(a.fontSize, b.fontSize) < size * 0.72 || gap < -size * 0.4 || gap > size * 0.95) continue;
      if (across < Math.min(a.box.w, b.box.w) * 0.5) continue;
      const toPixels = (r: Box) => ({ x: r.x * scale, y: r.y * scale, w: r.w * scale, h: r.h * scale });
      if (!openBetween(px, toPixels(above.box), toPixels(under.box))) continue;
      const box = unionBox([a.box, b.box]);
      const rotation = a.rotation ?? b.rotation;
      found[i] = {
        box,
        text: joinLines([above.text, under.text], rules),
        confidence: Math.min(a.confidence, b.confidence),
        vertical: false,
        fontSize: size,
        ...lookOfText(px, box, scale, size, false, rotation),
        rotation,
      };
      claimed.push(box);
      found.splice(j, 1);
      j = inBubbles - 1;
    }
  }

  // 3. Each text the network that finds letters sees outside the bubbles, read
  // on its own. (A whole page read at once: small letters, tilted ones, those
  // of a colour close to the drawing were read wrong, or in pieces.)
  if (map) {
    const seen = textsSeen(map, px.width, px.height);
    const outside = seen.texts.filter((t) => isWorthReading(t) && !claimed.some((c) => contains(c, (t.x + t.w / 2) / scale, (t.y + t.h / 2) / scale)));
    let nothing = 0;
    for (const t of outside.sort((a, b) => b.ink - a.ink).slice(0, MAX_REREADS)) {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const box = { x: t.x / scale, y: t.y / scale, w: t.w / scale, h: t.h / scale };
      const was = found.filter((f, i) => i >= inBubbles && Math.max(shared(f.box, box), shared(box, f.box)) > 0.35);
      // (A word or two of a longer text, set apart: that one is right.)
      if (was.some((f) => shared(box, f.box) > 0.7 && shared(f.box, box) < 0.4)) continue;
      const res = await readSeen(px, map, seen, t, was, lang, opts.minConfidence);
      // (Leaves, stones: nothing to read among the largest of what looked like
      // letters, and none anywhere on the page.)
      if (!res && ++nothing >= 8 && found.length === 0) break;
      if (!res || (was.length === 0 && lang.code === 'en' && !isLeftText(res.text, false))) continue;
      for (const f of was) found.splice(found.indexOf(f), 1);
      const fontSize = t.letter / 0.72 / scale;
      const rotation = Math.abs(t.angle) >= 2.5 ? t.angle : undefined;
      found.push({ box, text: res.text, confidence: res.confidence, vertical: false, fontSize, rotation, ...lookOfText(px, box, scale, fontSize, false, rotation), align: rotation ? undefined : alignOf(res.lines, false) });
    }
    return withoutTwins(found);
  }

  // Without it: lettering the page shows and the recogniser skipped, or read in pieces.
  let looks = 0;
  const looked: Box[] = [];
  for (const block of letteringSeen(px)) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const toPage = (b: Box) => ({ x: b.x / scale, y: b.y / scale, w: b.w / scale, h: b.h / scale });
    const seen = toPage(block);
    if ([...claimed, ...looked].some((c) => contains(c, seen.x + seen.w / 2, seen.y + seen.h / 2))) continue;
    if (lang.vertical && seen.h > seen.w) continue;
    const at = (box: Box) => found.filter((f) => Math.max(shared(f.box, box), shared(box, f.box)) > 0.5);
    const was = at(seen);
    if (was.length === 1 && was[0].confidence >= 88 && shared(seen, was[0].box) > 0.7 && scriptLetters(was[0].text, rules) <= block.marks * 1.25) continue;
    if (looks >= MAX_REREADS) break;
    looks++;
    const res = await readAlone(px, block, lang, opts.minConfidence, scale);
    if (!res) continue;
    const box = toPage(res.box);
    looked.push(box);
    const here = at(box);
    if (here.length > 0 && !readsBetter(res, box, here, rules)) continue;
    for (const f of here) found.splice(found.indexOf(f), 1);
    const fontSize = fontSizeOf(res.lines, false);
    found.push({ box, text: res.text, confidence: res.confidence, vertical: false, fontSize, rotation: res.rotation, ...lookOfText(px, box, scale, fontSize, false, res.rotation), align: alignOf(res.lines, false) });
  }

  return withoutTwins(found);
}

const withoutTwins = (found: DetectedText[]): DetectedText[] => dedupeBlocks(found.map((f) => ({ ...f, ...f.box }))).map(({ x: _x, y: _y, w: _w, h: _h, ...rest }) => rest);

/** How a text is shown to the reader: as it is on the page, on a plain ground, or its letters alone, black on white. */
type Shown = 'page' | 'plain' | 'letters';

/**
 * Where a text is cut out of the page: a little around it, and no further than
 * the letters of another one ("FIRE!!!" was read as part of the "CATAPULTS!"
 * in the bubble beside it).
 */
export function roomOf(t: SeenText, seen: Seen): Box {
  const pad = Math.max(10, Math.round(t.letter * 0.8));
  let x0 = Math.max(0, t.x - pad);
  let y0 = Math.max(0, t.y - pad);
  let x1 = Math.min(seen.width, t.x + t.w + pad);
  let y1 = Math.min(seen.height, t.y + t.h + pad);
  const own = new Set(t.which);
  const others = new Map<number, { x0: number; y0: number; x1: number; y1: number }>();
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const id = seen.ids[y * seen.width + x];
      if (!id || own.has(id)) continue;
      const o = others.get(id);
      if (!o) others.set(id, { x0: x, y0: y, x1: x + 1, y1: y + 1 });
      else {
        o.x0 = Math.min(o.x0, x);
        o.x1 = Math.max(o.x1, x + 1);
        o.y1 = y + 1;
      }
    }
  for (const o of others.values()) {
    // (A comma, a speck: no matter.)
    if (o.x1 - o.x0 < t.letter * 0.3 && o.y1 - o.y0 < t.letter * 0.3) continue;
    if (o.x1 <= x0 || o.x0 >= x1 || o.y1 <= y0 || o.y0 >= y1) continue;
    const cuts = [
      { lost: x1 - o.x0, ok: o.x0 >= t.x + t.w, cut: () => (x1 = o.x0) },
      { lost: o.x1 - x0, ok: o.x1 <= t.x, cut: () => (x0 = o.x1) },
      { lost: y1 - o.y0, ok: o.y0 >= t.y + t.h, cut: () => (y1 = o.y0) },
      { lost: o.y1 - y0, ok: o.y1 <= t.y, cut: () => (y0 = o.y1) },
    ].filter((c) => c.ok);
    if (cuts.length > 0) cuts.reduce((a, b) => (b.lost < a.lost ? b : a)).cut();
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The pixels of a part of the page that are closer to the letters of `t` than to those of other texts. */
function ownPart(t: SeenText, seen: Seen, { x: x0, y: y0, w, h }: Box): Uint8Array {
  const own = new Set(t.which);
  const whose = new Uint8Array(w * h);
  let edge: number[] = [];
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++) {
      const id = seen.ids[(y0 + y) * seen.width + x0 + x];
      if (!id) continue;
      whose[p] = own.has(id) ? 1 : 2;
      edge.push(p);
    }
  for (let far = 0; far < t.letter && edge.length > 0; far++) {
    const next: number[] = [];
    for (const p of edge) {
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q < 0 || q >= whose.length || whose[q]) continue;
        whose[q] = whose[p];
        next.push(q);
      }
    }
    edge = next;
  }
  return whose.map((v) => (v === 1 ? 1 : 0));
}

/** A text the network sees, cut out of the page for the reader: large enough, its lines level. */
function cutOut(px: Pixels, map: LetterMap, seen: Seen, t: SeenText, shown: Shown): HTMLCanvasElement {
  const room = roomOf(t, seen);
  const { x: x0, y: y0, w, h } = room;
  const mine = shown === 'page' ? undefined : ownPart(t, seen, room);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) data.set(px.data.subarray(((y0 + y) * px.width + x0) * 4, ((y0 + y) * px.width + x0 + w) * 4), y * w * 4);
  const lum = (p: number) => data[p * 4] * 0.299 + data[p * 4 + 1] * 0.587 + data[p * 4 + 2] * 0.114;
  const paint = (p: number, v: number) => (data[p * 4] = data[p * 4 + 1] = data[p * 4 + 2] = v);
  if (shown === 'letters') for (let p = 0; p < w * h; p++) paint(p, mine![p] ? 255 - map.letters[(y0 + Math.floor(p / w)) * px.width + x0 + (p % w)] : 255);
  if (shown === 'plain') {
    // What is drawn with the letters stays, on a ground far from their colour.
    const on = new Uint8Array(w * h);
    let sum = 0;
    let n = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = (y0 + y) * px.width + x0 + x;
        if (!mine![y * w + x]) continue;
        if (map.letters[p] > 160) {
          sum += lum(y * w + x);
          n++;
        }
        if (map.all[p] <= 90) continue;
        for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) on[v * w + u] = 1;
      }
    const ground = n > 0 && sum / n > 128 ? 40 : 225;
    for (let p = 0; p < on.length; p++) if (!on[p]) paint(p, ground);
  }
  const crop = pixelsToCanvas({ data, width: w, height: h });
  const large = enlarged(crop, Math.min(3, Math.max(1, 34 / t.letter)));
  return Math.abs(t.angle) >= 2.5 ? straightened(large, t.angle, crop) : large;
}

/** The letters of a text, to compare two readings of it. */
const lettersIn = (text: string, rules: LangRules) => [...text.normalize('NFKC')].filter((ch) => rules.script.test(ch) || /\d/.test(ch)).join('').toLowerCase();

/**
 * What a text the network sees says, read on its own; `was`: what was read
 * there with the whole page. Two readings that agree are enough. Else it is
 * shown to the reader another way, up to three times: over a drawing one
 * reading in ten had a letter wrong, and seldom the same one twice. Null when
 * what was read there is to be kept, or when nothing sure is.
 */
export async function readSeen(px: Pixels, map: LetterMap, seen: Seen, t: SeenText, was: { text: string; confidence: number }[], lang: SourceLanguage, minConfidence: number): Promise<RecognizedText | null> {
  const rules = rulesFor(lang);
  const before = was.map((f) => lettersIn(f.text, rules)).join('');
  const readings: { letters: string; res: RecognizedText }[] = [];
  const read = (text: SeenText, shown: Shown) => recognizeBlock(cutOut(px, map, seen, text, shown), lang, false, minConfidence, 1, 0, 0, true);
  // The "!" its marks end with, when the reading ends with no sign at all: it
  // took them for letters, or left them out. The rest is read without them.
  const bangs = isLatin(rules) ? bangsAtEnd(seen, map, t) : { count: 0, marks: [] };
  const closed = (text: string) => bangs.count === 0 || /[!?.…)\]"”»]\s*$/.test(text);
  let bare: Promise<RecognizedText | null> | undefined;
  const mended = async (res: RecognizedText): Promise<RecognizedText> => {
    if (closed(res.text)) return res;
    const rest = await (bare ??= read({ ...t, which: t.which.filter((id) => !bangs.marks.includes(id)) }, 'plain'));
    const [all, some] = [lettersIn(res.text, rules), lettersIn(rest?.text ?? '', rules)];
    return rest && some.length > 0 && all.startsWith(some) && all.length - some.length <= bangs.count * 2 ? { ...rest, text: rest.text.replace(/[^\p{L}\p{N}]+$/u, '') + '!'.repeat(bangs.count) } : res;
  };
  for (const shown of ['page', 'plain', 'letters'] as const) {
    // (Nothing at all twice over: leaves, windows, a far crowd.)
    if (shown === 'letters' && !before && readings.length === 0) return null;
    const raw = await read(t, shown);
    const res = raw && (await mended(raw));
    if (!res || res.vertical || (plausibility(res.text, rules) < 0.75 && !isLikelyLettering(res.text))) continue;
    const letters = lettersIn(res.text, rules);
    if (letters.length < 2) continue;
    if (before && letters === before) return was.length === 1 && closed(was[0].text) ? null : res;
    const same = readings.find((r) => r.letters === letters);
    // (Twice a small part of the text, while the page read whole gave as many
    // signs as there are marks: that one is right.)
    if (same) return before && asMany(was.map((f) => f.text).join(''), t) > 0.7 && asMany(res.text, t) < 0.5 ? null : same.res;
    readings.push({ letters, res });
  }
  if (readings.length === 0) return null;
  // No two the same: the one closest to all the others.
  const all = before ? [before, ...readings.map((r) => r.letters)] : readings.map((r) => r.letters);
  const off = all.map((a) => all.reduce((n, b) => n + lettersApart(a, b), 0));
  const best = off.indexOf(Math.min(...off));
  if (before) return best === 0 ? null : readings[best - 1].res;
  // (Nothing was read there with the whole page: rows of windows or leaves
  // look like letters too, and are never read twice alike.)
  const { res, letters } = readings[best];
  const sure = readings.length > 1 ? readings.some((r) => r !== readings[best] && lettersApart(r.letters, letters) <= letters.length * 0.35) : res.confidence >= 88 && letters.length >= 6;
  return sure && res.confidence >= SURE_ALONE ? res : null;
}

/** How close the number of signs of a reading is to the number of marks the text is made of (1: the same). */
function asMany(text: string, t: SeenText): number {
  const signs = [...text.replace(/\s/g, '')].length;
  return Math.min(signs, t.marks) / Math.max(signs, t.marks, 1);
}

/** How many letters to change, add or take off to go from one word to another. */
function lettersApart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Share of `a` that lies in `b`. */
function shared(a: Box, b: Box): number {
  const both = intersect(a, b);
  return both ? (both.w * both.h) / Math.max(1, a.w * a.h) : 0;
}

/** The blocks of lettering seen on a page without reading it, each once, the pieces of a line put together. */
export function letteringSeen(px: Pixels): Lettering[] {
  const bare = findBareText(px);
  const out: Lettering[] = [];
  for (const b of [...bare.light, ...bare.big, ...(findTextBlocks(px) as Lettering[])]) {
    let block = b;
    for (let k = 0; k < out.length; k++) {
      const o = out[k];
      const line = Math.min(o.h / o.lines, block.h / block.lines);
      const rows = Math.min(o.y + o.h, block.y + block.h) - Math.max(o.y, block.y);
      const gap = Math.max(o.x, block.x) - Math.min(o.x + o.w, block.x + block.w);
      const same = Math.max(shared(o, block), shared(block, o)) > 0.5;
      if (!same && !(rows >= Math.min(o.h, block.h) * 0.6 && gap <= line * 1.5)) continue;
      // (Joined to the blocks before it too: the third piece of a line.)
      block = { ...unionBox([o, block]), marks: same ? Math.max(o.marks, block.marks) : o.marks + block.marks, lines: Math.max(o.lines, block.lines) };
      out.splice(k, 1);
      k = -1;
    }
    out.push(block);
  }
  for (const b of [...findTiltedText(px), ...findCries(px)]) if (!out.some((o) => shared(b, o) > 0.5)) out.push(b);
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

interface ReadAlone extends RecognizedText {
  box: Box;
  rotation?: number;
}

/** A block of lettering read from its letters alone; null when they say nothing sure. */
async function readAlone(px: Pixels, block: Lettering, lang: SourceLanguage, minConfidence: number, scale: number): Promise<ReadAlone | null> {
  const rules = rulesFor(lang);
  // Dark letters or light ones: those that make the more of a text first. (The
  // black outline of white letters makes as many marks as the letters.)
  const ways = [lettersAlone(px, block, false), lettersAlone(px, block, true)].filter((w) => w !== null).sort((a, b) => b.letters - a.letters);
  for (const alone of ways) {
    if (alone.letters < ways[0].letters * 0.6) break;
    const k = Math.min(3, Math.max(1, 32 / alone.letter));
    const letters = enlarged(pixelsToCanvas(alone.pixels), k);
    const res = await recognizeBlock(alone.angle ? straightened(letters, alone.angle) : letters, lang, false, minConfidence, scale * k, alone.x / scale, alone.y / scale, true);
    if (!res || res.vertical || res.confidence < SURE_ALONE) continue;
    if (plausibility(res.text, rules) < 0.75 && !isLikelyLettering(res.text)) continue;
    return { ...res, box: alone.box, rotation: alone.angle || undefined };
  }
  return null;
}

/** Whether letters read alone (`box`) say more than what was read there with the page around them. */
function readsBetter(res: ReadAlone, box: Box, was: { box: Box; text: string; confidence: number }[], rules: LangRules): boolean {
  const lettersOf = (text: string) => [...text].filter((ch) => rules.script.test(ch)).join('').toLowerCase();
  const now = lettersOf(res.text);
  const before = was.map((f) => lettersOf(f.text));
  const total = before.reduce((n, t) => n + t.length, 0);
  // Nothing more than what was read: that kept its dots, and the letters that touch the drawing.
  if (was.length === 1 && before[0].includes(now)) return false;
  const sure = was.reduce((n, f, i) => n + f.confidence * before[i].length, 0) / Math.max(1, total);
  // Read whole already: only when clearly surer.
  const whole = was.length === 1 && shared(box, was[0].box) >= 0.7;
  return now.length >= total * 0.75 && res.confidence >= sure + (whole ? 6 : 0);
}

/** Least confidence in letters read alone: rows of windows or leaves look like letters too. */
const SURE_ALONE = 70;

const MAX_REREADS = 24;

function worthRereading(block: TextBlock, rules: LangRules): boolean {
  if (block.vertical || block.lines.length > 3 || block.confidence < 45) return false;
  return scriptLetters(block.text, rules) >= (isLatin(rules) ? 4 : 2) && plausibility(block.text, rules) >= 0.75;
}

/** Reads a small block again at a larger scale; keeps it only if now read confidently. */
async function rereadEnlarged(bitmap: DecodedImage, block: TextBlock, lang: SourceLanguage): Promise<RecognizedText | null> {
  const rules = rulesFor(lang);
  const lineH = median(block.lines.map((l) => l.size ?? l.h)) || block.h;
  const pad = Math.round(lineH * 0.5);
  const crop = clampBox({ x: block.x - pad, y: block.y - pad, w: block.w + pad * 2, h: block.h + pad * 2 }, bitmap.width, bitmap.height);
  const scale = Math.min(3, Math.max(1.5, 64 / lineH));
  const canvas = pixelsToCanvas(bitmapPixels(bitmap, scale, crop));
  const result = await recognize(lang.tesseract[0], canvas, block.lines.length === 1 ? '7' : '6');
  const lines = keepLines(linesOf(result, scale, crop.x, crop.y), rules, 0);
  if (lines.length === 0) return null;
  const text = joinLines(
    lines.map((l) => l.text),
    rules,
  );
  // Judge on the letters: Tesseract scores a whole word low for a doubtful
  // quote or dot ("THAT...”" = 20 % while each letter is 99 %).
  const confidence = letterConfidence(result, rules);
  if (confidence < REREAD_LETTERS || plausibility(text, rules) < 0.75 || isNoiseBlock(text, confidence, rules)) return null;
  return { text, confidence, lines, vertical: false };
}

const REREAD_LETTERS = 85;

function letterConfidence(result: OcrResult, rules: LangRules): number {
  let sum = 0;
  let n = 0;
  for (const b of result.data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines)
        for (const w of l.words)
          for (const sym of w.symbols) {
            if (!rules.script.test(sym.text)) continue;
            sum += sym.confidence;
            n++;
          }
  return n ? sum / n : 0;
}

/** Reads the text inside a box drawn by the user. */
export async function ocrRegion(
  bitmap: DecodedImage,
  box: Box,
  sourceCode: string,
  minConfidence: number,
): Promise<{ text: string; confidence: number; vertical: boolean; fill: string; fontSize: number; color?: string; rotation?: number } | null> {
  const lang = sourceLanguage(sourceCode);
  const crop = clampBox(box, bitmap.width, bitmap.height);
  // Small lettering is read better when enlarged.
  const scale = Math.min(3, Math.max(1, 900 / Math.max(crop.w, crop.h)));
  const px = bitmapPixels(bitmap, scale, crop);
  const canvas = pixelsToCanvas(px);
  const preferVertical = Boolean(lang.vertical) && crop.h > crop.w * 1.2;
  const res = await recognizeBlock(canvas, lang, preferVertical, Math.min(minConfidence, 30), scale, crop.x, crop.y);
  if (!res) return null;
  const bg = sampleBackground(px, { x: 2, y: 2, w: px.width - 4, h: px.height - 4 }, 1);
  return {
    text: res.text,
    confidence: res.confidence,
    vertical: res.vertical,
    fill: bg.fill,
    fontSize: fontSizeOf(res.lines, res.vertical),
    color: sampleInk(px, { x: 0, y: 0, w: px.width, h: px.height }, bg.fill)?.color,
    rotation: rotationOf(res.lines, res.vertical),
  };
}

function regionBox(region: BubbleRegion, scale: number): Box {
  return { x: region.x / scale, y: region.y / scale, w: region.w / scale, h: region.h / scale };
}

function contains(b: Box, x: number, y: number): boolean {
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

function clampBox(b: Box, W: number, H: number): Box {
  const x = Math.max(0, Math.round(b.x));
  const y = Math.max(0, Math.round(b.y));
  return { x, y, w: Math.max(1, Math.min(W - x, Math.round(b.w))), h: Math.max(1, Math.min(H - y, Math.round(b.h))) };
}

function slicePixels(px: Pixels, top: number, height: number): Pixels {
  const start = top * px.width * 4;
  return { data: px.data.slice(start, start + height * px.width * 4), width: px.width, height };
}

// --- source language detection ---------------------------------------------------

/**
 * Models loaded together only to identify the script. They also read Latin
 * letters well enough; adding `eng` makes Tesseract fail to load a bogus
 * sub-language when combined with jpn / chi_sim.
 */
const DETECT_LANGS = 'kor+jpn+chi_sim';

function letterCount(text: string): number {
  return Object.values(scriptStats(text)).reduce((a, b) => a + b, 0);
}

function sampleText(result: OcrResult): string {
  return linesOf(result, 1, 0, 0)
    .filter((l) => l.confidence >= 50)
    .map((l) => l.text.trim())
    .join(' ');
}

/** Simplified or traditional: whichever model reads the samples with more confidence. */
async function chooseChinese(samples: HTMLCanvasElement[]): Promise<string> {
  let simplified = 0;
  let traditional = 0;
  for (const canvas of samples.slice(0, 3)) {
    const vertical = canvas.height > canvas.width * 1.15;
    const s = await recognizeBlock(canvas, sourceLanguage('zh-Hans'), vertical, 30, 1, 0, 0);
    const t = await recognizeBlock(canvas, sourceLanguage('zh-Hant'), vertical, 30, 1, 0, 0);
    simplified += s ? s.confidence * s.text.length : 0;
    traditional += t ? t.confidence * t.text.length : 0;
  }
  return traditional > simplified ? 'zh-Hant' : 'zh-Hans';
}

/**
 * Guesses the language of a page from its biggest speech bubbles (or from
 * the top of the page when there are none). Returns null if there is too
 * little text to decide.
 */
export async function detectPageLanguage(bitmap: DecodedImage): Promise<string | null> {
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)));
  const px = bitmapPixels(bitmap, scale);
  const samples = detectAllBubbles(px)
    .sort((a, b) => b.ink - a.ink)
    .slice(0, 5)
    .map((r) => pixelsToCanvas(maskedCrop(px, r).pixels));
  let text = '';
  for (const canvas of samples) {
    text += ' ' + sampleText(await recognize(DETECT_LANGS, canvas, '6'));
    if (classifyScript(text) && letterCount(text) >= 20) break;
  }
  if (!classifyScript(text)) {
    // No usable bubble: read the top of the page as sparse text.
    const tile = pixelsToCanvas(slicePixels(px, 0, Math.min(px.height, Math.round(TILE * scale))));
    text += ' ' + sampleText(await recognize(DETECT_LANGS, tile, '11'));
  }
  const script = classifyScript(text);
  if (!script) return null;
  if (script === 'latin') return guessLatinLanguage(text);
  if (script === 'zh') return chooseChinese(samples);
  return script;
}

/** Frees the multi-language model once the language of a chapter is known. */
export function finishLanguageDetection(): Promise<void> {
  return releaseWorker(DETECT_LANGS);
}
