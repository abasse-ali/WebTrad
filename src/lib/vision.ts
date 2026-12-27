/**
 * A page read by the AI, or on the device, and its texts put in place: the
 * bubbles found, the letters taken off the drawing, the room each translation
 * has, the colours and the size of the lettering. All of it is done on the
 * pixels: on the thread of the pages (pagework.ts), never on the screen's.
 */
import { alignToBubbles } from './align';
import { app, type ChapterOf } from './appside';
import { usualLettering, type FacesSoFar } from './chapterfaces';
import { uid } from './ids';
import { bitmapPixels, context2d, createCanvas, drawPart, jpegOf, pixelsToCanvas, type DecodedImage } from './image';
import {
  boxSkew,
  boxSlant,
  cleanBubble,
  cleanPaper,
  contrastColor,
  detectAllBubbles,
  enclosingBubble,
  findBareText,
  findCries,
  findTextBlocks,
  fitShift,
  growToLetters,
  growToText,
  innerBox,
  letterColor,
  letterHeight,
  letterHeightByEdges,
  luminance,
  maskedCrop,
  meanLuminance,
  negative,
  opposite,
  paperShape,
  plainAround,
  plainPaper,
  regionFill,
  snapToText,
  toHex,
  trimStrokes,
  type BubbleRegion,
  type Pixels,
} from './imageproc';
import { AUTO, normaliseSourceCode, sourceLanguage } from './languages';
import { isOnlyOutline, isWorthReading, matchSeen, textsSeen, tieTexts, type SeenText } from './lettering';
import { eraseLetters, findLetters, lettersKept, underLetters, type Letters } from './letters';
import { logInfo, logWarn } from './log';
import { mapLetters } from './nets';
import { awayFrom, lettersLeft, lookOfText, readSeen, type TextLook } from './ocr';
import { lookAt, settle, type Seen } from './style';
import { withRetries } from './retry';
import { BREAK_LOOK, overlapShare, similarText } from './seams';
import { seriesOf } from './series';
import { CREDITS, holdsSpokenWord, isDrawnEffect, isLeftText, isScreenChat, isSeriesTitle, isSoundEffect, isWatermark, looksLikeSpeech, type Box } from './text';
import { TranslateError } from './translate/types';
import type { visionTranslate, VisionBubble } from './translate/llm';
import type { Bubble } from './types';

const VISION_MAX_SIDE = 1536;

