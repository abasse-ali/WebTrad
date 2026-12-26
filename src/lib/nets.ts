/**
 * Where the letters of a page are, pixel by pixel, as a small network sees
 * them on the device, whatever they are drawn on and whatever their colours;
 * and what was drawn under them, as another one draws it again (smallnets.ts).
 * Both work on a thread of their own.
 */
import type { Pixels } from './imageproc';
import { canRunNets, FillNet, LetterNet, STEP } from './smallnets';
import type { Asked } from './smallnets.worker';
import { logInfo, logWarn } from './log';
import type { Box } from './text';

/** For each pixel of the page, how sure it is of it (0 to 255). */
export interface LetterMap {
  /** A letter. */
  letters: Uint8Array;
  /** Drawn with the letters: themselves, their outline, their shadow, their glow. */
  all: Uint8Array;
}

/** Pixels given at once, and how far around a piece is looked at to judge its sides. */
const PIECE = 640 * 1024;
const MARGIN = 48;
/** Letters are what it knows best from 12 to 100 pixels tall: a very wide page is looked at smaller. */
const WIDEST = 1200;

/** One of the two networks, on its thread or here. */
interface Runner {
  run: (asked: Omit<Asked, 'id' | 'use' | 'file'>) => Promise<(Uint8Array | Uint8ClampedArray)[]>;
}

type Use = Asked['use'];
/** The last page looked at: it is read on the device, then its texts are put in place, a moment later. */
let lastPage: { key: string; map: LetterMap } | undefined;
let thread: Worker | null | undefined;
let runners: Partial<Record<Use, Promise<Runner | null>>> = {};
const waiting = new Map<number, { done: (maps: (Uint8Array | Uint8ClampedArray)[]) => void; failed: (err: Error) => void }>();
let last = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
let busy = 0;

function stop(why: string): void {
  thread?.terminate();
  thread = undefined;
  lastPage = undefined;
  runners = {};
  for (const w of waiting.values()) w.failed(new Error(why));
  waiting.clear();
}

/** Something is asked of the networks: the memory they take is given back once no page has needed them for a while. */
async function using<T>(work: () => Promise<T>): Promise<T | null> {
  busy++;
  clearTimeout(idle);
  try {
    return await work();
  } catch (err) {
    logWarn('ocr', `Repérage fin des lettres impossible : ${(err as Error).message.slice(0, 160)}`);
    // Started again for the next page.
    stop('stopped');
    return null;
  } finally {
    busy--;
    if (busy === 0) idle = setTimeout(() => stop('idle'), 45_000);
  }
}

