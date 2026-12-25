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
