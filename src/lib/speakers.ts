/**
 * Speakers of pages translated before the AI said who speaks: the page is
 * sent again in strips, each text numbered in red next to its bubble, and
 * the AI only says who speaks which number. Done once per page, kept with
 * the page.
 */
import { charactersFor, isNarrator, rememberSpeakers, sameCharacter } from './cast';
import { getPage, patchPage } from './db';
import { context2d, createCanvas, decodeImage, type DecodedImage } from './image';
import { logInfo, logWarn } from './log';
import { visionEnabled } from './pipeline';
import { tailsOf, type Tail } from './tails';
import { imageReader, imagesReadable } from './translate/imagereader';
import { identifySpeakers } from './translate/llm';
import type { Around, Bubble, Chapter, Page } from './types';
import { aborted, share, type Shared } from './wait';

/** Longest side of a strip sent to the AI. */
const MAX_SIDE = 1536;
/** Rows of the images before and after a page shown with it to the AI, in widths. */
const CONTEXT = 0.6;

/**
 * Bubbles read aloud, in reading order: translated, shown, the end of a cut
 * bubble left out (read with its start).
 *
 * The next one is the highest left, or one beside it that hardly starts
 * lower and comes first across (from the left; from the right in a manga).
 * A bubble beginning well above another is read before it, even when they
 * are side by side for a part of their height: a tall bubble on the right
 * was said after the small one to its lower left that answers it.
 */
export function readable(bubbles: Bubble[], layout?: Chapter['layout']): Bubble[] {
  const left = bubbles.filter((b) => !b.hidden && b.seam !== 'prev' && /[\p{L}\p{N}]/u.test(b.translation));
  // Read by rows of panels: a larger step down is still the same row.
  const near = layout === 'manga' || layout === 'comic' ? 0.6 : 0.35;
  const out: Bubble[] = [];
  while (left.length > 0) {
    const top = left.reduce((a, b) => (b.y < a.y ? b : a));
    let first = top;
    for (const b of left) {
      if (b === top || b.y - top.y > near * Math.min(b.h, top.h)) continue;
      const across = Math.min(b.x + b.w, top.x + top.w) - Math.max(b.x, top.x);
      if (across > 0.3 * Math.min(b.w, top.w)) continue;
      if (layout === 'manga' ? b.x > first.x : b.x < first.x) first = b;
    }
    left.splice(left.indexOf(first), 1);
    out.push(first);
  }
  return out;
}

/** The bubble at a point of the page (its own pixels), `slack` around it included: the smallest one there, -1 when none. */
export function bubbleAt(items: Bubble[], x: number, y: number, slack = 0): number {
  let best = -1;
  let size = Infinity;
  for (const [i, b] of items.entries()) {
    const box = b.area ?? b;
    if (x < box.x - slack || x > box.x + box.w + slack || y < box.y - slack || y > box.y + box.h + slack) continue;
    if (box.w * box.h < size) {
      best = i;
      size = box.w * box.h;
    }
  }
  return best;
}

/** Bubbles of the page whose speaker was never asked. */
function unknown(page: Page): Bubble[] {
  return readable(page.bubbles).filter((b) => !b.speaker && !b.kind);
}

export function needsSpeakers(page: Page): boolean {
  return visionEnabled() && unknown(page).length > 0 && imagesReadable();
}

const pending = new Map<string, Shared<Page>>();

/** The page with the speaker of each text, asked to the AI when missing (once at a time per page, for all those waiting for it). */
export function ensureSpeakers(page: Page, chapter: Chapter, signal?: AbortSignal, around: Around = {}): Promise<Page> {
  if (!needsSpeakers(page)) return Promise.resolve(page);
  return share(pending, page.id, async (stop) => {
    // Asked ahead, while the page before was said: the copy in hand may not show it yet.
    const fresh = await getPage(page.id);
    if (fresh?.status === 'done' && !needsSpeakers(fresh)) return fresh;
    return identifyPage(page, chapter, stop, around);
  }).wait(signal);
}

/**
 * Strips of the page holding `items`, each text numbered in red beside its
 * bubble. The end of the image before and the start of the one after are
 * drawn above and below it, unnumbered: sites cut a webtoon anywhere, and
 * the one who speaks is often drawn past the cut.
 */