const numbersOf = async (use: Use): Promise<ArrayBuffer> => {
  const { default: address } = use === 'eye' ? await import('../assets/eye.bin?url&inline') : await import('../assets/hand.bin?url&inline');
  return Uint8Array.from(atob(address.slice(address.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer;
};

async function ask(worker: Worker, asked: Omit<Asked, 'id'>, transfer: Transferable[]): Promise<(Uint8Array | Uint8ClampedArray)[]> {
  return new Promise((done, failed) => {
    const id = ++last;
    waiting.set(id, { done, failed });
    worker.postMessage({ id, ...asked }, transfer);
  });
}

async function start(use: Use): Promise<Runner | null> {
  if (!canRunNets()) {
    if (use === 'eye') logInfo('ocr', 'Repérage fin des lettres indisponible sur cet appareil');
    return null;
  }
  const file = await numbersOf(use);
  if (thread === undefined && typeof Worker === 'function') {
    try {
      const { default: NetsWorker } = await import('./smallnets.worker?worker&inline');
      thread = new NetsWorker();
      thread.onmessage = (e: MessageEvent<{ id: number; maps?: Uint8Array[]; error?: string }>) => {
        const w = waiting.get(e.data.id);
        waiting.delete(e.data.id);
        if (e.data.error) w?.failed(new Error(e.data.error));
        else w?.done(e.data.maps ?? []);
      };
      thread.onerror = (e) => {
        for (const w of waiting.values()) w.failed(new Error(e.message || 'worker'));
        waiting.clear();
      };
    } catch (err) {
      thread = null;
      logWarn('ocr', `Pas de fil à part pour les lettres : ${(err as Error).message.slice(0, 120)}`);
    }
  }
  if (thread) {
    const worker = thread;
    await ask(worker, { use, file }, [file]);
    return { run: (asked) => ask(worker, { use, ...asked }, [asked.rgba!.buffer as ArrayBuffer]) };
  }
  const net = use === 'eye' ? new LetterNet(file) : new FillNet(file);
  return {
    run: async ({ rgba, sure, hole, w, h }) => {
      // (The screen first.)
      await new Promise((done) => setTimeout(done, 0));
      return net instanceof LetterNet ? net.run(rgba!, w!, h!) : [net.run(rgba!, sure!, hole!, w!, h!)];
    },
  };
}

const runnerFor = (use: Use): Promise<Runner | null> => (runners[use] ??= start(use));

/** The pieces a page is cut in: what is looked at, and the part of it that is kept. */
export function piecesOf(W: number, H: number): { x: number; y: number; w: number; h: number; keep: Box }[] {
  const up = (n: number) => Math.ceil(n / STEP) * STEP;
  // One column when the page is not too wide for it.
  const w = up(W) <= WIDEST + STEP ? up(W) : 896;
  const h = Math.max(STEP * 8, Math.floor(PIECE / w / STEP) * STEP);
  const along = (size: number, piece: number) => {
    const out: { at: number; from: number; to: number }[] = [];
    if (up(size) <= piece) return [{ at: 0, from: 0, to: size }];
    for (let from = 0; from < size; ) {
      const at = Math.min(Math.max(0, from - MARGIN), size - piece);
      const to = at + piece >= size ? size : at + piece - MARGIN;
      out.push({ at, from, to });
      from = to;
    }
    return out;
  };
  const tall = Math.min(h, up(H));
  return along(H, tall).flatMap((r) => along(W, w).map((c) => ({ x: c.at, y: r.at, w, h: tall, keep: { x: c.from, y: r.from, w: c.to - c.from, h: r.to - r.from } })));
}

/** The page `k` times its size (k < 1), each pixel the mean of those it stands for. */
function smaller(px: Pixels, k: number): Pixels {
  const width = Math.max(1, Math.round(px.width * k));
  const height = Math.max(1, Math.round(px.height * k));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * px.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * px.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * px.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * px.width) / width));
      let r = 0, g = 0, b = 0;
      for (let v = y0; v < y1; v++)
        for (let u = x0, i = (v * px.width + x0) * 4; u < x1; u++, i += 4) {
          r += px.data[i];
          g += px.data[i + 1];
          b += px.data[i + 2];
        }
      const n = (y1 - y0) * (x1 - x0);
      data.set([r / n, g / n, b / n, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

/** A map brought back to the size of the page. */
function bigger(map: Uint8Array, w: number, h: number, W: number, H: number): Uint8Array {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const v = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / H - 0.5));
    const y0 = Math.floor(v);
    const y1 = Math.min(h - 1, y0 + 1);
    for (let x = 0; x < W; x++) {
      const u = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / W - 0.5));
      const x0 = Math.floor(u);
      const x1 = Math.min(w - 1, x0 + 1);
      const top = map[y0 * w + x0] * (1 - u + x0) + map[y0 * w + x1] * (u - x0);
      const low = map[y1 * w + x0] * (1 - u + x0) + map[y1 * w + x1] * (u - x0);
      out[y * W + x] = top * (1 - v + y0) + low * (v - y0);
    }
  }
  return out;
}

async function look(px: Pixels, r: Runner, areas: Box[] | undefined, signal?: AbortSignal): Promise<LetterMap | null> {
  const { width: W, height: H, data } = px;
  const letters = new Uint8Array(W * H);
  const all = new Uint8Array(W * H);
  const pieces = piecesOf(W, H).filter(({ keep: k }) => !areas || areas.some((a) => a.x < k.x + k.w && a.x + a.w > k.x && a.y < k.y + k.h && a.y + a.h > k.y));
  // Two pieces on their way: one is cut out while the other is looked at.
  let next = 0;
  const lane = async () => {
    while (next < pieces.length) {
      if (signal?.aborted) return;
      const { x, y, w, h, keep } = pieces[next++];
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let v = 0; v < h; v++) {
        const from = (Math.min(H - 1, y + v) * W + x) * 4;
        const own = Math.min(w, W - x);
        rgba.set(data.subarray(from, from + own * 4), v * w * 4);
        // (Past the sides of the page, its last pixels go on.)
        for (let u = own; u < w; u++) rgba.copyWithin((v * w + u) * 4, (v * w + own - 1) * 4, (v * w + own) * 4);
      }
      const [one, two] = await r.run({ rgba, w, h });
      for (let v = keep.y; v < keep.y + keep.h; v++) {
        const from = (v - y) * w + keep.x - x;
        letters.set(one.subarray(from, from + keep.w), v * W + keep.x);
        all.set(two.subarray(from, from + keep.w), v * W + keep.x);
      }
    }
  };
  await Promise.all([lane(), lane()]);
  return signal?.aborted ? null : { letters, all };
}

