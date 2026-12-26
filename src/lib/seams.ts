import type { Box } from './text';
import type { Bubble, Page } from './types';

/**
 * Texts cut by a page break. Such a bubble is on both pages, each showing its
 * part ("next": its start, "prev": its end): what the reader changes on one
 * page is changed on the other too. Corrected on one page only, the bubble
 * showed the top half of the new text and the bottom half of the old one.
 */

/** What a text says and how it is written: the same on every page it is on. */
const SHARED = [
  'original',
  'translation',
  'edited',
  'hidden',
  'fontScale',
  'fontSize',
  'rotation',
  'slant',
  'fill',
  'color',
  'outline',
  'outlineColor',
  'outlineWidth',
  'glow',
  'align',
  'caps',
  'lettering',
  'speaker',
  'gender',
  'kind',
  'chorus',
  'offset',
] as const satisfies readonly (keyof Bubble)[];

/** Where the box of a text is shown while editing: moved with its translation. */
export function shownAt(b: Bubble): Box {
  return { x: b.x + (b.offset?.x ?? 0), y: b.y + (b.offset?.y ?? 0), w: b.w, h: b.h };
}

export interface Twin {
  pageId: string;
  bubble: Bubble;
  /** What takes a height of the first page to the same place seen from the twin's page. */
  dy: number;
}

/** The other parts of a text cut by a page break, on the pages around. */
export function twinsOf(pages: readonly Page[], pageId: string, bubble: Bubble): Twin[] {
  if (!bubble.seam) return [];
  const sorted = [...pages].sort((a, b) => a.index - b.index);
  const at = sorted.findIndex((p) => p.id === pageId);
  if (at < 0) return [];
  const middle = (b: Bubble) => b.x + b.w / 2;
  const out: Twin[] = [];
  for (const step of [-1, 1]) {
    let dy = 0;
    let from = bubble;
    for (let i = at + step; sorted[i] && Math.abs(sorted[i].index - sorted[i - step].index) === 1; i += step) {
      // Nothing above its start.
      if (step < 0 && from.seam === 'next') break;
      const page = sorted[i];
      dy += step < 0 ? page.height : -sorted[i - 1].height;
      const twin = page.bubbles
        .filter((b) => b.seam && b.original === bubble.original && (step < 0 || b.seam === 'prev'))
        .sort((a, b) => Math.abs(middle(a) - middle(bubble)) - Math.abs(middle(b) - middle(bubble)))[0];
      if (!twin) break;
      out.push({ pageId: page.id, bubble: twin, dy });
      from = twin;
    }
  }
  return out;
}

/** A twin once the text it is a part of went from `before` to `after`. */
export function likeTwin(twin: Bubble, before: Bubble, after: Bubble, dy: number): Bubble {
  const out: Bubble = { ...twin };
  for (const key of SHARED) Object.assign(out, { [key]: after[key] });
  const a = after.area;
  if (a && JSON.stringify(a) !== JSON.stringify(before.area)) out.area = { ...a, y: a.y + dy };
  if (before.shape && !after.shape) out.shape = undefined;
  return out;
}

/** What changes on the pages around when a text cut by a page break is changed (or deleted: `after` null). */
export function twinChanges(pages: readonly Page[], pageId: string, before: Bubble, after: Bubble | null): { pageId: string; update: (bubbles: Bubble[]) => Bubble[] }[] {
  return twinsOf(pages, pageId, before).map(({ pageId: id, bubble, dy }) => ({
    pageId: id,
    update: (bubbles) => (after ? bubbles.map((b) => (b.id === bubble.id ? likeTwin(b, before, after, dy) : b)) : bubbles.filter((b) => b.id !== bubble.id)),
  }));
}

/** Rows at the end of a page, and at the start of the next one, looked at for a bubble their break cuts (in widths). */
export const BREAK_LOOK = 1.2;

/** Two readings of one text: equal once letters are compared, or one contains the other. */
export function similarText(a: string, b: string): boolean {
  const norm = (t: string) => t.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return x === y;
  return x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)));
}

/** Share of the smaller box covered by the other one. */
export function overlapShare(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.max(1, Math.min(a.w * a.h, b.w * b.h));
}

/** Part of a bubble's area that lies on its page. */
export function visiblePart(b: Bubble, pageHeight: number): Box {
  const a = b.area ?? b;
  const y0 = Math.max(0, a.y);
  const y1 = Math.min(pageHeight, a.y + a.h);
  // A little wider: the original letters sit around the lettering area.
  const padX = a.w * 0.15;
  return { x: a.x - padX, y: y0 - 4, w: a.w + padX * 2, h: Math.max(0, y1 - y0) + 8 };
}

/** Whether the middle of a text is in a zone. */
export function coversCentre(zone: Box, b: Box): boolean {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return cx >= zone.x && cx <= zone.x + zone.w && cy >= zone.y && cy <= zone.y + zone.h;
}