/** Text that says the same once letters, case and punctuation are compared ("HUFF" → "HUFF!"). */
function sameText(a: string, b: string): boolean {
  // Accents apart: "PC Cafe" → "PC Café" is the same sign, left as drawn.
  const norm = (t: string) => t.normalize('NFD').replace(/\p{M}+/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return norm(a) !== '' && norm(a) === norm(b);
}

/** Tallest slice sent to the AI, in page widths; past it the page is cut. */
const SLICE_MAX_RATIO = 2.65;

/** Height of the slices a page is cut in, and how much they overlap (page pixels). */
export function sliceLayout(W: number, H: number, k = 1): { sliceH: number; overlap: number; count: number } {
  if (H <= W * SLICE_MAX_RATIO * k) return { sliceH: H, overlap: 0, count: 1 };
  const target = W * 2.2 * k;
  const overlap = Math.round(target * 0.12);
  const count = Math.ceil((H - overlap) / (target - overlap));
  const sliceH = Math.ceil((H + overlap * (count - 1)) / count);
  return { sliceH, overlap, count };
}

/** Height of the original letters → font size given to the layout (see `visionPage`). */
const LETTERS_TO_FONT = 0.8;

/** Slices of the page read by the AI at the same time (free tiers allow ~40 requests a minute). */
const VISION_PARALLEL = 3;

/** How much smaller a page is looked at: a very big one takes too much memory. */
const pageScale = ({ width, height }: DecodedImage) => Math.min(1, Math.sqrt(12_000_000 / (width * height)));

export interface VisionOptions {
  /** Several pages read together: an image left unanswered is not sent again (the pages are read one by one instead). */
  group?: boolean;
  /** A part of a page read for one text (byhand.ts): what the AI leaves out of it is not asked again. */
  once?: boolean;
  /** Texts already read and translated, and where they are (page pixels): put on the page, nothing is asked. */
  known?: { f: VisionBubble; box: Box }[];
  /** Texts of the page not in `known`: their place is not free. */
  others?: Box[];
  /** The faces the pages before were lettered in, by how many letters. */
  faces?: FacesSoFar;
  /** What the device read on the whole page, translated: put on the page as an answer of the AI would be, nothing is asked. */
  read?: VisionBubble[];
}

/** AI vision mode: the page is cut in slices, each read and translated by one request. */
export async function visionPage(
  bitmap: DecodedImage,
  chapter: ChapterOf,
  signal: AbortSignal,
  context?: string,
  opts: VisionOptions = {},
): Promise<Bubble[]> {
  const W = bitmap.width;
  const H = bitmap.height;
  const series = seriesOf(chapter.title).name;
  // Tall slices: a webtoon page costs fewer requests (vision models read tall
  // images well). A page a little taller than one slice is read whole, and a
  // longer one is cut in slices of equal height: an 800×1828 page was read in
  // two requests, the second one a strip of blank paper.
  const { passages: long, minConfidence, canReadText } = app().prefs();
  const { sliceH, overlap } = sliceLayout(W, H, long);
  const scale = pageScale(bitmap);
  const px = bitmapPixels(bitmap, scale);
  const regions = detectAllBubbles(px);
  // Its letters, looked for on the device while the AI answers.
  const lettering = mapLetters(px, opts.known?.map((t) => ({ x: (t.box.x - t.box.w) * scale, y: (t.box.y - t.box.h) * scale, w: t.box.w * 3 * scale, h: t.box.h * 3 * scale })), signal);
  // A dark bubble (white letters on black) is found and measured on the
  // negative of the page, where it reads as any other; made when one is met.
  let inverted: Pixels | undefined;
  const neg = () => (inverted ??= negative(px));
  const pageOf = (r: BubbleRegion) => (r.dark ? neg() : px);
  let darkBlocks: Box[] | undefined;
  const toPx = (b: Box): Box => ({ x: b.x * scale, y: b.y * scale, w: b.w * scale, h: b.h * scale });
  const toPageBox = (b: Box): Box => ({ x: b.x / scale, y: b.y / scale, w: b.w / scale, h: b.h / scale });

  type Slice = { top: number; h: number; image: string; width: number; height: number; rescue?: Box[] };
  const makeSlice = async (top: number, h: number): Promise<Slice> => {
    const k = Math.min(1, (VISION_MAX_SIDE * long) / Math.max(W, h));
    const canvas = createCanvas(W * k, h * k);
    const c = context2d(canvas);
    c.imageSmoothingQuality = 'high';
    drawPart(c, bitmap, { x: 0, y: top, w: W, h }, { x: 0, y: 0, w: canvas.width, h: canvas.height });
    const slice = { top, h, image: await jpegOf(canvas, 0.88), width: canvas.width, height: canvas.height };
    canvas.width = canvas.height = 0;
    return slice;
  };
  const slices: Slice[] = [];
  for (let top = 0; top < H && !opts.known && !opts.read; top += sliceH - overlap) {
    const h = Math.min(sliceH, H - top);
    slices.push(await makeSlice(top, h));
    if (top + h >= H) break;
  }

  // Blocks of lettering found on the page itself (page pixels).
  const pageBlocks = findTextBlocks(px).map(toPageBox);
  /** Texts seen from here in a slice, bubbles and blocks of letters: how long its answer can be. */
  const textsIn = (top: number, h: number) => {
    const here = (y: number) => y >= top && y < top + h;
    const loose = pageBlocks.filter((b) => here(b.y + b.h / 2) && !regions.some((r) => (b.x + b.w / 2) * scale >= r.x && (b.x + b.w / 2) * scale <= r.x + r.w && (b.y + b.h / 2) * scale >= r.y && (b.y + b.h / 2) * scale <= r.y + r.h));
    return regions.filter((r) => here((r.y + r.h / 2) / scale)).length + loose.length;
  };

  // A few slices at once: the page takes about as long as its slowest slice.
  const results: Awaited<ReturnType<typeof visionTranslate>>[] = new Array(slices.length);
  let next = 0;
  const worker = async () => {
    while (next < slices.length) {
      const i = next++;
      const slice = slices[i];
      try {
        results[i] = await withRetries(
          () => app().askImage(slice, chapter, signal, context, textsIn(slice.top, slice.h)),
          signal,
          undefined,
          opts.group ? 0 : 1,
        );
      } catch (err) {
        // A model that keeps answering gibberish for one slice: the rest of
        // the page is still lettered instead of the whole page failing.
        if (!/not valid JSON|Empty AI response/.test((err as Error).message)) throw err;
        logWarn('ia', `Morceau ${i + 1}/${slices.length} de la page ignoré : réponse illisible de l’IA`);
        results[i] = { bubbles: [] };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(VISION_PARALLEL, slices.length) }, worker));
  if (opts.read) {
    slices.push({ top: 0, h: H, image: '', width: W, height: H });
    results.push({ bubbles: opts.read.map((f) => ({ ...f })) });
  }

  const detected = normaliseSourceCode(results.find((r) => r.sourceLanguage)?.sourceLanguage);
  // Only while the language is not known yet: one page the model took for
  // Korean switched a whole English chapter, and the page read on the device
  // after it found no text at all.
  // (Remembered for the texts edited and translated again.)
  if (detected && chapter.sourceLang === AUTO) await app().foundLanguage(chapter, detected, signal);

  // Every text the model found, in page coordinates, matched to its bubble.
  type Found = { f: (typeof results)[number]['bubbles'][number]; box: Box; region?: (typeof regions)[number]; block?: Box; doubtful?: boolean; /** The box as the model gave it (once placed on the page). */ model?: Box; /** Its letters on the page, for a text with no bubble around it. */ letters?: Letters; /** A cry or a word shouted, outside any bubble found: a drawn sound effect, unless it is plainly lettered. */ cry?: boolean };
  const found: Found[] = [];
  const inRegion = (x: number, y: number) =>
    regions.find((r) => x * scale >= r.x && x * scale <= r.x + r.w && y * scale >= r.y && y * scale <= r.y + r.h);
  const inkOf = new Map<(typeof regions)[number], boolean>();
  const withInk = (r: (typeof regions)[number]) => {
    if (!inkOf.has(r)) inkOf.set(r, maskedCrop(pageOf(r), r).ink !== null);
    return inkOf.get(r)!;
  };
  // Bubbles the detection leaves out for their shape (spiky shouts, torn
  // rims, bubbles as wide as the page) are found from their lettering: the
  // plain paper around it, up to its outline. Such a text is then erased
  // and lettered like any bubble, instead of being repaired as artwork,
  // which took the outline of the bubble away with the letters.
  const shaped: (typeof regions)[number][] = [];
  // The white of the page between panels, taken for a bubble when a small
  // bubble's thin outline is open: the translation was lettered huge in the
  // middle of the page and the bubble kept its English.
  const pageBackground = (e: Box) => e.w >= px.width * 0.8 && (e.x <= 2 || e.x + e.w >= px.width - 2);
  const shapedBubble = (box: Box, block?: Box, dark = false): (typeof regions)[number] | undefined => {
    const page = dark ? neg() : px;
    const on = block ?? { x: box.x + box.w * 0.25, y: box.y + box.h * 0.25, w: box.w * 0.5, h: box.h * 0.5 };
    const seed = { x: on.x * scale, y: on.y * scale, w: on.w * scale, h: on.h * scale };
    const cx = seed.x + seed.w / 2;
    const cy = seed.y + seed.h / 2;
    const known = shaped.find((e) => {
      if (Boolean(e.dark) !== dark) return false;
      const row = Math.round(cy) - e.y;
      return row >= 0 && row < e.h && e.spans[row * 2] >= 0 && cx >= e.spans[row * 2] && cx <= e.spans[row * 2 + 1];
    });
    if (known) return known;
    let e = enclosingBubble(page, seed);
    // A white bubble on a light drawing (a beige wall): the wall joined its
    // white and nothing was found. Its translation was written grey, over a
    // grey patch of rebuilt wall. Only what is white then, if it holds the
    // whole text with room around it (not the white of outlined letters
    // drawn on a wall).
    if (!e || pageBackground(e)) {
      const white = enclosingBubble(page, seed, 238);
      // The letters without the bubble's tail found with them.
      const t = trimStrokes(page, seed);
      const m = Math.max(4, Math.min(t.h * 0.15, (letterHeight(page, t) || t.h) * 0.5));
      const room = white ? [t.x - white.x, t.y - white.y, white.x + white.w - t.x - t.w, white.y + white.h - t.y - t.h] : [];
      // (The side of a panel may cut a bubble right beside its text.)
      if (white && Math.min(...room) >= 0 && room.filter((r) => r >= m).length >= 3) e = white;
    }
    // The block of lettering ran past the bubble, joined to a sound effect
    // drawn just under it ("CHSS" below a spiky bubble): its seed took in
    // the page around and no bubble was found. The text was then erased as
    // lettering on the drawing, the bubble's outline with it, and written
    // tilted (chapter 8, page 57). The bubble is looked for again from the
    // middle of the text the model read.
    let fromBox = !block;
    if ((!e || pageBackground(e)) && block) {
      const mid = { x: (box.x + box.w * 0.25) * scale, y: (box.y + box.h * 0.25) * scale, w: box.w * 0.5 * scale, h: box.h * 0.5 * scale };
      const again = enclosingBubble(page, mid);
      if (again && !pageBackground(again)) {
        e = again;
        fromBox = true;
      }
    }
    if (!e || pageBackground(e)) return undefined;
    if (fromBox) {
      // No lettering was found there: only a bubble whose ink is about the size of the text read.
      const ink = maskedCrop(page, e).ink;
      const ratio = ink ? ink.w / Math.max(1, box.w * scale) : 0;
      if (ratio < 0.4 || ratio > 2.5) return undefined;
    }
    if (dark) e.dark = true;
    shaped.push(e);
    return e;
  };
  // Every box the model drew, wherever it went (sound effects and texts left
  // as drawn included): lettering under none of them was not read at all.
  const seen: Box[] = [];
  /** Those left as drawn on purpose: not taken off with the text of a bubble beside them. */
  const asDrawn: Box[] = [];
  const chat: Box[] = [];
  const untranslated: { text: string; translation: string }[] = [];
  px.marks = await lettering;
  // The thick outline of a text, taken for its bubble.
  if (px.marks) for (let k = regions.length - 1; k >= 0; k--) if (isOnlyOutline(regions[k], px.marks, px.width)) regions.splice(k, 1);
  // The texts the network sees.
  const sight = px.marks ? textsSeen(px.marks, px.width, px.height) : undefined;
  const allTexts = sight?.texts ?? [];
  const placeSlice = (i: number) => {
    const { top, h, rescue } = slices[i];
    const ownTop = rescue || top === 0 ? top : top + overlap / 2;
    const ownBottom = rescue ? top + h : top + h >= H ? H : top + h - overlap / 2;
    const rawBox = (b: [number, number, number, number]): Box => {
      const [y0, x0, y1, x1] = b;
      return { x: (x0 / 1000) * W, y: top + (y0 / 1000) * h, w: ((x1 - x0) / 1000) * W, h: ((y1 - y0) / 1000) * h };
    };
    // Boxes squeezed or stretched by the model are first mapped back onto
    // the bubbles of the slice (see align.ts); small offsets are fixed below.
    const sliceBubbles = regions
      .filter((r) => withInk(r) && (r.y + r.h / 2) / scale >= top && (r.y + r.h / 2) / scale < top + h)
      .map((r) => ({ x: r.x / scale, y: r.y / scale, w: r.w / scale, h: r.h / scale }));
    const dialogue = results[i].bubbles
      .filter((f) => f.translation.trim() && !isDrawnEffect(f.text) && !isWatermark(f.text) && !isScreenChat(f.text))
      .map((f) => rawBox(f.box));
    // The places where texts really are: the bubbles, and the blocks of
    // lettering (a little enlarged: a model's box is never tight). A box
    // already on letters counts as well placed, so a page of correct boxes
    // is never stretched away.
    const sliceBlocks = pageBlocks
      .filter((b) => b.y + b.h / 2 >= top && b.y + b.h / 2 < top + h)
      .map((b) => ({ x: b.x - b.w * 0.3, y: b.y - b.h * 0.6, w: b.w * 1.6, h: b.h * 2.2 }));
    // Far more texts than places with lettering: the model made some up
    // (26 texts for a page of ten, lines that are on no page). Its texts that
    // land on no lettering are then left out, never moved onto a bubble.
    const mine = allTexts.filter((s) => (s.y + s.h / 2) / scale >= top && (s.y + s.h / 2) / scale < top + h);
    const doubtful = !opts.read && dialogue.length > Math.max(sliceBubbles.length + sliceBlocks.length, mine.length) * 1.5 + 4;
    if (doubtful) logWarn('ocr', `Morceau ${i + 1} : ${dialogue.length} textes pour ${sliceBlocks.length} blocs de lettrage, textes inventés écartés`);
    // Each text tied to one the network sees, when it does: its place is that
    // one's. (What the device read is where its letters are.)
    const tie = !opts.read && mine.length > 0 ? tieTexts(results[i].bubbles.map((f) => ({ text: f.text, box: toPx(rawBox(f.box)) })), mine, px.width, { top: top * scale, bottom: (top + h) * scale }) : undefined;
    const places = new Map<VisionBubble, SeenText>();
    tie?.at.forEach((s, k) => s && places.set(results[i].bubbles[k], s));
    const mapping = tie ? { a: tie.a, b: tie.b / scale, matched: places.size } : alignToBubbles(opts.read ? [] : dialogue, [...sliceBubbles, ...sliceBlocks], { top, bottom: top + h });
    if (mapping.a !== 1 || Math.abs(mapping.b) > 4) {
      logInfo('ocr', `Cadres de l’IA replacés sur ${tie ? 'les textes' : 'les bulles'} (échelle ${mapping.a.toFixed(2)}, décalage ${Math.round(mapping.b)} px)`, {
        morceau: i + 1,
        trouvés: mapping.matched,
      });
    }
    const toPage = (b: [number, number, number, number]): Box => {
      const r = rawBox(b);
      const c = mapping.a * (r.y + r.h / 2) + mapping.b;
      return { ...r, x: r.x + (tie ? tie.right / scale : 0), y: c - (r.h * mapping.a) / 2, h: r.h * mapping.a };
    };
    // Models often place their boxes a little off the letters, the same way
    // for the whole image (shifted, or stretched): measured on every text
    // of the slice and corrected for all of them, bubbles included.
    const ys: { at: number; shift: number }[] = [];
    const xs: { at: number; shift: number }[] = [];
    for (const f of opts.read || tie ? [] : results[i].bubbles) {
      const b = toPage(f.box);
      if (b.w * scale < 6 || b.h * scale < 4) continue;
      const snapped = snapToText(px, { x: b.x * scale, y: b.y * scale, w: b.w * scale, h: b.h * scale }, { y: 2.5, x: 0.6, minY: h * scale * 0.04 });
      if (!snapped.found) continue;
      const dy = snapped.y / scale - b.y;
      const dx = snapped.x / scale - b.x;
      // A model's habit is a small offset: a box "found" far away has
      // landed on other lettering (another bubble, the artwork) and is no measure.
      if (Math.abs(dy) > Math.min(Math.max(30, b.h), h * 0.05) || Math.abs(dx) > Math.max(20, b.w * 0.3)) continue;
      ys.push({ at: b.y + b.h / 2, shift: dy });
      xs.push({ at: b.x + b.w / 2, shift: dx });
    }
    // One reading alone is trusted only for a few pixels.
    const limit = ys.length >= 2 ? Infinity : 24;
    const clampShift = (f: (at: number) => number) => (at: number) => Math.max(-limit, Math.min(limit, f(at)));
    const shiftY = clampShift(fitShift(ys));
    const shiftX = clampShift(fitShift(xs));
    const typical = ys.length > 0 ? Math.max(...ys.map((p) => Math.abs(shiftY(p.at))), ...xs.map((p) => Math.abs(shiftX(p.at)))) : 0;
    if (typical > 4) logInfo('ocr', `Cadres de l’IA recalés sur le texte (jusqu’à ${Math.round(typical)} px)`, { morceau: i + 1, mesures: ys.length });
    for (const f of results[i].bubbles) {
      const place = places.get(f);
      const centre = place ? toPageBox(place) : toPage(f.box);
      if (tie) seen.push(centre);
      else seen.push(rawBox(f.box), centre);
      // A sentence sent back untranslated (the model copied the English): it
      // is translated as text afterwards instead of being taken for a sound
      // effect and left out (a whole page stayed in English).
      // So is a line in a bubble sent back the same or with no translation
      // ("O-OKAY…", "BON APPETIT…", "WOW… NICE!", a whole sentence left
      // out): it was dropped silently, stayed in English, and was never
      // proofread nor read again.
      const words = f.text.trim().split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)).length;
      const inBubble = inRegion(centre.x + centre.w / 2, centre.y + centre.h / 2) !== undefined;
      const notTranslated = !f.translation.trim() || sameText(f.text, f.translation);
      if (notTranslated && !isDrawnEffect(f.text) && !isWatermark(f.text) && (words >= 3 || (words >= 1 && inBubble))) {
        f.translation = '';
        untranslated.push(f);
      }
      // Untranslatable sound effects ("HUFF" → "HUFF"): the drawn lettering stays.
      else if (!f.translation.trim() || sameText(f.text, f.translation)) {
        asDrawn.push(centre);
        continue;
      }
      // Nothing to translate in "…?" or "!!": the drawn marks stay as they are.
      if (!/[\p{L}\p{N}]/u.test(f.text)) continue;
      const box = { ...centre };
      const dy = place ? 0 : shiftY(box.y + box.h / 2);
      const dx = place ? 0 : shiftX(box.x + box.w / 2);
      box.y = Math.min(H - box.h, Math.max(0, box.y + dy));
      box.x = Math.min(W - box.w, Math.max(0, box.x + dx));
      // A box wider than the page (it happens) is kept within it.
      if (box.x < 0 || box.x + box.w > W) {
        const x0 = Math.max(0, box.x);
        box.w = Math.min(W, box.x + box.w) - x0;
        box.x = x0;
      }
      const cy = box.y + box.h / 2;
      if (cy < ownTop || cy >= ownBottom) continue;
      let region = inRegion(box.x + box.w / 2, cy);
      // A word or two in letters as tall as a panel ("TA-DA", "DUUN"): a
      // drawn sound effect, never lettered over, whatever its region (the
      // white inside a letter was taken for a bubble). Its translation was
      // written small in a blurred patch that wiped out the drawing.
      const shortText = words <= 2 && f.text.replace(/[^\p{L}\p{N}]/gu, '').length <= 12;
      // Not a line of speech drawn big ("I'M CUMMING!", "YEEEEEEES!"): left in English as an effect.
      const speech = looksLikeSpeech(f.text) && !isSoundEffect(f.text);
      if (shortText && !speech && box.h > W * 0.13 && (!region || f.sfx || isDrawnEffect(f.text) || isSoundEffect(f.text))) continue;
      // Sound effects drawn on the artwork are not translated, even when the
      // model sends them. A cry typed small ("UGH!") in a bubble of an odd
      // shape is dialogue: its bubble is looked for before it is left out.
      let cry = false;
      if (!region && !speech && isDrawnEffect(f.text)) {
        // A known sound effect ("BRUSH", "DUN", "BOW") outside any bubble is
        // drawn: never lettered over (a white stretch of sky taken for its
        // bubble had "DUN" erased with the face beside it).
        if (isSoundEffect(f.text)) continue;
        // The lettering under it, when found: a short cry ("WHAT...?!") in a
        // bubble joined to a longer one is no longer compared with the ink
        // of both, and left in English.
        const under = pageBlocks.find((b) => overlapShare(b, box) > 0.3);
        if (box.h <= W * 0.06) region = shapedBubble(box, under);
        // Lettered straight on the drawing ("HUH?" beside a face, "RUN!!"
        // across a panel) it is said by someone too: kept if its letters are
        // found, and look like lettering (see below).
        cry = !region;
      }
      // A sound effect over a wide light area taken for a bubble (a pillow,
      // a wall): drawn, left as it is ("SNORE" lettered tiny on a pillow).
      // So is what the model itself calls a sound effect.
      const wide = region ? (region.w / scale) * (region.h / scale) > box.w * box.h * 25 : true;
      // A known sound effect is never lettered, wherever it lies: "SHUDDER"
      // on a pillow came out as « FRÉMISSEMENT » over a half-erased effect.
      if (isSoundEffect(f.text) || (f.sfx && wide && !speech)) {
        asDrawn.push(box);
        continue;
      }
      // Website watermarks are not translated, even over a bubble; nor are
      // the credits of the title page ("Artist: Choi TaeYoung" came out as
      // « Artiste : » in another font, the writer's line left in English).
      if (isWatermark(f.text) || CREDITS.test(f.text)) continue;
      // Chat lines on a drawn screen stay as drawn: too small to letter over.
      if (isScreenChat(f.text)) {
        chat.push(box);
        continue;
      }
      // The series' logo, drawn on the artwork, keeps its title.
      if (!region && isSeriesTitle(f.text, series)) continue;
      // A second look at lettering the model missed: only texts on it.
      const cx = box.x + box.w / 2;
      // (The same text exactly: "WHAT...?!" is not "HEY! WHAT THE HELL…".)
      const letters = (t: string) => t.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      if (rescue && found.some((t) => letters(t.f.text) === letters(f.text))) continue;
      if (rescue && !rescue.some((b) => overlapShare(b, box) > 0.3 || (cx >= b.x - b.w * 0.3 && cx <= b.x + b.w * 1.3 && cy >= b.y - b.h && cy <= b.y + b.h * 2))) continue;
      found.push({ f, box, region, doubtful, model: { ...box }, cry });
    }
  };
  for (let i = 0; i < slices.length; i++) placeSlice(i);
  for (const { f, box } of opts.known ?? []) found.push({ f: { ...f }, box: { ...box }, region: inRegion(box.x + box.w / 2, box.y + box.h / 2), model: { ...box } });
  // The other lines of that chat, read without their "OO:" (the model drops
  // it at times), are left as drawn too: outside any bubble, among its lines.
  if (chat.length > 0) {
    const nearChat = (b: Box) =>
      chat.some((c) => {
        const line = Math.max(c.h, b.h);
        const overlapX = Math.min(c.x + c.w, b.x + b.w) - Math.max(c.x, b.x);
        return overlapX > 0 && b.y + b.h > c.y - line * 2.5 && b.y < c.y + c.h + line * 2.5;
      });
    for (let k = found.length - 1; k >= 0; k--) if (!found[k].region && nearChat(found[k].box)) found.splice(k, 1);
  }
  // Lettering in a bubble that no box of the model came near: the model
  // skipped it (two spiky bubbles drawn joined, left in English). The strip
  // around it is sent once more, alone, and only its texts are kept.
  // Lettering is dark ink on white paper, with few tones between them; the
  // folds of a white shirt, found as "blocks" too, are mostly grey shading.
  const printedInk = (b: Box) => {
    let dark = 0;
    let mid = 0;
    let all = 0;
    const x0 = Math.max(0, Math.floor(b.x));
    const y0 = Math.max(0, Math.floor(b.y));
    const x1 = Math.min(px.width, Math.ceil(b.x + b.w));
    const y1 = Math.min(px.height, Math.ceil(b.y + b.h));
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const o = (y * px.width + x) * 4;
        const l = 0.299 * px.data[o] + 0.587 * px.data[o + 1] + 0.114 * px.data[o + 2];
        all++;
        if (l < 90) dark++;
        else if (l <= 225) mid++;
      }
    return all > 0 && dark / all >= 0.08 && mid / all <= 0.25;
  };
  // The texts the network sees outside the bubbles found.
  const drawnTexts = allTexts.filter((s) => !inRegion((s.x + s.w / 2) / scale, (s.y + s.h / 2) / scale));
  const onceOnly = opts.once || opts.known !== undefined || opts.read !== undefined;
  // Those the model said nothing of are read on the iPhone, which takes a
  // moment (another image sent to the model took half a minute). One the
  // model read and placed somewhere else goes to its place.
  const lang = sourceLanguage(chapter.sourceLang === AUTO ? 'en' : chapter.sourceLang);
  const onPhone = !onceOnly && px.marks && canReadText && !lang.vertical ? px.marks : null;
  if (onPhone && sight) {
    const at = matchSeen(found.map((t) => ({ box: toPx(t.box), text: t.f.text })), allTexts, px.width);
    const left = allTexts.filter((s) => {
      const b = toPageBox(s);
      if (at.includes(s) || !isWorthReading(s) || s.marks < 3 || b.h > W * 0.4 || seen.some((t) => overlapShare(b, t) > 0.3)) return false;
      const own = inRegion(b.x + b.w / 2, b.y + b.h / 2);
      return !own || !found.some((t) => t.region === own);
    });
    let more = 0;
    for (const s of left.sort((a, b) => b.ink - a.ink).slice(0, 10)) {
      if (signal.aborted) break;
      const read = await readSeen(px, onPhone, sight, s, [], lang, minConfidence);
      const box = toPageBox(s);
      const region = inRegion(box.x + box.w / 2, box.y + box.h / 2);
      if (!read || !isLeftText(read.text, region !== undefined, series)) continue;
      // (The same words twice on a page are two texts, each at its place.)
      const lost = found.findIndex((t, i) => !at[i] && similarText(t.f.text, read.text));
      if (lost >= 0) {
        if (!found[lost].region) Object.assign(found[lost], { box, region, model: { ...box } });
        at[lost] = s;
        continue;
      }
      const f: VisionBubble = { box: [(box.y / H) * 1000, (box.x / W) * 1000, ((box.y + box.h) / H) * 1000, ((box.x + box.w) / W) * 1000], text: read.text, translation: '' };
      found.push({ f, box, region, model: { ...box } });
      at[found.length - 1] = s;
      seen.push(box);
      untranslated.push(f);
      more++;
    }
    if (more > 0) logInfo('ocr', `${more} texte(s) oublié(s) par l’IA, lu(s) par l’iPhone`);
  }
  const missed = pageBlocks.filter((b) => {
    if (onceOnly || b.h > W * 0.25 || b.w < W * 0.05) return false;
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    // Close to a text read is that text (a box drawn a little off): read
    // again, a page took a minute more for nothing. Unless the lettering
    // lies in another bubble than the text read, touching it: that one was
    // left untranslated.
    const own = inRegion(cx, cy);
    const near = (t: Box) => cx >= t.x - t.w * 0.3 && cx <= t.x + t.w * 1.3 && cy >= t.y - t.h * 0.5 && cy <= t.y + t.h * 1.5;
    const otherBubble = (t: Box) => own !== undefined && inRegion(t.x + t.w / 2, t.y + t.h / 2) !== own;
    if (seen.some((t) => overlapShare(b, t) > 0.2 || (near(t) && !otherBubble(t)))) return false;
    const seed = { x: b.x * scale, y: b.y * scale, w: b.w * scale, h: b.h * scale };
    if (!printedInk(seed)) return false;
    const r = inRegion(cx, cy);
    return r ? withInk(r) : enclosingBubble(px, seed) !== null;
  });
  // Lettering on something dark or straight on the drawing that no box of the
  // model came near: thoughts, a line of narration, a sign it skipped (it is
  // told to leave the drawn sound effects out, and at times leaves more). A
  // whole text only, not a short word that may be such an effect.
  const bare = onceOnly || onPhone ? { light: [], big: [] } : findBareText(px);
  const forgotten = [...bare.light, ...bare.big.filter((b) => !bare.light.some((l) => overlapShare(b, l) > 0.3))]
    .filter((b) => b.marks >= 7 || (b.lines >= 2 && b.marks >= 5))
    .map(toPageBox)
    .filter((b) => {
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      if (b.h > W * 0.4 || inRegion(cx, cy)) return false;
      return !seen.some((t) => overlapShare(b, t) > 0.15 || (cx >= t.x - t.w * 0.3 && cx <= t.x + t.w * 1.3 && cy >= t.y - t.h * 0.6 && cy <= t.y + t.h * 1.6));
    });
  for (const strip of stripsOf(missed, forgotten, sliceH * 0.7).slice(0, 3)) {
    if (signal.aborted) break;
    const y0 = Math.min(...strip.map((b) => b.y));
    const y1 = Math.max(...strip.map((b) => b.y + b.h));
    const pad = Math.max(W * 0.35, (W * 0.9 - (y1 - y0)) / 2);
    const top = Math.max(0, Math.round(y0 - pad));
    const h = Math.min(H, Math.round(y1 + pad)) - top;
    logInfo('ocr', `Lettrage oublié par l’IA : nouvelle lecture de ce passage`, { blocs: strip.length, haut: Math.round(y0) });
    try {
      const slice = { ...(await makeSlice(top, h)), rescue: strip };
      const answer = await withRetries(() => app().askImage(slice, chapter, signal, context, textsIn(top, h)), signal);
      slices.push(slice);
      results.push(answer);
      const before = found.length;
      placeSlice(slices.length - 1);
      if (found.length === before) logInfo('ocr', 'Nouvelle lecture sans texte de plus');
    } catch (err) {
      if (signal.aborted || (err instanceof TranslateError && err.fatal)) throw err;
      logWarn('ocr', `Nouvelle lecture impossible : ${(err as Error).message.slice(0, 120)}`);
      break;
    }
  }
  if (untranslated.length > 0 && !opts.read && !signal.aborted) {
    try {
      const translations = await app().translateApart(untranslated.map((f) => f.text), chapter, signal);
      untranslated.forEach((f, k) => (f.translation = translations[k]));
    } catch (err) {
      if (signal.aborted) throw err;
      logWarn('ocr', `Textes non traduits par l’IA : ${(err as Error).message.slice(0, 120)}`);
    }
    // Those still without one keep their place on the page, shown as drawn:
    // they are translated with the end of the chapter (translateLeftOut).
    const left = untranslated.filter((f) => !f.translation.trim()).length;
    logInfo('ocr', `${untranslated.length} texte(s) rendu(s) non traduit(s) par l’IA : traduit(s) à part${left ? `, sauf ${left}` : ''}`);
  }
  // The letters of the texts with no bubble around them (on the drawing, on
  // a character, on an object): the model only says roughly where they are,
  // and what is done next (erasing them, the place, the size and the look of
  // the translation) went wrong with a rough place. The surest first; the
  // others are not given the lines they have.
  {
    const given = found.filter((t) => t.region).flatMap((t) =>
      pageBlocks.map(toPx).filter((b) => {
        const r = t.region!;
        const x = b.x + b.w / 2;
        const y = b.y + b.h / 2;
        return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
      }),
    );
    // The texts the network sees there: each text read is one of them.
    const free = found.filter((t) => !t.region);
    const theirs = new Map<Found, Box>();
    matchSeen(free.map((t) => ({ box: toPx(t.box), text: t.f.text })), drawnTexts, px.width).forEach((s, i) => s && theirs.set(free[i], s));
    const look = (t: Found) => {
      const at = theirs.get(t);
      const l = at ? findLetters(px, at, t.f.text, given) : null;
      return l && l.score >= 0.72 ? l : [l, findLetters(px, toPx(t.box), t.f.text, given)].reduce((a, b) => (b && (!a || b.score > a.score) ? b : a), null);
    };
    const read: { t: Found; l: Letters }[] = [];
    for (const t of free) {
      const l = look(t);
      if (l) read.push({ t, l });
    }
    read.sort((a, b) => b.l.score - a.l.score);
    for (const r of read) {
      const shared = r.l.lines.some((line) => given.some((g) => overlapShare(line, g) > 0.4));
      const l = shared ? look(r.t) : r.l;
      // Texts made up by the model land on marks of the drawing.
      if (!l || (r.t.doubtful && l.score < 0.75)) continue;
      given.push(...l.lines);
      r.t.letters = l;
      r.t.box = toPageBox(l.box);
      r.t.block = { ...r.t.box };
      r.t.region = inRegion(r.t.box.x + r.t.box.w / 2, r.t.box.y + r.t.box.h / 2);
    }
  }
  // Lettering found on the page itself. A box that lies on no lettering
  // (the model placed it wrong, sometimes a bubble's height away) takes the
  // nearest block of lettering that no other box has, in reading order.
  const blocks = pageBlocks;
  const grow = (b: Box, k: number): Box => ({ x: b.x - b.w * k, y: b.y - b.h * k, w: b.w * (1 + 2 * k), h: b.h * (1 + 2 * k) });
  const inside = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  const taken = new Set<number>();
  for (const t of found) if (t.letters) blocks.forEach((b, j) => overlapShare(b, t.box) > 0.5 && taken.add(j));
  const loose: Found[] = [];
  for (const t of found) {
    if (t.letters) continue;
    const cx = t.box.x + t.box.w / 2;
    const cy = t.box.y + t.box.h / 2;
    let hit = blocks.findIndex((b, j) => !taken.has(j) && inside(grow(b, 0.4), cx, cy));
    // A box much bigger than its letters (the model often frames a whole
    // bubble, or more): the block of lettering lying mostly inside it.
    if (hit < 0) hit = blocks.findIndex((b, j) => !taken.has(j) && overlapShare(b, t.box) > 0.6);
    // Outside any bubble, a box shifted sideways onto the drawing beside
    // the text (a sound effect next to it): the block of lettering it
    // overlaps at the same height, letters about the size the box says.
    if (hit < 0 && !t.region) {
      hit = blocks.findIndex((b, j) => {
        if (taken.has(j)) return false;
        const ox = Math.min(b.x + b.w, t.box.x + t.box.w) - Math.max(b.x, t.box.x);
        const oy = Math.min(b.y + b.h, t.box.y + t.box.h) - Math.max(b.y, t.box.y);
        return ox > Math.min(b.w, t.box.w) * 0.15 && oy > Math.min(b.h, t.box.h) * 0.6 && b.h < t.box.h * 1.8 && b.w < t.box.w * 1.8;
      });
    }
    if (hit >= 0) {
      taken.add(hit);
      t.block = blocks[hit];
      // Outside any recognised bubble the box itself was used to erase and
      // to letter: the translation landed where the model drew its box
      // (above the bubble, over the drawing), not on the letters. It now
      // takes the place of the letters found.
      if (!t.region) {
        const b = blocks[hit];
        // Only part of the lines found (the rest over the drawing, not on
        // paper): the model's box, holding the block, keeps its width so
        // the whole text is erased.
        if (overlapShare(b, t.box) > 0.8 && b.w < t.box.w * 0.6) {
          const x0 = Math.min(b.x, t.box.x);
          const y0 = Math.min(b.y, t.box.y);
          t.box = { x: x0, y: y0, w: Math.max(b.x + b.w, t.box.x + t.box.w) - x0, h: Math.max(b.y + b.h, t.box.y + t.box.h) - y0 };
        } else if (overlapShare(t.box, b) > 0.9 && b.w * b.h > t.box.w * t.box.h * 1.6) {
          // A block much bigger than the model's box around it: the marks
          // of a bubble's rim (spikes of an open bubble) taken with the
          // letters. The model's box stays; its lines are grown to below.
        } else t.box = { ...b };
        t.region = inRegion(t.box.x + t.box.w / 2, t.box.y + t.box.h / 2);
      }
    }
    // In a bubble that holds lettering: in place, even if its letters are too small to be found as a block.
    else if (!t.region) {
      // Light text on a dark screen or panel (a game chat) is not found as
      // lettering on paper: such a box is left where the model put it.
      if (meanLuminance(px, { x: t.box.x * scale, y: t.box.y * scale, w: t.box.w * scale, h: t.box.h * scale }) >= 110) loose.push(t);
    }
  }
  let lastY = -Infinity;
  // (Where the reader put them, or the device read them, they stay.)
  for (const t of opts.known || opts.read ? [] : loose.sort((a, b) => a.box.y - b.box.y)) {
    // The same text already placed (read twice by overlapping slices): the
    // copy is not moved onto another bubble's lettering, it goes. So does a
    // text of a slice where the model made texts up.
    if (t.doubtful || found.some((o) => o !== t && !loose.includes(o) && similarText(o.f.text, t.f.text))) {
      found.splice(found.indexOf(t), 1);
      continue;
    }
    const cy = t.box.y + t.box.h / 2;
    let best = -1;
    let bestD = Infinity;
    for (const [j, b] of blocks.entries()) {
      if (taken.has(j)) continue;
      // Lettering in a bubble that already has its text is that text's.
      const held = inRegion(b.x + b.w / 2, b.y + b.h / 2);
      if (held && found.some((o) => o !== t && o.region === held)) continue;
      const by = b.y + b.h / 2;
      const d = Math.abs(by - cy);
      const overlapX = Math.min(b.x + b.w, t.box.x + t.box.w + W * 0.15) - Math.max(b.x, t.box.x - W * 0.15);
      // Reading order kept; within about half a page width; side by side; a block about as wide as the text read.
      if (by < lastY || d > W * 0.6 || overlapX <= 0 || b.w < t.box.w * 0.3 || b.w > t.box.w * 2.2) continue;
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    if (best < 0) continue;
    taken.add(best);
    const b = blocks[best];
    lastY = b.y + b.h / 2;
    t.box = { ...b };
    t.block = b;
    t.region = inRegion(b.x + b.w / 2, b.y + b.h / 2);
    logInfo('ocr', `Texte replacé sur le lettrage de la page (${Math.round(bestD)} px)`, { texte: t.f.text.slice(0, 40) });
  }
  for (const t of found) {
    if (t.region) continue;
    const l = t.letters;
    if (!l) {
      t.region = shapedBubble(t.box, t.block);
      // Nothing light around it: in a dark bubble (white letters on black)?
      if (!t.region && meanLuminance(px, toPx(t.box)) < 100) t.region = shapedBubble(t.box, t.block, true);
      continue;
    }
    // Letters drawn with an outline are over the artwork, whatever is light
    // or dark behind them; the others may be in a bubble that was not found.
    if (l.outline && l.outline.width <= l.height * 0.35) continue;
    const dark = luminanceOf(l.color) > 140;
    const within = (r: BubbleRegion | undefined) => r !== undefined && l.lines.some((line) => shareInShape(line, r, 1) > 0.96);
    let around = shapedBubble(t.box, t.block, dark);
    // (From one line only, when what was taken for another is out of the bubble.)
    if (!within(around) && l.lines.length > 1) around = shapedBubble(t.box, toPageBox(l.lines.reduce((a, b) => (b.w > a.w ? b : a))), dark);
    if (!around) continue;
    const bubble = around;
    const holds = (line: Box) => shareInShape(line, bubble, 1) > 0.96;
    // Holding every line whole: a dark cape the text only crosses is no bubble.
    if (l.lines.every(holds)) t.region = around;
    else if (l.lines.some(holds)) {
      // One of its lines was a row of the drawing beside the bubble (speed
      // lines above it, the hair under it): its letters are looked for again,
      // in the bubble only.
      const again = findLetters(px, toPx(t.model ?? t.box), t.f.text, [], around);
      if (!again || again.score < l.score - 0.05 || !again.lines.every(holds)) continue;
      t.region = around;
      t.letters = again;
      t.box = toPageBox(again.box);
      t.block = { ...t.box };
    }
  }
  // Cries and shouted words outside any bubble: drawn sound effects, unless
  // their letters were found and are those of a text, not stretched, tilted
  // or huge ones.
  const usualLetters = (() => {
    const sizes = found.filter((t) => t.letters && !t.cry).map((t) => t.letters!.height / scale);
    for (const t of found) if (t.region && !t.letters) sizes.push(letterHeight(pageOf(t.region), toPx(t.block ?? t.box), t.region.tinted) / scale);
    const sorted = sizes.filter((s) => s > 0).sort((a, b) => a - b);
    return sorted.length > 0 ? sorted[sorted.length >> 1] : W * 0.026;
  })();
  for (let k = found.length - 1; k >= 0; k--) {
    const t = found[k];
    if (!t.cry || t.region) continue;
    if (!t.letters || !isLetteredCry(t.f, t.letters, usualLetters * scale)) found.splice(k, 1);
  }
  // The lettering of a bubble: the blocks of letter-sized marks found in it
  // (a big drawn sound effect overlapping the bubble is not one), else its ink.
  const letteringIn = (r: (typeof regions)[number], owner?: Box, others: Box[] = [], anchor?: Box): Box | null => {
    // Two bubbles drawn joined are one white shape holding two texts: each
    // text takes the blocks of lettering closest to it (page pixels).
    const dist = (b: Box, t: Box) => Math.hypot(b.x + b.w / 2 - (t.x + t.w / 2) * scale, b.y + b.h / 2 - (t.y + t.h / 2) * scale);
    const mine = (r.dark ? (darkBlocks ??= findTextBlocks(neg())) : blocks.map(toPx))
      .filter((b) => {
        const cx = b.x + b.w / 2;
        const cy = b.y + b.h / 2;
        return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
      })
      .filter((b) => !owner || others.every((o) => dist(b, owner) <= dist(b, o)));
    // Alone in its shape: the lettering under the text read, and what lies
    // within about a line of it. The tips of a spiky rim and the text of a
    // bubble joined below were taken in: the translation went up onto the
    // spikes, or down between the two bubbles.
    let near: number | undefined;
    if (!owner && anchor && mine.length > 1) {
      const a = { x: anchor.x * scale, y: anchor.y * scale, w: anchor.w * scale, h: anchor.h * scale };
      const gap = (p: Box, q: Box) => Math.max(0, Math.max(p.x, q.x) - Math.min(p.x + p.w, q.x + q.w), Math.max(p.y, q.y) - Math.min(p.y + p.h, q.y + q.h));
      let kept = mine.filter((b) => gap(b, a) === 0);
      if (kept.length === 0) {
        const d = (b: Box) => Math.hypot(b.x + b.w / 2 - (a.x + a.w / 2), b.y + b.h / 2 - (a.y + a.h / 2));
        kept = [mine.reduce((best, b) => (d(b) < d(best) ? b : best))];
      }
      const letters = letterHeight(px, kept[0], r.tinted) || Math.min(...kept.map((b) => b.h));
      const reach = Math.max(10 * scale, letters * 1.6);
      near = reach;
      for (let grew = true; grew; ) {
        grew = false;
        const u = {
          x: Math.min(...kept.map((b) => b.x)),
          y: Math.min(...kept.map((b) => b.y)),
          w: Math.max(...kept.map((b) => b.x + b.w)) - Math.min(...kept.map((b) => b.x)),
          h: Math.max(...kept.map((b) => b.y + b.h)) - Math.min(...kept.map((b) => b.y)),
        };
        for (const b of mine) {
          if (kept.includes(b) || gap(b, u) > reach) continue;
          kept.push(b);
          grew = true;
        }
      }
      if (kept.length < mine.length) mine.splice(0, mine.length, ...kept);
    }
    // Shared shape: the whole ink of the shape is the other text's too.
    const ink = owner && others.length > 0 ? null : maskedCrop(pageOf(r), r).ink;
    if (mine.length === 0) return ink;
    let x0 = Math.min(...mine.map((b) => b.x));
    let y0 = Math.min(...mine.map((b) => b.y));
    let x1 = Math.max(...mine.map((b) => b.x + b.w));
    let y1 = Math.max(...mine.map((b) => b.y + b.h));
    // Marks the blocks left out ("I…" at the start of a line, a lone "?")
    // stayed visible beside the translation: the ink of the bubble completes
    // the box, unless it is far bigger (a drawn effect crossing the bubble).
    // (Up to 6 times: lines the blocks missed, at the ends of lines or a whole
    // line, stayed in English around a translation lettered too small.)
    if (ink && ink.w * ink.h <= (x1 - x0) * (y1 - y0) * 6 && ink.h <= (y1 - y0) * 5 && ink.x < x1 && ink.x + ink.w > x0 && ink.y < y1 && ink.y + ink.h > y0) {
      // Alone in its shape, only up to about a line past the lettering kept
      // above: the ink of a bubble joined below took the box down again.
      const lim = near ?? Infinity;
      x0 = Math.min(x0, Math.max(ink.x, x0 - lim));
      y0 = Math.min(y0, Math.max(ink.y, y0 - lim));
      x1 = Math.max(x1, Math.min(ink.x + ink.w, x1 + lim));
      y1 = Math.max(y1, Math.min(ink.y + ink.h, y1 + lim));
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  // A box a little off its bubble (the model misplaced it): moved into the
  // nearest bubble that has no text of its own, instead of being lettered
  // over the artwork while the bubble stays untranslated.
  const claimed = new Set(found.map((t) => t.region).filter(Boolean));
  for (const t of opts.known || opts.read ? [] : found) {
    if (t.region || t.letters) continue;
    // Free models sometimes place a box a bubble's height away (on a shirt,
    // on a sound effect): a bubble holding untranslated lettering up to
    // about half a page width away is taken, if its lettering is about the
    // size of the text read.
    const reach = Math.max(t.box.h * 1.5, W * 0.55);
    let best: (typeof regions)[number] | undefined;
    let bestGap = Infinity;
    for (const r of regions) {
      if (claimed.has(r)) continue;
      const rx = r.x / scale;
      const ry = r.y / scale;
      const rw = r.w / scale;
      const rh = r.h / scale;
      const overlapX = Math.min(rx + rw, t.box.x + t.box.w) - Math.max(rx, t.box.x);
      if (overlapX < Math.min(rw, t.box.w) * 0.3) continue;
      const gap = Math.max(0, ry - (t.box.y + t.box.h), t.box.y - (ry + rh));
      if (gap >= reach || gap >= bestGap) continue;
      const ink = maskedCrop(px, r).ink;
      // Only bubbles that really hold lettering, of a size close to the text read.
      if (!ink) continue;
      const ratio = ink.w / scale / Math.max(1, t.box.w);
      if (gap > W * 0.08 && (ratio < 0.4 || ratio > 2.5)) continue;
      best = r;
      bestGap = gap;
    }
    if (best) {
      t.region = best;
      claimed.add(best);
    }
  }
  // Two bubbles drawn joined, read by the model as ONE item: their blocks of
  // lettering lie apart in the shape, and the whole translation was lettered
  // across both. The translation is cut at the sentence end closest to the
  // share of letters of each block, one item per block.
  // So are two bubbles drawn apart but touching, both under the model's
  // box ("I HAVE TO BE ON THE PHONE…" and "I'LL EAT THE REST…" lettered as
  // one text across both): the blocks of lettering under the box, each in
  // its own bubble.
  for (const t of opts.known ? [] : [...found]) {
    if (t.letters || (t.region && found.some((o) => o !== t && o.region === t.region))) continue;
    const r = t.region;
    const inShape = (b: Box) => {
      if (!r) return false;
      const cx = (b.x + b.w / 2) * scale;
      const cy = (b.y + b.h / 2) * scale;
      return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
    };
    const inBox = (b: Box) => {
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      const m = t.model ?? t.box;
      return cx >= m.x && cx <= m.x + m.w && cy >= m.y && cy <= m.y + m.h && overlapShare(b, m) > 0.8;
    };
    const own = blocks.filter((b) => inShape(b) || inBox(b)).sort((a, b) => a.y - b.y);
    if (own.length < 2) continue;
    // Groups of blocks with a clear gap between them: more than two lines, or
    // columns side by side.
    const together = (a: Box, b: Box) => {
      if (inRegion(a.x + a.w / 2, a.y + a.h / 2) !== inRegion(b.x + b.w / 2, b.y + b.h / 2)) return false;
      // About a line (blocks hold several: a block's height took a gap of
      // 67 px between two bubbles for line spacing).
      const line = Math.max(12, Math.min(a.h, b.h, W * 0.03));
      const beside = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
      if (beside >= line && Math.min(a.h, b.h) >= line * 1.6) return false;
      return Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h) < line * 2;
    };
    const groups: Box[] = own.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        if (!together(groups[i], groups[j])) continue;
        groups[i] = unionBox(groups[i], groups[j]);
        groups.splice(j, 1);
        j = i;
      }
    }
    if (groups.length !== 2) continue;
    // The same lettering in both: not a noise drawn beside the text.
    const [tallA, tallB] = groups.map((g) => letterHeight(px, toPx(g)));
    if (tallA && tallB && Math.max(tallA, tallB) > Math.min(tallA, tallB) * 1.6) continue;
    // The higher one is read first; at the same height, the one on the side the page is read from.
    const lower = groups[1].y - groups[0].y;
    const first = chapter.layout === 'manga' ? groups[1].x > groups[0].x : groups[1].x < groups[0].x;
    if (Math.abs(lower) >= Math.min(groups[0].h, groups[1].h) * 0.2 ? lower < 0 : first) groups.reverse();
    // The model's box over both halves: a text tied to a bubble far above
    // it is not that bubble's other half.
    if (groups.some((g) => overlapShare(g, t.model ?? t.box) < 0.3)) continue;
    // A group on another text's place (a white page taken for one shape)
    // would letter a half over that text.
    if (groups.some((g) => found.some((o) => o !== t && overlapShare(g, o.box) > 0.2))) continue;
    // Each half in its own bubble when they are two; none claimed by another text.
    const regionsOf = groups.map((g) => inRegion(g.x + g.w / 2, g.y + g.h / 2) ?? r);
    if (regionsOf.some((q) => q && q !== r && found.some((o) => o !== t && o.region === q))) continue;
    if (!r && regionsOf.some((q) => !q)) continue;
    const share = (groups[0].w * groups[0].h) / (groups[0].w * groups[0].h + groups[1].w * groups[1].h);
    const parts = cutInTwo(t.f.translation, share);
    const texts = cutInTwo(t.f.text, share);
    if (!parts || !texts) continue;
    found.splice(
      found.indexOf(t),
      1,
      ...groups.map((g, k) => ({ ...t, f: { ...t.f, text: texts[k], translation: parts[k] }, box: { ...g }, block: { ...g }, region: regionsOf[k] })),
    );
    logInfo('ocr', 'Bulles soudées lues d’un bloc par l’IA : traduction répartie entre les deux', { texte: t.f.text.slice(0, 40) });
  }
  // One bubble read twice (overlapping slices, or split by the model): the
  // most complete reading is kept, never two translations on top of each other.
  const byRegion = new Map<unknown, Found>();
  const kept: Found[] = [];
  for (const t of found) {
    if (t.region) {
      const prev = byRegion.get(t.region);
      // The same text read twice (overlapping slices): the most complete one.
      // A different text in the same white shape (two bubbles drawn joined)
      // is kept: it was dropped and its bubble stayed untranslated.
      const same = prev && (similarText(prev.f.text, t.f.text) || overlapShare(prev.box, t.box) > 0.5);
      if (!prev) {
        byRegion.set(t.region, t);
        kept.push(t);
      } else if (!same) {
        kept.push(t);
      } else if (t.f.text.length > prev.f.text.length) {
        kept[kept.indexOf(prev)] = t;
        byRegion.set(t.region, t);
      }
      continue;
    }
    // (Two texts whose own letters were found are two texts, however close.)
    const clash = kept.find((k) => !k.region && overlapShare(k.box, t.box) > 0.5 && !(k.letters && t.letters && !similarText(k.f.text, t.f.text)));
    if (clash) {
      if (t.f.text.length > clash.f.text.length) kept[kept.indexOf(clash)] = t;
      continue;
    }
    kept.push(t);
  }
  // Models do not always keep the case: when most of the page is lettered in
  // capitals, so are its short lines ("I'm…"), and they are lettered alike.
  const cased = kept.filter((t) => /\p{Lu}|\p{Ll}/u.test(t.f.text));
  const capitals = cased.filter((t) => t.f.text === t.f.text.toLocaleUpperCase()).length;
  const pageInCaps = cased.length >= 2 && capitals / cased.length >= 0.6;

  // Two texts in one white shape (bubbles drawn joined): the letters of each,
  // the surest first, none given twice. The blocks of lettering found there
  // were often one for both: a translation was then written in the middle of
  // the two, or at a size guessed.
  const together = new Map<BubbleRegion, Found[]>();
  for (const t of kept) if (t.region) together.set(t.region, [...(together.get(t.region) ?? []), t]);
  for (const [region, texts] of together) {
    if (texts.length < 2) continue;
    const given = texts.flatMap((t) => t.letters?.lines ?? []);
    const look = (t: Found) => findLetters(px, toPx(t.model ?? t.box), t.f.text, given, region);
    const read = texts.filter((t) => !t.letters).flatMap((t) => {
      const l = look(t);
      return l ? [{ t, l }] : [];
    });
    for (const r of read.sort((a, b) => b.l.score - a.l.score)) {
      const l = r.l.lines.some((line) => given.some((g) => overlapShare(line, g) > 0.4)) ? look(r.t) : r.l;
      if (!l || l.score < 0.7) continue;
      given.push(...l.lines);
      r.t.letters = l;
      r.t.box = toPageBox(l.box);
      r.t.block = { ...r.t.box };
    }
  }

  // Texts outside bubbles (signs, screens, chats) are put back on their
  // letters, so the repaired background covers the original instead of
  // sitting beside it.
  const outside = kept.filter((t) => !t.region);
  for (const t of outside) {
    if (t.letters) continue;
    const s = snapToText(px, { x: t.box.x * scale, y: t.box.y * scale, w: t.box.w * scale, h: t.box.h * scale });
    // Then over the lines of the same text the box left out (they stayed
    // visible under the translation).
    // A block of lettering found on the page already spans its lines: not
    // spread sideways (over hair beside it: the tilted band of the erase was
    // then too thin, and the last line stayed).
    // On plain paper (no hair to spread over): the ends of lines the block
    // left out are taken ("To be continue|d" stayed beside the translation).
    const isBlock = t.block && Math.abs(t.block.x - t.box.x) < 1 && Math.abs(t.block.w - t.box.w) < 1;
    const onPaper = isBlock && plainPaper(px, s, letterHeight(px, s) || s.h * 0.5) !== null;
    const g = growToText(px, { x: s.x, y: s.y, w: s.w, h: s.h }, !isBlock || onPaper);
    t.box.x = g.x / scale;
    t.box.y = g.y / scale;
    t.box.w = g.w / scale;
    t.box.h = g.h / scale;
  }
  // A translation over the wrong place is worse than none: the original
  // stays as drawn when the text landed on a bubble that has its own text,
  // or when several of them cover each other (the slanted, tightly packed
  // lines of a game chat or of a phone screen).
  const skipped = new Set<Found>();
  for (const t of outside) {
    // On the bubble itself, not on the corner of its frame: a small line
    // lettered beside a round thought bubble ("BUT I CAN'T AFFORD ANOTHER
    // PLACE FOR HIM…") overlapped its frame and was left in English.
    const onBubble = kept.some((k) => k.region && shareInShape(t.box, k.region, scale) > 0.3);
    if (onBubble) skipped.add(t);
  }
  for (const [i, a] of outside.entries()) {
    for (const b of outside.slice(i + 1)) {
      if (overlapShare(a.box, b.box) > 0.25) {
        // The place of a text whose letters were found is certain.
        if (!a.letters) skipped.add(a);
        if (!b.letters) skipped.add(b);
      }
    }
  }
  if (skipped.size > 0) logInfo('ocr', `Texte(s) hors bulle laissé(s) tel(s) quel(s) : placement incertain`, { textes: skipped.size });

  // Letters on a wide page are bigger, in pixels, than on a narrow one.
  const biggest = Math.max(60, W * 0.075);
  const said = new Set<string>();
  const onArt = new Set<string>();
  const lettered = kept.filter((t) => t.letters && !t.region && !skipped.has(t)).map((t) => t.letters!);
  const bubbles: Bubble[] = [];
  /** What the lettering of each of them looks like. */
  const looks: Seen[] = [];
  for (const t of kept) {
    if (skipped.has(t)) continue;
    // Moved by the reader where nothing is lettered: not put there (null, see placeText).
    if (opts.known && !t.letters && !t.block && !(t.region && withInk(t.region))) continue;
    const { f, box } = t;
    let region = t.region;
    const original = pageInCaps && region ? f.text.toLocaleUpperCase() : f.text;
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const lines = Math.max(1, f.text.split('\n').length);
    // Written from top to bottom: only scripts that can be ("I / DON'T /
    // WANT…", a word a line in a tall bubble, was taken for it).
    const vertical = CAN_BE_VERTICAL.test(f.text) && box.h > box.w * 1.6;
    // (Where their letters are, when they were found: the model's boxes are a little off.)
    const beside = region ? kept.filter((k) => k !== t && k.region === region && !skipped.has(k)) : [];
    const siblings = beside.map((k) => k.block ?? k.box);
    let ink = region ? letteringIn(region, siblings.length ? box : undefined, siblings, t.block ?? box) : null;
    // (Its own letters, when they were looked for one by one: all of them, and
    // not those of the other text of a joined bubble.)
    if (region && t.letters) {
      const all = ink && unionBox(ink, t.letters.box);
      ink = all && !siblings.some((o) => overlapShare(toPx(o), all) > 0.25) ? all : { ...t.letters.box };
    }
    // The lettering found in the "bubble" is elsewhere than the text: a light
    // background joined to another bubble was taken for this text's bubble,
    // and the translation went over that other bubble. It is lettering on
    // the artwork.
    if (region && ink && overlapShare(t.block ?? box, { x: ink.x / scale, y: ink.y / scale, w: ink.w / scale, h: ink.h / scale }) < 0.2) {
      if (opts.known && !t.letters && !t.block) continue;
      region = undefined;
      ink = null;
      // Put back on its own letters, as the other texts on the artwork.
      if (!t.letters) {
        const g = growToText(px, snapToText(px, { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale }));
        Object.assign(box, { x: g.x / scale, y: g.y / scale, w: g.w / scale, h: g.h / scale });
      }
    }
    // The letters one by one, when they are found: a whole line is taller
    // than its capitals with a comma, a "Q" or brackets in it, and the
    // translation was then lettered bigger than the other bubbles.
    let own = t.letters ?? null;
    if (region && ink && !vertical && !own) {
      const elsewhere = kept.flatMap((k) => (k !== t && (k.block || k.letters) ? [k.letters?.box ?? toPx(k.block!)] : []));
      own = findLetters(px, ink, f.text, elsewhere);
      // Only a part of the text was taken for its lettering (the other line,
      // on a shaded or toned part of the bubble, stayed in English): looked
      // for where the text was read.
      if ((!own || own.score < 0.8) && t.model) {
        const wider = findLetters(px, toPx(t.model), f.text, elsewhere);
        if (wider && wider.score > (own?.score ?? 0)) own = wider;
      }
    }
    // The shape found holds a part of the text only (the light half of a
    // shaded bubble), or has it on its very side (the white of a burst joined
    // to the outline of the letters written over its speed lines): it is no
    // shape for it.
    const aside = (b: Box, r: BubbleRegion) => Math.abs(b.y + b.h / 2 - r.y - r.h / 2) > r.h * 0.3 || Math.abs(b.x + b.w / 2 - r.x - r.w / 2) > r.w * 0.3;
    if (region && own && own.score >= 0.7 && ((own.lines.length > 1 && own.lines.some((line) => shareInShape(line, region!, 1) < 0.5)) || (siblings.length === 0 && aside(own.box, region)))) {
      region = undefined;
      ink = null;
      t.letters = own;
      Object.assign(box, toPageBox(own.box));
    }
    // A bubble (or a blank stretch of paper taken for one) with no lettering
    // at all: the model made the text up, often a line continuing the story
    // so far. It was lettered over blank paper.
    if (region && siblings.length === 0 && !t.block && !withInk(region)) {
      logInfo('ocr', 'Texte ignoré : aucune écriture à cet endroit de la page', { texte: f.text.slice(0, 40) });
      continue;
    }
    if (region && ink && !vertical) {
      // A dark bubble is measured on the negative of the page.
      const page = pageOf(region);
      // Without the bubble's tail taken with the letters.
      ink = trimStrokes(page, ink);
      // In a bubble: sized on the real letters, erased within the bubble's shape.
      const inkBox = toPageBox(ink);
      // The size of the original letters, measured on the page: the model
      // rarely says how many lines a bubble has, and a size guessed from
      // the height of the whole block lettered some bubbles twice too big.
      // Capitals are about 0.7 of the font size and the layout may go up
      // to 1.2 times this size: the translation ends up as big as the original.
      let letters = letterHeight(page, ink, region.tinted) / scale;
      const sure = own !== null && own.score >= 0.75 && !own.angle && overlapShare(own.box, ink) > 0.8;
      if (own && sure) {
        letters = own.height / scale;
        // A line the box had left out (an "I" alone at the top of a tall
        // bubble stayed above the translation).
        if (own.lines.every((line) => shareInShape(line, region!, 1) > 0.96)) {
          ink = unionBox(ink, own.box);
          // The ink may hold more than the text (the tail of the bubble, the
          // tips of its rim): the translation was written off its place. But
          // for the signs that may be missing at the ends of its lines.
          Object.assign(inkBox, toPageBox(own.whole ? placeOf(own, ink, f.text) : ink));
        }
      }
      const chars = Math.max(1, f.text.replace(/\s+/g, ' ').trim().length);
      // The bubble's rim, or a drawing, in the box: one run as tall as it.
      // Not a text on one line ("IF…"), as tall as its box (it was then
      // measured at a third of its size).
      const oneLine = letters * 0.55 * chars <= inkBox.w * 1.4;
      if (!sure && letters > inkBox.h * 0.6 && inkBox.h > 24 && !oneLine) {
        letters = letterHeightByEdges(px, ink) / scale;
        if (letters < inkBox.h * 0.12) letters = 0;
      }
      // Never bigger than the text can be in its box.
      const fitting = Math.max(8, Math.sqrt((inkBox.w * inkBox.h) / (chars * 0.6 * 1.2)));
      const fontSize = Math.max(
        8,
        Math.min(biggest, fitting * 1.3, letters > 0 ? letters / LETTERS_TO_FONT : Math.min(inkBox.h / (lines * 1.2), W * 0.03, fitting)),
      );
      const fill = region.dark ? opposite(regionFill(page, region)) : regionFill(px, region);
      const look = await lookOfText(px, inkBox, scale, fontSize, true);
      // Dark lettering is black: a watermark crossing it tinted the sample.
      if (!region.tinted && look.color) {
        const [r, g, b] = [1, 3, 5].map((k) => parseInt(look.color!.slice(k, k + 2), 16));
        if ((r * 299 + g * 587 + b * 114) / 1000 < 128) look.color = '#111111';
      }
      // A red shout stays red: the colour in the middle of the strokes of
      // the letters themselves, that no watermark tints.
      if (own && sure && Math.max(...own.color) - Math.min(...own.color) >= 90) look.color = letterColor(own.color);
      // Lettering barely different from the bubble it is written in: its
      // colour was measured against the drawing around a small bubble (grey
      // shading), the bubble's white taken for the letters, and the
      // translation was written white on white. Black or white for the
      // bubble then.
      if (look.color) {
        const lum = (hex: string) => {
          const v = parseInt(hex.slice(1), 16);
          return (((v >> 16) & 255) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114) / 1000;
        };
        if (Math.abs(lum(look.color) - lum(fill)) < 90) look.color = contrastColor(fill);
      }
      const pad = Math.max(2, fontSize * 0.5) * scale;
      let patch: string | undefined;
      let patchBox: Box | undefined;
      let art: TextLook | undefined;
      // A shaded bubble, one with a tone or lines in it, a white place of the
      // drawing taken for a bubble: only the letters are taken off, and what
      // is around them goes on under them.
      const under = own && own.score >= 0.7 ? underLetters(px, own, region, siblings.map(toPx)) : null;
      const byLetters = async () => {
        const look = await lookOfLetters(px, own!, scale, { others: lettered, bubbles: [] });
        if (look.patch) art = look;
      };
      if (under && (under.drawn > 0.05 || under.shaded > 14)) await byLetters();
      if (!art) {
        try {
          // (Not another text of the bubble, a growl left as drawn beside a line.)
          const others = own?.whole && sure ? [...asDrawn.map(toPx), ...allTexts.filter((s) => isApart(own!, s))].filter((b) => overlapShare(b, own!.box) < 0.2) : [];
          const cleaned = cleanBubble(px, region, { x: ink.x - pad, y: ink.y - pad, w: ink.w + pad * 2, h: ink.h + pad * 2 }, fill, fontSize * scale * 1.8, others);
          // Letters joined to a line drawn across the bubble are kept with it.
          if (under && lettersKept(px, own!, cleaned) > 0.06) await byLetters();
          if (!art) {
            patch = await jpegOf(pixelsToCanvas(cleaned.pixels), 0.92);
            patchBox = { x: cleaned.x / scale, y: cleaned.y / scale, w: cleaned.pixels.width / scale, h: cleaned.pixels.height / scale };
          }
        } catch {
          /* flat fill instead */
        }
      }
      if (art) ({ patch, patchBox } = art);
      let area: Box | undefined;
      const inner = innerBox(region, (inkBox.x + inkBox.w / 2) * scale, (inkBox.y + inkBox.h / 2) * scale, inkBox.h * scale);
      if (inner.w > 0) area = { x: inner.x / scale, y: inner.y / scale, w: inner.w / scale, h: inner.h / scale };
      if (area) {
        // The translation stays around the place of the original lettering,
        // with room to grow: the widest area found in the bubble reached
        // past a grainy rim, and the text ran out of the bubble.
        const roomW = inkBox.w * 1.5 + fontSize * 2;
        const roomH = inkBox.h * 1.8 + fontSize * 1.6;
        const mx = inkBox.x + inkBox.w / 2;
        const my = inkBox.y + inkBox.h / 2;
        const x0 = Math.max(area.x, mx - roomW / 2);
        const y0 = Math.max(area.y, my - roomH / 2);
        const x1 = Math.min(area.x + area.w, mx + roomW / 2);
        const y1 = Math.min(area.y + area.h, my + roomH / 2);
        area = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }
      // Its own lobe of a joined shape: not past half way to another text.
      for (const o of siblings) if (area) area = awayFrom(area, inkBox, o);
      if (area && area.w * area.h < inkBox.w * inkBox.h * 0.6) area = undefined;
      // The bubble's own shape, within its lobe of a joined shape.
      let shape = bubbleShape(region, scale, siblings, Math.max(2, fontSize * 0.35), page, inkBox);
      if (shape?.rim && region.dark) shape.rim = opposite(shape.rim);
      if (shape && own && sure) shape = holding(shape, own.lines.map(toPageBox), own.height / scale);
      const id = uid();
      const seen = own && own.score >= 0.65 && overlapShare(own.box, ink) > 0.6 ? lookAt(px, own, f.text) : undefined;
      looks.push({ id, look: seen, inside: true });
      // (A thought in small letters on a page of capitals keeps them.)
      const small = seen?.faces !== undefined && !seen.caps;
      bubbles.push({
        id,
        ...inkBox,
        area,
        shape,
        original: small ? f.text : original,
        translation: f.translation,
        ...voiceOf(f),
        vertical,
        fontSize,
        fill,
        color: look.color,
        outline: art?.outline || undefined,
        outlineColor: art?.outline ? art.outlineColor : undefined,
        outlineWidth: art?.outline ? art.outlineWidth : undefined,
        glow: art?.outline ? art.glow : undefined,
        slant: (own && sure && own.slant) || undefined,
        patch,
        patchBox,
        caps: (small ? false : pageInCaps || seen?.caps) || undefined,
      });
      continue;
    }
    let area: Box | undefined;
    if (region) {
      const inner = innerBox(region, cx * scale, cy * scale, box.h * scale);
      if (inner.w > 0) area = { x: inner.x / scale, y: inner.y / scale, w: inner.w / scale, h: inner.h / scale };
      if (area && area.w * area.h < box.w * box.h * 0.6) area = undefined;
    }
    // The size of the original letters, measured on the page when they can
    // be (a model's box says nothing of the number of lines: a three-line
    // text was lettered twice too big over the drawing); else from the box,
    // whose lines are ~1.2× the letters.
    const scaledBox = { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale };
    const art = region ? undefined : t.letters;
    let measured = vertical ? 0 : letterHeight(px, scaledBox) / scale;
    // Over the artwork, or with a bubble's rim in the box, every row holds
    // dark pixels: one run as tall as the box, not a letter. The lines are
    // then told apart by their letter edges.
    const charsHere = Math.max(1, f.text.replace(/\s+/g, ' ').trim().length);
    if (measured > box.h * 0.6 && box.h > 24 && measured * 0.55 * charsHere > box.w * 1.4) {
      measured = letterHeightByEdges(px, scaledBox) / scale;
      // Slanted lines overlap rows: bits of letters, not lines.
      if (measured < box.h * 0.12) measured = 0;
    }
    // The text must fit in its box: letters about 0.6 of their size wide,
    // lines 1.2 of it apart.
    const chars = Math.max(1, f.text.replace(/\s+/g, ' ').trim().length);
    const fitting = Math.sqrt((box.w * box.h) / (chars * 0.6 * 1.2));
    const fontSize = art
      ? Math.max(8, Math.min(W * 0.25, art.height / scale / LETTERS_TO_FONT))
      : measured > 0
        ? Math.max(8, Math.min(biggest, measured / LETTERS_TO_FONT, Math.max(10, fitting * 1.3)))
        : Math.max(10, Math.min(biggest, (vertical ? box.w : box.h) / (lines * 1.2), fitting));
    // Lettering drawn on the artwork keeps its style: the tilt and the slant
    // of its lines (a shout written aslant, italic handwriting), and the
    // colours of its letters and of their outline.
    const scaled = { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale };
    const rotation = art ? art.angle : area || vertical ? 0 : boxSkew(px, scaled);
    const slant = area || vertical ? 0 : art ? art.slant : boxSlant(px, scaled, rotation);
    // On plain paper (a bubble open on one side, a line on the white between
    // panels): erased with the paper's colour, which leaves nothing behind.
    // (Not under letters drawn over lines or a tone, whose outline alone is of
    // the paper's colour: speed lines were wiped out with a shout.)
    const drawnOn = art !== undefined && underLetters(px, art).drawn > 0.05;
    const paperFill = !area && !vertical && !rotation && !drawnOn ? plainPaper(px, scaled, fontSize * scale) : null;
    const paper = paperFill !== null;
    // The paper's room around the letters (the inside of a bubble that was
    // not found), row by row and a little in from its edges: the
    // translation follows it as it would a bubble's shape.
    let paperRows: Bubble['shape'];
    if (paperFill) {
      const room = paperShape(px, scaled, paperFill, Math.max(scaled.w * 0.4, scaled.h * 0.4, art ? fontSize * scale * 2 : 0));
      const inset = Math.max(2, fontSize * 0.35);
      if (room) {
        const x = room.spans.flatMap(([l, r]) => [Math.round(l / scale + inset), Math.round(r / scale - inset)]);
        const widest = Math.max(...room.spans.map(([l, r]) => r - l)) / scale;
        if (widest > box.w * 0.9) paperRows = { y: room.y / scale, step: room.step / scale, x, inset };
        if (paperRows && art && !art.angle && art.score >= 0.75) paperRows = holding(paperRows, art.lines.map(toPageBox), art.height / scale);
      }
    }
    // Lettering on the artwork: the whole letters the box cuts, and those
    // right beside them, are taken off (the first "O" and the dots of a
    // tilted "OWW, MY BACK…" stayed beside the translation).
    if (!paperFill && !area && !vertical && !art) {
      const g = growToLetters(px, scaled, fontSize * LETTERS_TO_FONT * scale);
      Object.assign(box, { x: g.x / scale, y: g.y / scale, w: g.w / scale, h: g.h / scale });
    }
    // The style of the letters (white letters outlined in black on a grey
    // wall…) is read as on any artwork: on paper it came out plain black.
    const look = await (art ? lookOfLetters(px, art, scale, paperFill ? null : { others: lettered, bubbles: [...regions, ...shaped] }) : lookOfText(px, box, scale, fontSize, Boolean(area), rotation));
    if (paperFill) {
      // Erased like the inside of a bubble: the letters and their soft
      // edges take the paper's colour, a bubble's outline crossing the box stays.
      try {
        const pad = Math.max(3, fontSize * scale * 0.3);
        const hex = '#' + paperFill.map((v) => v.toString(16).padStart(2, '0')).join('');
        // On paper the ends of the longest lines may stick out of the box
        // (the "T" and "G" of "THOUGHT OF TOUCHING" stayed beside the French).
        const g = art ? scaled : growToText(px, scaled, true);
        const x0 = Math.min(scaled.x, g.x) - pad;
        const y0 = Math.min(scaled.y, g.y) - pad;
        const x1 = Math.max(scaled.x + scaled.w, g.x + g.w) + pad;
        const y1 = Math.max(scaled.y + scaled.h, g.y + g.h) + pad;
        const cleaned = cleanPaper(px, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, hex, fontSize * scale * 1.8);
        look.patch = await jpegOf(pixelsToCanvas(cleaned.pixels), 0.92);
        look.patchBox = { x: cleaned.x / scale, y: cleaned.y / scale, w: cleaned.pixels.width / scale, h: cleaned.pixels.height / scale };
        look.fill = hex;
      } catch {
        /* the flat fill instead */
      }
    }
    // No lettering could be taken off the artwork there: the model placed
    // its box where there is no text. Nothing is lettered over the drawing.
    if (!region && !look.patch && !look.covered && !paper) {
      logInfo('ocr', 'Texte hors bulle ignoré : aucun lettrage à cet endroit', { texte: f.text.slice(0, 40) });
      continue;
    }
    const id = uid();
    const seen = art ? lookAt(px, art, f.text) : undefined;
    looks.push({ id, look: seen, inside: paper });
    if (art && isSaid(f)) said.add(id);
    if (art && !paperRows) onArt.add(id);
    bubbles.push({
      id,
      ...box,
      area,
      original,
      translation: f.translation,
      ...voiceOf(f),
      vertical,
      fontSize,
      shape: paperRows,
      fill: look.fill,
      outline: look.outline || undefined,
      color: look.color,
      outlineColor: look.outline ? look.outlineColor : undefined,
      outlineWidth: look.outline ? look.outlineWidth : undefined,
      glow: look.outline ? look.glow : undefined,
      align: art && !rotation ? alignOfLines(art.lines) : undefined,
      rotation: rotation || undefined,
      slant: slant || undefined,
      caps: seen?.faces && seen.caps ? true : undefined,
      // With room around it, the French may take more than the English did
      // (also in a bubble whose inside was not found: "T'ES COMPLÈTEMENT
      // TARÉE" was written tiny in the box of three short English lines).
      roomy: (!region || !area) && plainAround(px, scaled) ? true : undefined,
      patch: look.patch,
      patchBox: look.patchBox,
    });
  }
  const letterings = settle(looks, opts.faces, scale);
  for (const b of bubbles) {
    const own = letterings.get(b.id);
    b.lettering = own?.lettering;
    b.slant ??= own?.slant;
  }
  const notFree = [...regions.map(toPageBox), ...(opts.others ?? [])];
  if (opts.known) return withRoom(bubbles, onArt, notFree, W, H);
  return evenCutText(withRoom(withoutDrawnShouts(bubbles, H, said), onArt, notFree, W, H), H);
}