export async function numberedStrips(page: Page, items: Bubble[], around: Around = {}): Promise<{ image: string; items: Bubble[] }[]> {
  const open: DecodedImage[] = [];
  try {
    const bitmap = await decodeImage(page.blob);
    open.push(bitmap);
    const W = bitmap.width;
    const H = bitmap.height;
    const neighbour = async (p?: Page): Promise<DecodedImage | undefined> => {
      if (!p || Math.abs(p.width - W) > 2) return undefined;
      try {
        const b = await decodeImage(p.blob);
        open.push(b);
        return b;
      } catch {
        return undefined;
      }
    };
    const prev = await neighbour(around.prev);
    const next = await neighbour(around.next);
    const up = prev ? Math.min(prev.height, Math.round(W * CONTEXT)) : 0;
    const down = next ? Math.min(next.height, Math.round(W * CONTEXT)) : 0;
    // What is drawn, one under the other: from which row of which image, where.
    const parts = [
      ...(prev ? [{ img: prev, from: prev.height - up, at: 0, h: up }] : []),
      { img: bitmap, from: 0, at: up, h: H },
      ...(next ? [{ img: next, from: 0, at: up + H, h: down }] : []),
    ];
    const total = up + H + down;
    const stripH = Math.min(total, Math.round(W * 2.2));
    const middle = (b: Bubble) => up + b.y + b.h / 2;
    const out: { image: string; items: Bubble[] }[] = [];
    let arrows = 0;
    let left = [...items];
    while (left.length > 0) {
      const first = left[0];
      const top = Math.max(0, Math.min(total - stripH, Math.round(middle(first) - stripH * 0.15)));
      // The first one always: a strip without it would be made again and again.
      const inStrip = left.filter((b) => b === first || (middle(b) >= top && middle(b) < top + stripH));
      left = left.filter((b) => !inStrip.includes(b));
      const k = Math.min(1, MAX_SIDE / Math.max(W, stripH));
      const canvas = createCanvas(Math.round(W * k), Math.round(stripH * k));
      const c = context2d(canvas);
      for (const part of parts) {
        const y0 = Math.max(top, part.at);
        const y1 = Math.min(top + stripH, part.at + part.h);
        if (y1 > y0) c.drawImage(part.img.source, 0, part.from + y0 - part.at, part.img.width, y1 - y0, 0, (y0 - top) * k, canvas.width, (y1 - y0) * k);
      }
      // The tails of the bubbles, found on the image as it is (before anything is drawn on it).
      const tails = new Map<Bubble, Tail[]>();
      try {
        const px = { data: c.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
        for (const b of inStrip) {
          const found = tailsOf(px, { x: b.x * k, y: (up + b.y - top) * k, w: b.w * k, h: b.h * k });
          if (found.length > 0) tails.set(b, found);
        }
      } catch {
        /* no arrows: the AI follows the tails by itself */
      }
      // A red number beside each text (left of it, or right when there is no room).
      const r = Math.max(10, Math.round(canvas.width * 0.025));
      // Each tail found is prolonged by a red arrow carrying the number of its
      // bubble, towards the one who says it: the AI follows it more surely.
      inStrip.forEach((b, i) => {
        for (const tail of tails.get(b) ?? []) drawArrow(c, tail, String(i + 1), r, canvas.width, canvas.height);
      });
      inStrip.forEach((b, i) => {
        const cy = Math.min(canvas.height - r, (middle(b) - top) * k);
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
      arrows += [...tails.values()].reduce((n, list) => n + list.length, 0);
      out.push({ image: canvas.toDataURL('image/jpeg', 0.85), items: inStrip });
      canvas.width = canvas.height = 0;
    }
    if (arrows > 0) logInfo('voix', `Page ${page.index + 1} : ${arrows} pointe(s) de bulle repérée(s), fléchée(s) pour l’IA`);
    return out;
  } finally {
    for (const b of open) b.close();
  }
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

/** The last lines of the page before, with who said them: who is talking as the page begins. */
export function linesBefore(prev: Page | undefined, layout?: Chapter['layout']): string | undefined {
  const items = prev ? readable(prev.bubbles, layout).slice(-6) : [];
  if (items.length === 0) return undefined;
  return items
    .map((b) => {
      const one = b.speaker && !isNarrator(b.speaker) ? b.speaker : b.kind === 'narration' ? 'narrator' : '?';
      const who = [one, ...(b.chorus ?? [])].join(' & ');
      return `- ${who}: ${b.translation.replace(/\s+/g, ' ').trim().slice(0, 140)}`;
    })
    .join('\n');
}

async function identifyPage(page: Page, chapter: Chapter, signal: AbortSignal | undefined, around: Around): Promise<Page> {
  const todo = unknown(page);
  const found = new Map<string, Pick<Bubble, 'speaker' | 'gender' | 'kind' | 'chorus'> & { sameAs?: string; sfx?: boolean }>();
  const before = linesBefore(around.prev, chapter.layout);
  for (const strip of await numberedStrips(page, todo, around)) {
    if (signal?.aborted) throw aborted();
    const texts = strip.items.map((b, i) => ({ id: i + 1, text: b.original || b.translation }));
    try {
      const answer = await identifySpeakers(strip.image, texts, { characters: charactersFor(chapter.title), before }, signal, await imageReader(signal));
      strip.items.forEach((b, i) => found.set(b.id, answer.get(i + 1) ?? {}));
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      logWarn('voix', `Personnages de la page ${page.index + 1} non reconnus : ${(err as Error).message.slice(0, 120)}`);
      return page;
    }
  }
  // Saved on the latest copy of the page (the reader may have edited it meanwhile).
  const fresh = (await getPage(page.id)) ?? page;
  const bubbles = fresh.bubbles.map((b) => {
    const f = found.get(b.id);
    if (!f) return b;
    // "dialogue" marks a bubble as asked even when the AI could not tell.
    const out: Bubble = { ...b, speaker: f.speaker ?? b.speaker, gender: f.gender ?? b.gender, kind: f.kind ?? 'dialogue', chorus: f.chorus ?? b.chorus };
    // A sound effect read from the artwork: not read out.
    if (f.sfx && b.asDrawn && !b.edited) out.hidden = true;
    return out;
  });
  await patchPage(page.id, { bubbles });
  rememberSpeakers(chapter.title, bubbles.filter((b) => found.has(b.id)));
  // A character named at last: the description they had before points at the name (one voice).
  for (const f of found.values()) if (f.sameAs && f.speaker) sameCharacter(chapter.title, f.sameAs, f.speaker);
  const names = [...new Set([...found.values()].map((f) => f.speaker).filter(Boolean))];
  logInfo('voix', `Personnages de la page ${page.index + 1} : ${names.join(', ') || 'aucun reconnu'}`);
  return { ...fresh, bubbles };
}
