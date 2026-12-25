import { uid } from './db';
import { context2d, createCanvas, type DecodedImage } from './image';
import { logInfo, logWarn } from './log';
import { ocrRegion } from './ocr';
import { decodePage, shiftBubble, storySoFar, translateBubbles, visionEnabled, visionPage } from './pipeline';
import { getSettings } from './settings';
import type { Box } from './text';
import { translateTexts } from './translate';
import { llmEngine, type VisionBubble } from './translate/llm';
import type { Bubble, Chapter, Page } from './types';

/**
 * What the reader corrects by hand: a text the app left out, a box to read
 * again, a translation put on the wrong letters. It is read, erased and
 * lettered as on a page read from the start: a text without a bubble, on the
 * drawing or on a character, was covered with a plain rectangle, and read by
 * the phone's own reader, which knows black letters on white only.
 */

/** Share of the smaller of two boxes covered by the other. */
export function covered(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.max(1, Math.min(a.w * a.h, b.w * b.h)) : 0;
}

/** The page around a box, as wide as the page: enough for the AI to understand the scene. */
export function bandAround(W: number, H: number, box: Box): { top: number; height: number } {
  const pad = Math.max(W * 0.35, box.h * 0.4);
  const top = Math.max(0, Math.floor(box.y - pad));
  return { top, height: Math.min(H, Math.ceil(box.y + box.h + pad)) - top };
}

async function onBand<T>(image: DecodedImage, box: Box, job: (band: DecodedImage, top: number) => Promise<T>): Promise<T> {
  const { top, height } = bandAround(image.width, image.height, box);
  const canvas = createCanvas(image.width, height);
  context2d(canvas).drawImage(image.source, 0, top, image.width, height, 0, 0, image.width, height);
  try {
    return await job({ source: canvas, width: image.width, height, close: () => undefined }, top);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

const NEVER = new AbortController().signal;

/** A text put on its letters at `box`: they are taken off, and their look read from them. Null when nothing is lettered there. */
async function putOn(image: DecodedImage, b: Bubble, box: Box, chapter: Chapter, others: Bubble[]): Promise<Bubble | null> {
  if (!b.original.trim()) return null;
  return onBand(image, box, async (band, top) => {
    const f: VisionBubble = { box: [0, 0, 0, 0], text: b.original, translation: b.translation, speaker: b.speaker, gender: b.gender, kind: b.kind };
    const places = others.filter((o) => o.id !== b.id && !o.hidden && o.translation.trim()).map((o) => ({ x: o.x, y: o.y - top, w: o.w, h: o.h }));
    const [made] = await visionPage(band, chapter, NEVER, undefined, { known: [{ f, box: { ...box, y: box.y - top } }], others: places });
    if (!made) return null;
    const { fontScale, edited, hidden, chorus } = b;
    return { ...shiftBubble(made, top), id: b.id, fontScale, edited, hidden, chorus };
  });
}

/** The same text put on the letters under `box` (where the reader moved it). Null when there is no lettering there. */
export async function placeText(page: Page, b: Bubble, box: Box, chapter: Chapter): Promise<Bubble | null> {
  const image = await decodePage(page);
  try {
    return await putOn(image, b, box, chapter, page.bubbles);
  } finally {
    image.close();
  }
}

/**
 * The texts inside `box`, read, translated and ready to be lettered: by the
 * AI when it reads the pages (it reads any lettering), else, or when it finds
 * nothing there, by the phone. None when there is no text.
 */
export async function readBox(page: Page, box: Box, chapter: Chapter, signal: AbortSignal = NEVER): Promise<Bubble[]> {
  const image = await decodePage(page);
  try {
    if (visionEnabled()) {
      try {
        const context = await storySoFar(chapter, page.index);
        const read = await onBand(image, box, async (band, top) => (await visionPage(band, chapter, signal, context, { once: true })).map((b) => shiftBubble(b, top)));
        const here = read.filter((b) => b.translation.trim() && covered(b, box) > 0.35);
        logInfo('ocr', `Zone de la page ${page.index + 1} lue par l’IA : ${here.length} texte(s)`);
        if (here.length > 0) return here;
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        logWarn('ocr', `Zone non lue par l’IA, lue sur l’appareil : ${(err as Error).message.slice(0, 120)}`);
      }
    }
    const read = await ocrRegion(image, box, chapter.sourceLang, getSettings().minConfidence);
    if (!read) return [];
    const { text, confidence, ...look } = read;
    const made: Bubble = { id: uid(), ...box, original: text, translation: '', confidence: Math.round(confidence), ...look };
    const [bubble] = (await translateBubbles([made], chapter, signal)).bubbles;
    return [(await putOn(image, bubble, box, chapter, page.bubbles).catch(() => null)) ?? bubble];
  } finally {
    image.close();
  }
}

/** Lines sent with a text translated again, before and after it: alone, its meaning was guessed. */
const AROUND = 3;

/** A text of a page translated again, by the AI when there is one, with the lines around it. */
export async function translateAgain(b: Bubble, page: Page | undefined, chapter: Chapter): Promise<string> {
  const settings = getSettings();
  if (visionEnabled() || settings.provider === 'llm') {
    const said = (page?.bubbles ?? []).filter((o) => o.id === b.id || (o.original.trim() && !o.hidden));
    const at = said.findIndex((o) => o.id === b.id);
    const lines = at < 0 ? [b] : said.slice(Math.max(0, at - AROUND), at + AROUND + 1).map((o) => (o.id === b.id ? b : o));
    try {
      const out = await llmEngine().translate({
        texts: lines.map((o) => o.original),
        source: chapter.sourceLang,
        target: chapter.targetLang,
        who: lines.map(({ speaker, gender }) => ({ speaker, gender })),
      });
      const text = out[lines.indexOf(b)]?.trim();
      if (text) return text;
    } catch (err) {
      logWarn('translate', `Texte non retraduit par l’IA : ${(err as Error).message.slice(0, 120)}`);
    }
  }
  const { translations } = await translateTexts([b.original], chapter.sourceLang, chapter.targetLang, undefined, undefined, true);
  return translations[0];
}