/**
 * The passages to read again: blocks of lettering the model left out, those
 * close to each other in one passage no taller than `tall`. The ones in
 * bubbles (`sure`) first, then those lettered on the drawing.
 */
export function stripsOf(sure: Box[], maybe: Box[], tall: number): Box[][] {
  const all = [...sure.map((b) => ({ b, sure: true })), ...maybe.map((b) => ({ b, sure: false }))].sort((p, q) => p.b.y - q.b.y);
  const strips: { blocks: Box[]; sure: boolean }[] = [];
  for (const { b, sure: certain } of all) {
    const last = strips[strips.length - 1];
    if (last && b.y + b.h <= last.blocks[0].y + tall) {
      last.blocks.push(b);
      last.sure ||= certain;
    } else strips.push({ blocks: [b], sure: certain });
  }
  return strips.sort((p, q) => Number(q.sure) - Number(p.sure)).map((s) => s.blocks);
}

/**
 * The room of a bubble made to hold the lines of the original where they are,
 * with the air the layout leaves around a text: what was written there fits.
 * (The spikes of a shout came between them, and "They broke the / sound
 * barrier?!" was set on three lines.)
 */
export function holding(shape: NonNullable<Bubble['shape']>, lines: Box[], letter: number): NonNullable<Bubble['shape']> {
  const [aside, above] = [letter * 0.42, letter * 0.75];
  const { step } = shape;
  const rows: [number, number][] = [];
  for (let i = 0; i < shape.x.length; i += 2) rows.push([shape.x[i], shape.x[i + 1]]);
  let { y } = shape;
  const top = Math.min(...lines.map((l) => l.y)) - above;
  const foot = Math.max(...lines.map((l) => l.y + l.h)) + above;
  while (y > top && y - step >= 0) {
    rows.unshift([0, -1]);
    y -= step;
  }
  while (y + (rows.length - 1) * step < foot) rows.push([0, -1]);
  const x = rows.flatMap(([l, r], i) => {
    const at = y + i * step;
    for (const line of lines) {
      // (Its place goes half way to the line above and the one below.)
      const near = (o: Box) => Math.max(o.y - at, at - o.y - o.h, 0);
      if (near(line) > above || lines.some((o) => near(o) < near(line))) continue;
      const [from, to] = [Math.round(line.x - aside), Math.round(line.x + line.w + aside)];
      [l, r] = r < l ? [from, to] : [Math.min(l, from), Math.max(r, to)];
    }
    return [l, r];
  });
  return { ...shape, y, x };
}