/**
 * The letters of a page, or only of the pieces of it that hold one of the
 * `areas`. Null when the device cannot run the network, or when it fails:
 * the letters are then looked for by their colour alone (letters.ts).
 */
export async function mapLetters(px: Pixels, areas?: Box[], signal?: AbortSignal): Promise<LetterMap | null> {
  if (areas && areas.length === 0) return null;
  const key = keyOf(px);
  if (lastPage?.key === key) return lastPage.map;
  const map = await using(() => mapOf(px, areas, signal));
  if (map && !areas) lastPage = { key, map };
  return map;
}

/** What tells a page from another: its size, and a pixel here and there. */
function keyOf({ data, width, height }: Pixels): string {
  let sum = 2166136261;
  for (let i = 0; i < data.length; i += 388) sum = Math.imul(sum ^ (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16)), 16777619);
  return `${width}x${height}:${sum >>> 0}`;
}

async function mapOf(px: Pixels, areas?: Box[], signal?: AbortSignal): Promise<LetterMap | null> {
    const r = await runnerFor('eye');
    if (!r) return null;
    const k = Math.min(1, WIDEST / px.width);
    if (k > 0.9) return look(px, r, areas, signal);
    const small = smaller(px, k);
    const map = await look(small, r, areas?.map((a) => ({ x: a.x * k, y: a.y * k, w: a.w * k, h: a.h * k })), signal);
    return map && { letters: bigger(map.letters, small.width, small.height, px.width, px.height), all: bigger(map.all, small.width, small.height, px.width, px.height) };
}

/** How far around the place redrawn the network looks at the drawing. */
const AROUND = 32;

/**
 * The place `box` of a page with its `hole` (1: drawn anew) filled with what
 * may have been under the letters. Null when the letters of the page were not
 * looked for by the network that finds them, or when the device cannot run
 * this one.
 */
export async function redraw(px: Pixels, box: Box, hole: Uint8Array): Promise<Pixels | null> {
  const sureOf = px.marks?.all;
  if (!sureOf) return null;
  const up = (n: number) => Math.ceil(n / STEP) * STEP;
  const w = up(box.w + AROUND * 2);
  const h = up(box.h + AROUND * 2);
  const x0 = Math.max(0, Math.min(px.width - w, box.x - ((w - box.w) >> 1)));
  const y0 = Math.max(0, Math.min(px.height - h, box.y - ((h - box.h) >> 1)));
  const rgba = new Uint8ClampedArray(w * h * 4);
  const sure = new Uint8Array(w * h);
  const open = new Uint8Array(w * h);
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++) {
      // (Past the sides of the page, its last pixels go on.)
      const from = Math.min(px.height - 1, y0 + y) * px.width + Math.min(px.width - 1, x0 + x);
      for (let k = 0; k < 4; k++) rgba[p * 4 + k] = px.data[from * 4 + k];
      sure[p] = sureOf[from];
      const u = x0 + x - box.x;
      const v = y0 + y - box.y;
      if (u >= 0 && v >= 0 && u < box.w && v < box.h) open[p] = hole[v * box.w + u];
    }
  return using(async () => {
    const r = await runnerFor('hand');
    if (!r) return null;
    const [data] = await r.run({ rgba, sure, hole: open, w, h });
    const out = new Uint8ClampedArray(box.w * box.h * 4);
    for (let y = 0; y < box.h; y++) {
      const from = ((box.y - y0 + y) * w + box.x - x0) * 4;
      out.set(data.subarray(from, from + box.w * 4), y * box.w * 4);
    }
    return { data: out, width: box.w, height: box.h };
  });
}
