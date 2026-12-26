/**
 * Speakers of pages translated before the AI said who speaks: the page is
 * sent again in strips, each text numbered in red next to its bubble, and
 * the AI only says who speaks which number. Done once per page, kept with
 * the page.
 */
import { charactersFor, isNarrator, rememberSpeakers, sameCharacter } from './cast';
import { getPage, patchPage } from './db';
import { logInfo, logWarn } from './log';
import { numbered, openRows, type PageRows } from './pagework';
import { visionEnabled } from './pipeline';
import { inReadingOrder } from './text';
import { imageReader, imagesReadable } from './translate/imagereader';
import { identifySpeakers } from './translate/llm';
import type { Around, Bubble, Chapter, Page } from './types';
import { aborted, share, type Shared } from './wait';

/** Rows of the images before and after a page shown with it to the AI, in widths. */
const CONTEXT = 0.6;

/** Bubbles read aloud, in reading order: translated, shown, the end of a cut bubble left out (read with its start). */
export function readable(bubbles: Bubble[], layout?: Chapter['layout']): Bubble[] {
  return inReadingOrder(
    bubbles.filter((b) => !b.hidden && b.seam !== 'prev' && /[\p{L}\p{N}]/u.test(b.translation)),
    layout,
  );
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
  const { width: W, height: H } = page;
  const beside = (p?: Page) => (p && Math.abs(p.width - W) <= 2 ? p : undefined);
  const strips = async (prev?: Page, next?: Page): Promise<{ image: string; items: Bubble[] }[]> => {
    const up = prev ? Math.min(prev.height, Math.round(W * CONTEXT)) : 0;
    const down = next ? Math.min(next.height, Math.round(W * CONTEXT)) : 0;
    // What is drawn, one under the other: from which row of which page, where.
    const parts: PageRows[] = [
      ...(prev ? [{ page: prev, from: prev.height - up, at: 0, h: up }] : []),
      { page, from: 0, at: up, h: H },
      ...(next ? [{ page: next, from: 0, at: up + H, h: down }] : []),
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
      const rows = parts.flatMap((p) => {
        const y0 = Math.max(top, p.at);
        const y1 = Math.min(top + stripH, p.at + p.h);
        return y1 > y0 ? [{ page: p.page, from: p.from + y0 - p.at, at: y0 - top, h: y1 - y0 }] : [];
      });
      const picture = await openRows(rows, W, stripH);
      try {
        const made = await numbered(picture, inStrip.map((b) => ({ x: b.x, y: up + b.y - top, w: b.w, h: b.h })));
        arrows += made.arrows;
        out.push({ image: made.image, items: inStrip });
      } finally {
        picture.close();
      }
    }
    if (arrows > 0) logInfo('voix', `Page ${page.index + 1} : ${arrows} pointe(s) de bulle repérée(s), fléchée(s) pour l’IA`);
    return out;
  };
  const prev = beside(around.prev);
  const next = beside(around.next);
  // (A page beside it that cannot be read: this one alone.)
  return prev || next ? strips(prev, next).catch(() => strips()) : strips();
}

/** The last lines of the page before, with who said them: who is talking as the page begins. */
export function linesBefore(prev: Page | undefined, layout?: Chapter['layout']): string | undefined {
  return linesSaid(prev ? readable(prev.bubbles, layout).slice(-6) : []);
}

/** Keeps what the reader says of a bubble (who says it): on its page as it is now. */
export async function tellWho(page: Page, id: string, to: Partial<Bubble>): Promise<void> {
  const fresh = (await getPage(page.id)) ?? page;
  await patchPage(page.id, { bubbles: fresh.bubbles.map((b) => (b.id === id ? { ...b, ...to } : b)) });
}

/** Lines with who said them, as they are told to the AI. */
export function linesSaid(items: Bubble[]): string | undefined {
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
      const answer = await identifySpeakers(strip.image, texts, { characters: charactersFor(chapter.title), before, lang: chapter.targetLang }, signal, await imageReader(signal));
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
    if (!f || b.told) return b;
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