/** Whether a text the network sees is another one than the letters found: of another size, or more than a line away. */
const isApart = (l: Letters, s: SeenText): boolean =>
  Math.max(s.letter, l.height) > Math.min(s.letter, l.height) * 1.35 || Math.max(s.y - l.box.y - l.box.h, l.box.y - s.y - s.h, s.x - l.box.x - l.box.w, l.box.x - s.x - s.w) > l.height * 2;

/**
 * The place of a text whose letters were all found, `ink` being all that is
 * drawn there: theirs, but for the small signs that may have been left out on
 * their sides (a row of dots takes more room there than a quote).
 */
export function placeOf(l: Pick<Letters, 'box' | 'height'>, ink: Box, text: string): Box {
  const across = (dots: RegExp) => l.height * (dots.test(text) ? 1.6 : 0.5);
  const down = l.height * 0.35;
  const side = (own: number, all: number, most: number) => (Math.abs(own - all) <= most ? all : own);
  const x = side(l.box.x, ink.x, across(/^\s*(?:…|\.\.|[-–—~])/m));
  const y = side(l.box.y, ink.y, down);
  return { x, y, w: side(l.box.x + l.box.w, ink.x + ink.w, across(/(?:…|\.\.|[-–—~])\s*$/m)) - x, h: side(l.box.y + l.box.h, ink.y + ink.h, down) - y };
}

const luminanceOf = (c: readonly number[]) => (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000;

const unionBox = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** Scripts that may be written from top to bottom. */
const CAN_BE_VERTICAL = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Mongolian}]/u;

/** Letters stretched as in a drawn sound ("HAAAA", "KRRRSH"). */
const isStretched = (text: string) => /(\p{L})\1\1/iu.test(text);

/** A text someone says, thinks or reads, by what the model told of it: not a sound drawn on the artwork. */
function isSaid(f: { text: string; kind?: Bubble['kind']; sfx?: boolean }): boolean {
  if (f.sfx || isSoundEffect(f.text)) return false;
  return holdsSpokenWord(f.text) || (f.kind !== undefined && !isStretched(f.text) && !/\p{L}-\p{L}/u.test(f.text));
}

/**
 * Whether a cry or a shouted word outside any bubble ("HUH?", "RUN!!") is
 * lettered as a text rather than drawn as a sound effect: its letters not
 * stretched, about upright, and no bigger than a shout. A mere cry ("AH!",
 * "UGH") is drawn as an effect as soon as it is bigger than the dialogue.
 */
export function isLetteredCry(f: { text: string; kind?: Bubble['kind']; sfx?: boolean }, l: Pick<Letters, 'height' | 'angle' | 'score'>, usual: number): boolean {
  if (f.sfx || isStretched(f.text) || l.score < 0.65 || Math.abs(l.angle) > 25) return false;
  return l.height <= usual * (isDrawnEffect(f.text, false) ? 1.35 : 2.8);
}

/** Lines all starting (or all ending) at the same place: a list, a sign, a letter. */
export function alignOfLines(lines: Box[]): 'left' | 'right' | undefined {
  if (lines.length < 2) return undefined;
  const width = Math.max(...lines.map((l) => l.x + l.w)) - Math.min(...lines.map((l) => l.x));
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  const left = spread(lines.map((l) => l.x));
  const right = spread(lines.map((l) => l.x + l.w));
  if (left < width * 0.05 && right > width * 0.18) return 'left';
  if (right < width * 0.05 && left > width * 0.18) return 'right';
  return undefined;
}

/**
 * How the letters found on the artwork look, and the artwork without them.
 * Letters with no outline of their own get one where the drawing under the
 * translation is nearly of their colour.
 */
async function lookOfLetters(px: Pixels, l: Letters, scale: number, erase: { others: Letters[]; bubbles: BubbleRegion[] } | null): Promise<TextLook> {
  const color = letterColor(l.color);
  const look: TextLook = { fill: '#808080', outline: false, color };
  if (l.outline) {
    look.outline = true;
    look.outlineColor = letterColor(l.outline.color);
    // The outline of capitals 0.7 of the size of the letters tall.
    look.outlineWidth = Math.round(Math.max(0.06, Math.min(0.24, (l.outline.width / l.height) * 0.7)) * 100) / 100;
    if (l.outline.glow) look.glow = Math.round(Math.max(0.15, Math.min(0.6, (l.outline.glow / l.height) * 0.7)) * 100) / 100;
  }
  if (!erase) return look;
  let best = eraseLetters(px, l, erase);
  if (!best) return look;
  // Bits of the letters still there (a wide glow, a second outline): a little
  // further around them, if that takes them off.
  const left = (e: NonNullable<typeof best>) => lettersLeft(px, e.pixels, { x: e.x, y: e.y, w: e.pixels.width, h: e.pixels.height }, l.box, l.height * 1.4);
  const first = left(best);
  if (first > 0.35) {
    const more = eraseLetters(px, l, { ...erase, more: Math.max(2, Math.round(l.height * 0.12)) });
    if (more && left(more) < first * 0.65) best = more;
  }
  const { pixels, x, y } = best;
  // What is now under the translation: its colour, and whether the letters stand out on it.
  const sum = [0, 0, 0];
  let n = 0;
  let close = 0;
  const x0 = Math.max(0, Math.round(l.box.x - x));
  const y0 = Math.max(0, Math.round(l.box.y - y));
  const x1 = Math.min(pixels.width, Math.round(l.box.x + l.box.w - x));
  const y1 = Math.min(pixels.height, Math.round(l.box.y + l.box.h - y));
  for (let r = y0; r < y1; r++)
    for (let c = x0; c < x1; c++) {
      const i = (r * pixels.width + c) * 4;
      let off = 0;
      for (let k = 0; k < 3; k++) {
        sum[k] += pixels.data[i + k];
        off += Math.abs(pixels.data[i + k] - l.color[k]);
      }
      n++;
      if (off < 170) close++;
    }
  if (n > 0) look.fill = toHex(sum.map((v) => v / n));
  if (!look.outline && close > n * 0.1) {
    look.outline = true;
    look.outlineColor = luminanceOf(l.color) > 128 ? '#111111' : '#ffffff';
    look.outlineWidth = 0.08;
  }
  look.patch = await jpegOf(pixelsToCanvas(pixels), 0.92);
  look.patchBox = { x: x / scale, y: y / scale, w: pixels.width / scale, h: pixels.height / scale };
  return look;
}

/**
 * The room free around the texts lettered on the artwork (`which`): French
 * runs longer than English, and with nothing but the place of the English
 * letters it was written smaller than them. Up to the page's sides, the
 * bubbles and the other texts.
 */
export function withRoom(bubbles: Bubble[], which: ReadonlySet<string>, regions: Box[], W: number, H: number): Bubble[] {
  return bubbles.map((b) => {
    if (!which.has(b.id)) return b;
    const size = b.fontSize ?? 22;
    const mx = Math.max(b.w * 0.3, size * 1.5);
    const my = Math.max(b.h * 0.45, size * 1.4);
    const edge = W * 0.015;
    let x0 = Math.min(b.x, Math.max(edge, b.x - mx));
    let x1 = Math.max(b.x + b.w, Math.min(W - edge, b.x + b.w + mx));
    let y0 = Math.min(b.y, Math.max(edge, b.y - my));
    let y1 = Math.max(b.y + b.h, Math.min(H - edge, b.y + b.h + my));
    const others = [...bubbles.filter((o) => o !== b).map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h })), ...regions];
    const gap = size * 0.3;
    for (const o of others) {
      if (o.x >= x1 || o.x + o.w <= x0 || o.y >= y1 || o.y + o.h <= y0) continue;
      // Cut on the side it lies on, where that takes the least room.
      const cuts: { keep: number; cut: () => void }[] = [];
      if (o.x >= b.x + b.w - gap) cuts.push({ keep: (Math.max(b.x + b.w, o.x - gap) - x0) * (y1 - y0), cut: () => (x1 = Math.max(b.x + b.w, o.x - gap)) });
      if (o.x + o.w <= b.x + gap) cuts.push({ keep: (x1 - Math.min(b.x, o.x + o.w + gap)) * (y1 - y0), cut: () => (x0 = Math.min(b.x, o.x + o.w + gap)) });
      if (o.y >= b.y + b.h - gap) cuts.push({ keep: (Math.max(b.y + b.h, o.y - gap) - y0) * (x1 - x0), cut: () => (y1 = Math.max(b.y + b.h, o.y - gap)) });
      if (o.y + o.h <= b.y + gap) cuts.push({ keep: (y1 - Math.min(b.y, o.y + o.h + gap)) * (x1 - x0), cut: () => (y0 = Math.min(b.y, o.y + o.h + gap)) });
      cuts.sort((p, q) => q.keep - p.keep)[0]?.cut();
    }
    return { ...b, room: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
  });
}

/**
 * One or two words lettered on the artwork in letters far bigger than the
 * page's dialogue: a drawn sound effect the model translated anyway
 * ("DU-DOOM" became "BOUM-BOUM" on a grey card). Left as drawn.
 */
export function withoutDrawnShouts(bubbles: Bubble[], H: number, said?: ReadonlySet<string>): Bubble[] {
  const usual = usualFontSize(bubbles.filter((b) => b.area || b.shape), H);
  return bubbles.filter((b) => {
    if (b.area || b.shape || !b.fontSize) return true;
    // Said by someone (its letters found, not a sound): a shout may be big,
    // and one in plain words ("LOOK OUT!") as big as it likes.
    if (said?.has(b.id)) return !(usual && b.fontSize > usual * (holdsSpokenWord(b.original) ? 8 : 3));
    const words = b.original.replace(/[-‐–—~]+/g, '').trim().split(/\s+/).filter((w) => /\p{L}/u.test(w));
    if (words.length > 2) return true;
    if (isSoundEffect(b.original.replace(/[-‐–—~]+/g, ' '))) return false;
    return !(usual && b.fontSize > usual * 1.6);
  });
}

/**
 * What is nearer to `own` than to any of the `others` on the row `y` of a
 * white shape they share, between `from` and `to`; null when nothing is.
 */
export function ownPart(y: number, from: number, to: number, own: Box, others: Box[]): [number, number] | null {
  const far = (b: Box, x: number) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));
  const mine = (x: number) => others.every((o) => far(own, x) <= far(o, x));
  let l = Math.min(Math.max(own.x + own.w / 2, from), to);
  if (!mine(l)) return null;
  let r = l;
  while (l > from && mine(l - 1)) l--;
  while (r < to && mine(r + 1)) r++;
  return [l, r];
}

/**
 * The inside of a bubble row by row, in page pixels, `inset` pixels in from
 * its rim; of a shape shared with `others` (two bubbles drawn joined), the
 * part around its own lettering `ink`. Undefined for a shape too small to say
 * anything.
 */
export function bubbleShape(region: BubbleRegion, scale: number, others: Box[], inset: number, px?: Pixels, ink?: Box): Bubble['shape'] {
  const step = Math.max(1, Math.round(region.h / 48));
  const rows: [number, number][] = [];
  let first = -1;
  for (let r = 0; r < region.h; r += step) {
    const y = (region.y + r) / scale;
    // The narrowest of the rows this one stands for: the spikes of a shouted
    // bubble's rim point inward between the rows kept, and the lines of the
    // translation ran onto their tips.
    let minX = region.spans[r * 2];
    let maxX = region.spans[r * 2 + 1];
    for (let rr = Math.max(0, r - Math.floor(step / 2)); rr <= Math.min(region.h - 1, r + Math.ceil(step / 2)); rr++) {
      const a = region.spans[rr * 2];
      const b = region.spans[rr * 2 + 1];
      if (a < 0 || minX < 0) continue;
      minX = Math.max(minX, a);
      maxX = Math.min(maxX, b);
    }
    if (maxX < minX) minX = -1;
    const inBand = y >= region.y / scale + inset * 0.6 && y <= (region.y + region.h) / scale - inset * 0.6;
    let left = minX / scale + inset;
    let right = maxX / scale - inset;
    // Drawing inside the bubble's white beside the text (a sound effect
    // whose white letters join the bubble's): the room stops at its first
    // dark line, scanned outward from the text.
    if (px && ink && minX >= 0) {
      const py = region.y + r;
      const dark = (x: number) => {
        const i = (py * px.width + x) * 4;
        return px.data[i] * 0.299 + px.data[i + 1] * 0.587 + px.data[i + 2] * 0.114 < 100;
      };
      // Rows of the text: from a little outside its letters (started on its
      // edge, the "I" of "IF…" was taken for a line of the drawing and the
      // bubble's room cut in half).
      const inkRows = y >= ink.y - inset && y <= ink.y + ink.h + inset;
      const margin = Math.max(4, inset);
      const from0 = Math.round((inkRows ? ink.x - margin : ink.x + ink.w / 2) * scale);
      const from1 = Math.round((inkRows ? ink.x + ink.w + margin : ink.x + ink.w / 2) * scale);
      for (let x = Math.max(minX, from1); x <= maxX; x++) {
        if (dark(x)) {
          right = Math.min(right, x / scale - inset);
          break;
        }
      }
      for (let x = Math.min(maxX, from0); x >= minX; x--) {
        if (dark(x)) {
          left = Math.max(left, x / scale + inset);
          break;
        }
      }
    }
    if (ink && others.length > 0 && minX >= 0 && right > left) {
      const part = ownPart(y, left, right, ink, others);
      if (!part) right = left - 1;
      else {
        // (A little in from the limit between the two, as from a rim.)
        if (part[0] > left + 1) left = part[0] + inset / 2;
        if (part[1] < right - 1) right = part[1] - inset / 2;
      }
    }
    if (minX < 0 || !inBand || right - left < inset) {
      if (first >= 0) rows.push([0, -1]);
      continue;
    }
    if (first < 0) first = r;
    rows.push([Math.round(left), Math.round(right)]);
  }
  // Rows past the last usable one are not kept.
  while (rows.length && rows[rows.length - 1][1] < rows[rows.length - 1][0]) rows.pop();
  if (first < 0 || rows.length < 3) return undefined;
  // The colour of the rim: the darkest pixel just past the interior, row by row.
  let rim: string | undefined;
  if (px) {
    const lums: [number, number, number, number][] = [];
    for (let r = 0; r < region.h; r += step) {
      const maxX = region.spans[r * 2 + 1];
      if (maxX < 0) continue;
      let best: [number, number, number, number] | null = null;
      for (let x = maxX + 1; x <= Math.min(px.width - 1, maxX + 5); x++) {
        const i = ((region.y + r) * px.width + x) * 4;
        const l = px.data[i] * 0.299 + px.data[i + 1] * 0.587 + px.data[i + 2] * 0.114;
        if (!best || l < best[0]) best = [l, px.data[i], px.data[i + 1], px.data[i + 2]];
      }
      if (best) lums.push(best);
    }
    // Among the darkest of the rim (a thin outline blends with the paper
    // around it: the median came out brown on a beige wall).
    lums.sort((a, b) => a[0] - b[0]);
    const m = lums[Math.floor(lums.length / 5)];
    if (m && m[0] < 140) rim = '#' + m.slice(1).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  }
  const whole = others.length === 0;
  // The top and bottom of the bubble's body: rows at least a third as wide
  // as its widest one (not the tip of its tail).
  let widest = 0;
  for (let r = 0; r < region.h; r++) if (region.spans[r * 2] >= 0) widest = Math.max(widest, region.spans[r * 2 + 1] - region.spans[r * 2]);
  const inBody = (r: number) => region.spans[r * 2] >= 0 && region.spans[r * 2 + 1] - region.spans[r * 2] >= widest / 3;
  let r0 = 0;
  while (r0 < region.h - 1 && !inBody(r0)) r0++;
  let r1 = region.h - 1;
  while (r1 > r0 && !inBody(r1)) r1--;
  const body: number[] = [];
  let last: [number, number] | null = null;
  for (let r = r0; r <= r1; r += step) {
    if (body.length >= 400) break;
    const row: [number, number] | null = region.spans[r * 2] >= 0 ? [region.spans[r * 2], region.spans[r * 2 + 1]] : last;
    if (!row) continue;
    last = row;
    body.push(Math.round(row[0] / scale), Math.round(row[1] / scale));
  }
  return { y: Math.round((region.y + first) / scale), step: step / scale, x: rows.flat(), inset, rim, whole, body, bodyY: Math.round((region.y + r0) / scale) };
}

/** The speaker fields a bubble keeps (only those the model gave). */
function voiceOf(f: { speaker?: string; gender?: 'male' | 'female'; kind?: Bubble['kind'] }): Pick<Bubble, 'speaker' | 'gender' | 'kind'> {
  const out: Pick<Bubble, 'speaker' | 'gender' | 'kind'> = {};
  if (f.speaker) out.speaker = f.speaker;
  if (f.gender) out.gender = f.gender;
  if (f.kind) out.kind = f.kind;
  return out;
}

/** Median lettering size of the texts not cut by the page edge (undefined if none). */
function usualFontSize(bubbles: Bubble[], H: number): number | undefined {
  const sizes = bubbles
    .filter((b) => b.y > H * 0.01 && b.y + b.h < H * 0.99 && b.fontSize)
    .map((b) => b.fontSize!)
    .sort((a, b) => a - b);
  return sizes.length ? sizes[Math.floor(sizes.length / 2)] : undefined;
}

/**
 * A line cut by the page edge measures half its height: its translation
 * came out in tiny letters. Such texts take the usual size of the page.
 */
export function evenCutText(bubbles: Bubble[], H: number): Bubble[] {
  const usual = usualFontSize(bubbles, H);
  if (!usual) return bubbles;
  return bubbles.map((b) => {
    const cut = b.y <= H * 0.01 || b.y + b.h >= H * 0.99;
    return cut && b.fontSize && b.fontSize < usual * 0.75 ? { ...b, fontSize: usual } : b;
  });
}

/**
 * Cuts a text in two at the sentence end ("…", ".", "!", "?") closest to
 * `share` of its length. Null when there is no sentence end to cut at.
 */
export function splitAtSentence(text: string, share: number): [string, string] | null {
  const t = text.replace(/\s+/g, ' ').trim();
  const target = t.length * share;
  let best = -1;
  let bestD = Infinity;
  for (const m of t.matchAll(/[.!?…»"]+\s+(?=\S)/g)) {
    const at = (m.index ?? 0) + m[0].length;
    const d = Math.abs(at - target);
    if (d < bestD && at > t.length * 0.15 && at < t.length * 0.85) {
      bestD = d;
      best = at;
    }
  }
  if (best < 0) return null;
  return [t.slice(0, best).trim(), t.slice(best).trim()];
}

/** Words a sentence pauses before, in the languages read and written most. */
const LINKS = new Set(
  ('that and but or because if when while so who which to for with than as i you we he she they ' +
    'que qu et mais ou car parce si quand comme qui dont où pour avec sans dans sur alors donc je tu il elle on nous vous ils elles').split(' '),
);

/**
 * Cuts a text in two at about `share` of its length: at the end of a
 * sentence near it, else where the sentence pauses (a comma, before "and" or
 * "que"), else between two words. Null for a single word.
 */
export function cutInTwo(text: string, share: number): [string, string] | null {
  const t = text.replace(/\s+/g, ' ').trim();
  const sentence = splitAtSentence(t, share);
  if (sentence && Math.abs(sentence[0].length / t.length - share) <= 0.22) return sentence;
  let best = -1;
  let least = Infinity;
  for (const m of t.matchAll(/\s+(?=[^\s!?:;»%])/g)) {
    const at = m.index + m[0].length;
    if (at < t.length * 0.12 || at > t.length * 0.88) continue;
    const next = /^\p{L}+/u.exec(t.slice(at))?.[0].toLocaleLowerCase() ?? '';
    const pause = /[,;:…]$/u.test(t.slice(0, m.index)) ? 0.12 : LINKS.has(next) ? 0.08 : 0;
    const cost = Math.abs(at / t.length - share) - pause;
    if (cost < least) {
      least = cost;
      best = at;
    }
  }
  return best < 0 ? sentence : [t.slice(0, best).trim(), t.slice(best).trim()];
}

/** Share of a box (page pixels) lying inside a bubble's own shape (its rows, not its frame). */
export function shareInShape(box: Box, r: BubbleRegion, scale: number): number {
  const y0 = Math.max(0, Math.floor(box.y * scale) - r.y);
  const y1 = Math.min(r.h, Math.ceil((box.y + box.h) * scale) - r.y);
  const bx0 = box.x * scale;
  const bx1 = (box.x + box.w) * scale;
  let inside = 0;
  for (let row = y0; row < y1; row++) {
    const a = r.spans[row * 2];
    const b = r.spans[row * 2 + 1];
    if (a < 0) continue;
    inside += Math.max(0, Math.min(b, bx1) - Math.max(a, bx0));
  }
  const area = box.w * scale * box.h * scale;
  return area > 0 ? inside / area : 0;
}
const goesBelow = (px: Pixels) => detectAllBubbles(px).filter((r) => r.y + r.h >= px.height - 2 && r.h < px.height * 0.95);

/** Bubbles joined across a page break: their two halves, each where it is drawn, and the place of the upper ones. */
export interface Joined {
  upper: Bubble[];
  lower: Bubble[];
  zones: Box[];
}

/** Whether a bubble goes on past the end of a page. */
export function cutAtEnd(image: DecodedImage): boolean {
  const h = Math.min(image.height, Math.round(image.width * BREAK_LOOK));
  return goesBelow(bitmapPixels(image, 1, { x: 0, y: image.height - h, w: image.width, h })).length > 0;
}

/**
 * A speech bubble cut by the page break (top half at the bottom of a page, the
 * rest at the top of the next one) was read as two pieces and only one got
 * translated. Both halves are read and translated as one bubble, and the
 * translation is lettered across the break: the same text block is placed on
 * both pages, each showing its part. `image` is the end of one page and the
 * start of the next, which meet at the row `at`; `first`: how tall the first
 * one is, and the texts read on it. `zones`: where the bubbles joined are.
 */
export async function joinCut(image: DecodedImage, chapter: ChapterOf, signal: AbortSignal, at: number, first: { height: number; bubbles: Bubble[] }, context?: string): Promise<Joined> {
  const W = image.width;
  const bottomPx = bitmapPixels(image, 1, { x: 0, y: 0, w: W, h: at });
  const topPx = bitmapPixels(image, 1, { x: 0, y: at, w: W, h: image.height - at });
  const starts = detectAllBubbles(topPx).filter((r) => r.y <= 1 && r.h < topPx.height * 0.95);
  const upper: Bubble[] = [];
  const lower: Bubble[] = [];
  const zones: Box[] = [];
  // Each half is joined once: two pieces of this page matched with the same
  // half on the next one lettered two translations on top of each other.
  const used = new Set<(typeof starts)[number]>();
  for (const a of goesBelow(bottomPx)) {
    // Same bubble: its two halves line up across the break.
    const b = starts.find((r) => {
      if (used.has(r)) return false;
      const overlap = Math.min(a.x + a.w, r.x + r.w) - Math.max(a.x, r.x);
      return overlap > Math.min(a.w, r.w) * 0.6;
    });
    if (!b) continue;
    used.add(b);
    const margin = 12;
    const from = Math.max(0, a.y - margin);
    const tall = Math.min(image.height, at + b.y + b.h + margin) - from;
    const k = Math.min(1, VISION_MAX_SIDE / Math.max(W, tall));
    const canvas = createCanvas(W * k, tall * k);
    const c = context2d(canvas);
    c.imageSmoothingQuality = 'high';
    drawPart(c, image, { x: 0, y: from, w: W, h: tall }, { x: 0, y: 0, w: canvas.width, h: canvas.height });
    const sent = { image: await jpegOf(canvas, 0.88), width: canvas.width, height: canvas.height };
    canvas.width = canvas.height = 0;
    const answer = await withRetries(() => app().askImage(sent, chapter, signal, context), signal);
    const items = answer.bubbles.filter((f) => f.translation.trim() && !sameText(f.text, f.translation) && !isSoundEffect(f.text) && !isWatermark(f.text));
    if (items.length === 0) continue;
    const original = items.map((f) => f.text).join(' ');
    const translation = items.map((f) => f.translation).join(' ');

    // The whole bubble, from its top on this page to its end on the next one.
    const top = a.y;
    const bottom = at + b.y + b.h;
    const left = Math.max(a.x, b.x);
    const right = Math.min(a.x + a.w, b.x + b.w);
    const padX = (right - left) * 0.12;
    const padY = (bottom - top) * 0.1;
    const area: Box = { x: left + padX, y: top + padY, w: right - left - padX * 2, h: bottom - top - padY * 2 };
    const fill = regionFill(bottomPx, a);
    // Letters measured on both halves; a line cut by the break measures
    // only its top or bottom: then the usual size of the page is taken.
    const upperInk = maskedCrop(bottomPx, a).ink;
    const lowerInk = maskedCrop(topPx, b).ink;
    const letters = Math.max(upperInk ? letterHeight(bottomPx, upperInk, a.tinted) : 0, lowerInk ? letterHeight(topPx, lowerInk, b.tinted) : 0);
    const lineCut = (upperInk && upperInk.y + upperInk.h >= at - 3) || (lowerInk && lowerInk.y <= 2);
    const usual = usualFontSize(first.bubbles, first.height);
    let fontSize = letters > 0 ? Math.max(8, Math.min(60, letters / LETTERS_TO_FONT)) : (usual ?? W * 0.026);
    if (usual && (lineCut || fontSize < usual * 0.6)) fontSize = Math.max(fontSize, usual);
    // Lettered like the others of the page, in their size when it is about theirs.
    const like = usualLettering(first.bubbles);
    const lettering = like && { ...like, cap: usual && Math.abs(Math.log(fontSize / usual)) < 0.2 ? like.cap : undefined };
    const half = async (px: Pixels, r: typeof a, dy: number): Promise<Pick<Bubble, 'x' | 'y' | 'w' | 'h' | 'patch' | 'patchBox'>> => {
      const ink = maskedCrop(px, r).ink;
      if (!ink) return { x: r.x + r.w / 2, y: dy + r.y + r.h / 2, w: 1, h: 1 };
      try {
        // The whole half is cleaned: a line set apart from the others
        // (the last line of the bubble) stayed under the translation.
        const cleaned = cleanBubble(px, r, { x: r.x, y: r.y, w: r.w, h: r.h }, fill);
        return {
          x: ink.x,
          y: dy + ink.y,
          w: ink.w,
          h: ink.h,
          patch: await jpegOf(pixelsToCanvas(cleaned.pixels), 0.92),
          patchBox: { x: cleaned.x, y: dy + cleaned.y, w: cleaned.pixels.width, h: cleaned.pixels.height },
        };
      } catch {
        return { x: ink.x, y: dy + ink.y, w: ink.w, h: ink.h };
      }
    };
    const shared = { original, translation, ...voiceOf(items[0]), fontSize, fill, color: contrastColor(fill), area, lettering };
    upper.push({ id: uid(), ...(await half(bottomPx, a, 0)), ...shared, seam: 'next' });
    lower.push({ id: uid(), ...(await half(topPx, b, at)), ...shared, seam: 'prev' });
    zones.push({ x: a.x, y: a.y, w: a.w, h: a.h });
  }
  return { upper, lower, zones };
}

/** How many pixels of each row stand out from the row's own colour: 0 across a gutter. */
export function rowBusy(px: Pixels): Uint16Array {
  const { data, width: W, height: H } = px;
  const out = new Uint16Array(H);
  const samples: number[] = new Array(9);
  for (let y = 0; y < H; y++) {
    const row = y * W * 4;
    for (let k = 0; k < 9; k++) samples[k] = luminance(data, row + Math.floor(((k + 0.5) * W) / 9) * 4);
    samples.sort((a, b) => a - b);
    const ref = samples[4];
    let n = 0;
    for (let x = 0; x < W; x++) if (Math.abs(luminance(data, row + x * 4) - ref) > 40) n++;
    out[y] = n;
  }
  return out;
}

/**
 * Rows of a page a stretch must not be cut through: its lettering and its
 * bubbles holding ink, with some room around them (a bubble's rim, its
 * tail). Bubbles are found on `small`, the page scaled down, if given.
 */
export function guardRows(px: Pixels, small: Pixels = px): Uint8Array {
  const H = px.height;
  const out = new Uint8Array(H);
  const mark = (y0: number, y1: number) => {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++) out[y] = 1;
  };
  const room = px.width * 0.05;
  const bare = findBareText(px);
  for (const b of [...findTextBlocks(px), ...bare.light, ...bare.big]) {
    const m = Math.max(room, b.h * 0.5);
    mark(b.y - m, b.y + b.h + m);
  }
  const k = small.width / px.width;
  for (const r of detectAllBubbles(small)) {
    if (maskedCrop(small, r).ink === null) continue;
    mark(r.y / k - room, (r.y + r.h) / k + room);
  }
  return out;
}

/**
 * Whether an image holds any lettering: a block of letters, or a bubble
 * with ink in it. Only an image with neither is skipped, so a doubt always
 * goes to the AI.
 */
export function hasLettering(image: DecodedImage): boolean {
  try {
    const scale = Math.min(1, Math.sqrt(4_000_000 / (image.width * image.height)));
    const px = bitmapPixels(image, scale);
    if (findTextBlocks(px).length > 0) return true;
    // White lettering on black or on the drawing: such a passage was taken
    // for one without text, and its narration stayed in English.
    const bare = findBareText(px);
    if (bare.light.length > 0 || bare.big.length > 0 || findCries(px).length > 0) return true;
    return detectAllBubbles(px).some((r) => maskedCrop(px, r).ink !== null);
  } catch {
    return true;
  }
}

/**
 * Whether the network that finds letters sees a text there: words of an odd
 * colour or shape on the drawing, which the ways above know nothing of. A
 * passage they said had no text stayed in English.
 */
export async function showsLetters(image: DecodedImage, signal: AbortSignal): Promise<boolean> {
  try {
    const px = bitmapPixels(image, pageScale(image));
    const map = await mapLetters(px, undefined, signal);
    return map !== null && textsSeen(map, px.width, px.height).texts.some((t) => t.marks >= 4);
  } catch {
    return false;
  }
}
