import { useSyncExternalStore } from 'react';
import type { MessageKey } from '../i18n';
import type { ChapterOf } from './appside';
import { prepareForTranslation, translateApart } from './asking';
import { resumeAfterQuota, switchToBackup } from './backup';
import { charactersFor, rememberSpeakers } from './cast';
import { countPages, getChapter, getPage, getPages, getPagesAt, getPagesById, patchChapter, patchPage, resetStalePages, standings, uid } from './db';
import { otherTabIsProcessing, setProcessing } from './keepalive';
import { AUTO, sameLanguage } from './languages';
import { facesOf, type FacesSoFar } from './chapterfaces';
import { logError, logInfo, logWarn, since } from './log';
import { canReadText } from './native';
import type { DetectedText } from './ocr';
import { cutAtEnd, detectPageLanguage, hasText, joinCut, ocrPage, openPage, openRows, rowsOf, visionPage, type PageRows, type Picture } from './pagework';
import { withRetries } from './retry';
import { BREAK_LOOK, coversCentre, overlapShare, similarText, visiblePart } from './seams';
import { LLM_PRESETS, getSettings, passageScale } from './settings';
import { finishLanguageDetection, setOcrStatusListener } from './tesseract';
import { inReadingOrder, isDrawnEffect, tidyTranslation, withoutWatermark, type Box } from './text';
import { translateTexts } from './translate';
import { replaceGone } from './translate/imagereader';
import { CONTENT_REFUSED, forgetProofModel, isDailyQuota, isImagesOut, isModelGone, lastRateLimitAt, llmEngine, noteSilent, proofModelFor, proofreadTexts, type VisionBubble } from './translate/llm';
import { TranslateError } from './translate/types';
import type { Around, Bubble, Chapter, Page, ProviderId } from './types';
import { noteUnderWay, underWay } from './underway';
import { stoppable } from './wait';

// --- job state store ----------------------------------------------------------

export interface JobState {
  chapterId: string;
  running: boolean;
  total: number;
  done: number;
  failed: number;
  pageIndex: number | null;
  phase: 'detect' | 'ocr' | 'translate' | 'download' | 'idle';
  /** Waiting for another chapter to finish: chapters are processed one at a time. */
  queued?: boolean;
  message?: string;
  engine?: string;
  /** The AI reads no image now: the device reads the texts, the AI translates them. */
  device?: boolean;
  /** Told to the reader once it is over: why it stopped, what it did. */
  report?: { key: MessageKey; vars?: Record<string, string | number> };
}

const jobs = new Map<string, JobState>();
const controllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();
let snapshot = new Map(jobs);

function emit() {
  snapshot = new Map(jobs);
  setProcessing([...jobs.values()].some((j) => j.running));
  listeners.forEach((l) => l());
}

function setJob(chapterId: string, patch: Partial<JobState>) {
  const prev = jobs.get(chapterId) ?? {
    chapterId,
    running: false,
    total: 0,
    done: 0,
    failed: 0,
    pageIndex: null,
    phase: 'idle' as const,
  };
  jobs.set(chapterId, { ...prev, ...patch });
  emit();
}

/** What a job told at its end was read. */
export function dismissReport(chapterId: string): void {
  if (jobs.get(chapterId)?.report) setJob(chapterId, { report: undefined });
}

export function useJobs(): Map<string, JobState> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}

export function useJob(chapterId: string | undefined): JobState | undefined {
  const all = useJobs();
  return chapterId ? all.get(chapterId) : undefined;
}

// --- page processing ----------------------------------------------------------

function toBubble(d: DetectedText, translation: string): Bubble {
  return {
    id: uid(),
    x: d.box.x,
    y: d.box.y,
    w: d.box.w,
    h: d.box.h,
    area: d.area,
    original: d.text,
    translation,
    confidence: Math.round(d.confidence),
    vertical: d.vertical,
    fontSize: d.fontSize,
    fill: d.fill,
    outline: d.outline || undefined,
    color: d.color,
    outlineColor: d.outline ? d.outlineColor : undefined,
    rotation: d.rotation,
    align: d.align,
    patch: d.patch,
    patchBox: d.patchBox,
  };
}

/** Translates the given bubbles, keeping the ones the user edited by hand. */
export async function translateBubbles(
  bubbles: Bubble[],
  chapter: Chapter,
  signal?: AbortSignal,
  /** The engine asked first (that of Réglages by default), and the lines just before, for the AI. */
  how: { provider?: ProviderId; context?: string } = {},
): Promise<{ bubbles: Bubble[]; engine: string }> {
  const todo = bubbles.filter((b) => !b.edited && b.original.trim());
  if (todo.length === 0) return { bubbles, engine: 'none' };
  const { translations, engine } = await translateTexts(
    todo.map((b) => prepareForTranslation(b.original, chapter.sourceLang)),
    chapter.sourceLang,
    chapter.targetLang,
    signal,
    how.provider,
    false,
    how.context,
  );
  const byId = new Map(todo.map((b, i) => [b.id, translations[i]]));
  return { bubbles: bubbles.map((b) => (byId.has(b.id) ? { ...b, translation: byId.get(b.id) ?? '' } : b)), engine };
}

/** Texts translated by the AI in one request: a scene or two, an answer kept short. */
const TRANSLATE_BATCH = 40;

/** A text that was read and has no translation: the provider was busy, or its answer cut short. */
const isLeftOut = (b: Bubble) => !b.translation.trim() && !b.edited && !b.hidden && !b.asDrawn && /\p{L}/u.test(b.original);

/** Writes translations on the pages, by original text (on the latest copy of each: the reader may have edited it meanwhile). */
async function saveTranslations(pages: Page[], byText: ReadonlyMap<string, string>, which: (b: Bubble) => boolean): Promise<number> {
  let n = 0;
  for (const p of pages) {
    const fresh = await getPage(p.id);
    if (!fresh?.bubbles.some((b) => which(b) && byText.has(b.original))) continue;
    const bubbles = fresh.bubbles.map((b) => {
      const translation = which(b) ? byText.get(b.original) : undefined;
      if (!translation || translation === b.translation) return b;
      n++;
      return { ...b, translation };
    });
    await patchPage(p.id, { bubbles });
  }
  return n;
}

/**
 * The texts of these pages still without a translation, translated once
 * more, together: the provider was busy when their page was read, and they
 * stayed in English for good.
 */
export async function translateLeftOut(chapter: Chapter, pageIds: string[], signal: AbortSignal): Promise<number> {
  const pages = (await getPagesById(pageIds)).filter((p) => p.status === 'done' && p.bubbles.some(isLeftOut));
  const texts = [...new Set(pages.flatMap((p) => p.bubbles.filter(isLeftOut).map((b) => b.original)))];
  if (texts.length === 0) return 0;
  const byText = new Map<string, string>();
  for (let k = 0; k < texts.length; k += TRANSLATE_BATCH) {
    const batch = texts.slice(k, k + TRANSLATE_BATCH);
    const out = await translateApart(batch, chapter, signal);
    batch.forEach((t, i) => out[i].trim() && byText.set(t, out[i]));
  }
  const n = await saveTranslations(pages, byText, isLeftOut);
  logInfo('job', `${texts.length} texte(s) resté(s) sans traduction dans « ${chapter.title} » : ${n} traduit(s)`);
  return n;
}

/**
 * A whole chapter translated again by the AI: many texts at a time and in
 * reading order. Page by page it took a request for each, at the 4 or 5 a
 * minute NVIDIA allows, and every page was translated without knowing the
 * others; through the free engines (what "Réglages" had for texts) the good
 * translations of the AI gave way to word-for-word ones.
 */
async function retranslateChapter(chapter: Chapter, pages: Page[], signal: AbortSignal, progress: (done: number, page: Page) => void): Promise<void> {
  const again = (b: Bubble) => !b.edited && !b.asDrawn && b.original.trim() !== '';
  const lines = new Map<string, { page: Page; bubble: Bubble }>();
  for (const page of pages) for (const bubble of page.bubbles) if (again(bubble) && !lines.has(bubble.original)) lines.set(bubble.original, { page, bubble });
  const all = [...lines.values()];
  const byText = new Map<string, string>();
  const main = getSettings().llm;
  // The model that proofreads writes the best French of the provider.
  const best = main.proofModel?.trim() || (await proofModelFor(main).catch(() => undefined));
  let llm = best ? { ...main, model: best } : main;
  for (let k = 0; k < all.length; k += TRANSLATE_BATCH) {
    const batch = all.slice(k, k + TRANSLATE_BATCH);
    progress(pages.filter((p) => p.bubbles.every((b) => !again(b) || byText.has(b.original))).length, batch[0].page);
    const request = {
      texts: batch.map((l) => prepareForTranslation(l.bubble.original, chapter.sourceLang)),
      source: chapter.sourceLang,
      target: chapter.targetLang,
      who: batch.map(({ bubble: b }) => ({ speaker: b.speaker, gender: b.gender })),
      signal,
    };
    const start = performance.now();
    const out = await withRetries(() => llmEngine(llm).translate(request), signal, [4000]).catch((err) => {
      if (signal.aborted || llm === main || isDailyQuota(err)) throw err;
      logWarn('translate', `Traduction par ${llm.model} impossible, faite par ${main.model} : ${(err as Error).message.slice(0, 100)}`);
      llm = main;
      return withRetries(() => llmEngine(llm).translate(request), signal);
    });
    const got = new Map<string, string>();
    batch.forEach(({ bubble: b }, i) => out[i]?.trim() && got.set(b.original, tidyTranslation(out[i], b.original)));
    for (const [text, translation] of got) byText.set(text, translation);
    await saveTranslations(pages, got, again);
    logInfo('translate', `Retraduction : ${got.size} texte(s) sur ${batch.length} par ${llm.model}`, { ms: since(start) });
  }
}

/** Pages of a chapter read by the AI at the same time. */
const PAGE_PARALLEL = 2;

/** Lines kept as context for the AI: enough for names and tone, short enough to stay cheap. */
const CONTEXT_LINES = 14;

/**
 * The last bubbles translated before this page ("original → translation"),
 * so that each page is translated knowing the story so far: same names,
 * same form of address, same tone from one page to the next.
 */
export async function storySoFar(chapter: Chapter, pageIndex: number): Promise<string | undefined> {
  try {
    const before = (await getPagesAt(chapter.id, Math.max(0, pageIndex - 3), pageIndex - 1)).filter((p) => p.status === 'done');
    const lines = before
      .sort((a, b) => a.index - b.index)
      .flatMap((p) => p.bubbles.filter((b) => b.seam !== 'prev' && !b.hidden && b.translation.trim()).sort((a, b) => a.y - b.y))
      .map((b) => `${b.speaker ? `[${b.speaker}] ` : ''}${b.original.replace(/\s+/g, ' ').trim()} → ${b.translation.replace(/\s+/g, ' ').trim()}`)
      .slice(-CONTEXT_LINES);
    // The characters met so far in the series, so that the same person keeps
    // the same label (and so the same voice when read aloud).
    const cast = charactersFor(chapter.title);
    const parts = [
      ...(lines.length > 0 ? [lines.join('\n')] : []),
      ...(cast ? [`Characters of the series so far (reuse these exact labels in "speaker" for the same people):\n${cast}`] : []),
    ];
    return parts.length > 0 ? parts.join('\n\n') : undefined;
  } catch {
    return undefined;
  }
}

/** The letters the pages just before were lettered in: a chapter keeps the same ones. */
async function facesBefore(chapter: ChapterOf, pageIndex: number): Promise<FacesSoFar | undefined> {
  try {
    const before = pageIndex > 0 ? await getPagesAt(chapter.id, Math.max(0, pageIndex - 6), pageIndex - 1) : [];
    return facesOf(before.flatMap((p) => p.bubbles));
  } catch {
    return undefined;
  }
}

export function visionEnabled(): boolean {
  const settings = getSettings();
  const preset = LLM_PRESETS.find((p) => p.id === settings.llm.preset);
  // Without a key for a hosted provider the AI mode cannot work: use local OCR.
  return (
    settings.ocrEngine === 'vision' &&
    settings.llm.baseUrl.trim() !== '' &&
    (settings.llm.apiKey.trim() !== '' || !preset?.needsKey)
  );
}

/** Pages read to find the language when the first ones have no text (cover, credits…). */
const DETECTION_PAGES = 6;
const DETECTION_FALLBACK = 'ko';

/** Finds the language of a chapter from its first pages with text. */
async function detectChapterLanguage(chapter: Chapter, pages: Page[], signal: AbortSignal): Promise<string> {
  setJob(chapter.id, { phase: 'detect', pageIndex: null, message: undefined });
  try {
    for (const page of pages.slice(0, DETECTION_PAGES)) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const image = await openPage(page);
      try {
        const code = await detectPageLanguage(image);
        if (code) return code;
      } finally {
        image.close();
      }
    }
    return DETECTION_FALLBACK;
  } finally {
    await finishLanguageDetection();
  }
}

/** Tallest stretch of the strip read in one request without being sliced, in widths. */
const GROUP_MAX_RATIO = 2.65;

/** Tallest stretch allowed when no empty band comes sooner (read in two overlapping slices). */
const GROUP_STRETCH_RATIO = 4;

// --- The chapter as one strip, cut between panels ------------------------------
//
// Sites cut a webtoon into images of a fixed height (800×1045…), anywhere:
// through a bubble, between two lines of a text. The pages are put back end
// to end as one strip, and the strip is cut again where nothing is drawn
// across the whole width (the white space between panels), so that each
// stretch read by the AI holds whole bubbles and whole texts.

/** A part of a page drawn in a stretch of the strip. */
export interface Segment {
  page: Page;
  /** First row of the part in the page. */
  srcY: number;
  /** Where it is drawn in the stretch. */
  dstY: number;
  h: number;
}

/** A stretch of the strip read by one request. */
export interface Chunk {
  segments: Segment[];
  width: number;
  height: number;
}

/** Stretches no taller than this many widths are read in one request. */
const CHUNK_RATIO = 2.6;

/**
 * Where to cut the strip of `pages` (all of width `W`, with the busy rows of
 * each): in the middle of bands of empty rows taller than a line spacing (a
 * gap between two lines of one text is not one), each stretch as tall as
 * allowed. Without such a band, a stretch up to four widths (read in two
 * overlapping slices), else a cut at the quietest row.
 */
export function planChunks(pages: { page: Page; busy: Uint16Array; guard?: Uint8Array }[], W: number, k = 1): Chunk[] {
  const starts: number[] = [];
  let total = 0;
  for (const p of pages) {
    starts.push(total);
    total += p.busy.length;
  }
  const busyAt = (y: number) => {
    let i = starts.length - 1;
    while (i > 0 && starts[i] > y) i--;
    return pages[i].busy[y - starts[i]] ?? 0;
  };
  // Rows of the strip lying on lettering or a bubble (see guardRows).
  const guarded = new Uint8Array(total);
  const known = pages.every((p) => p.guard);
  if (known) pages.forEach((p, i) => guarded.set(p.guard!.subarray(0, p.busy.length), starts[i]));
  const band = Math.max(12, Math.round(W * 0.03));
  const cuts: number[] = [];
  let run = -1;
  for (let y = 0; y <= total; y++) {
    const empty = y < total && busyAt(y) <= 1;
    if (empty && run < 0) run = y;
    if (!empty && run >= 0) {
      if (y - run >= band && run > 0 && y < total) cuts.push(Math.round((run + y) / 2));
      run = -1;
    }
  }
  const chunks: Chunk[] = [];
  const make = (a: number, b: number): Chunk => {
    const segments: Segment[] = [];
    pages.forEach((p, i) => {
      const y0 = Math.max(a, starts[i]);
      const y1 = Math.min(b, starts[i] + p.busy.length);
      if (y1 > y0) segments.push({ page: p.page, srcY: y0 - starts[i], dstY: y0 - a, h: y1 - y0 });
    });
    return { segments, width: W, height: b - a };
  };
  let s = 0;
  while (total - s > W * GROUP_MAX_RATIO * k) {
    const lo = s + W * 0.8;
    const hi = s + W * CHUNK_RATIO * k;
    let cut = [...cuts].reverse().find((c) => c > lo && c <= hi);
    // No gutter in reach (a tall panel): cut through its drawing, at the
    // quietest row with no lettering or bubble near it, rather than stretch
    // the passage up to the next gutter. Read in two slices, that one took
    // two requests (one passage in six, each request one of the 4 or 5 a
    // minute NVIDIA takes); the slices cut the panel all the same.
    // As low as it can be (the shorter the passage, the more passages), at
    // the quietest row of the last clear rows.
    if (cut === undefined && known) {
      let last = -1;
      for (let y = Math.round(hi); y >= s + W * 1.3 * k && last < 0; y--) if (!guarded[y]) last = y;
      let best = last;
      for (let y = last; y >= Math.max(s + W * 1.3 * k, last - W * 0.25); y--) if (!guarded[y] && busyAt(y) < busyAt(best)) best = y;
      if (best > 0) cut = best;
    }
    if (cut === undefined) cut = cuts.find((c) => c > hi && c <= s + W * GROUP_STRETCH_RATIO * k);
    if (cut === undefined) {
      // No empty band: the quietest row of the last part of the stretch.
      let best = Math.round(hi);
      for (let y = Math.round(s + W * 1.8 * k); y <= hi; y++) if (busyAt(y) < busyAt(best)) best = y;
      cut = best;
    }
    chunks.push(make(s, cut));
    s = cut;
  }
  chunks.push(make(s, total));
  return chunks;
}

const detecting = new Map<string, Promise<string>>();

/** The language of a chapter the AI was to tell: found on its pages when the device reads them after all (once for the pages read together). */
async function findLanguage(chapter: Chapter, signal: AbortSignal): Promise<void> {
  if (chapter.sourceLang !== AUTO) return;
  let job = detecting.get(chapter.id);
  if (!job) {
    job = onDevice(async () => detectChapterLanguage(chapter, await getPages(chapter.id), signal)).finally(() => detecting.delete(chapter.id));
    detecting.set(chapter.id, job);
  }
  const code = await job;
  if (chapter.sourceLang !== AUTO) return;
  logInfo('ocr', `Langue détectée : ${code}`);
  chapter.sourceLang = code;
  chapter.autoSource = true;
  await patchChapter(chapter.id, { sourceLang: code, autoSource: true });
}

/** One reading on the device at a time: two pages at once are for the AI, which only makes us wait. */
let deviceTurn: Promise<unknown> = Promise.resolve();
function onDevice<T>(job: () => Promise<T>): Promise<T> {
  const run = deviceTurn.then(job);
  deviceTurn = run.catch(() => undefined);
  return run;
}

/**
 * An image read on the device because no AI model reads images now (see
 * outage.ts), its texts translated by the AI, which still answers texts, with
 * the lines just before.
 */
async function readWithoutImages(image: Picture, chapter: Chapter, signal: AbortSignal, context?: string, faces?: FacesSoFar): Promise<{ bubbles: Bubble[]; engine?: string }> {
  setJob(chapter.id, { device: true });
  await findLanguage(chapter, signal);
  // In the language asked for already: the chapter is shown as it is (see startChapter).
  if (sameLanguage(chapter.sourceLang, chapter.targetLang)) return { bubbles: [] };
  const detected = await onDevice(() => ocrPage(image, chapter.sourceLang, { minConfidence: getSettings().minConfidence, signal }));
  // Translated in the order they are read: a sentence often runs over several bubbles.
  const bubbles = inReadingOrder(detected.map((d) => toBubble(d, '')), chapter.layout);
  if (bubbles.length === 0) return { bubbles };
  setJob(chapter.id, { phase: 'translate' });
  const done = await translateBubbles(bubbles, chapter, signal, { provider: 'llm', context });
  return { ...done, bubbles: await placeRead(image, chapter, signal, done.bubbles, faces) };
}

/**
 * Texts read on the device put on the page like those the AI reads: on their
 * own letters, taken off the drawing one by one, in their colours and at
 * their size; the drawn sound effects and the watermarks left as they are.
 */
export async function placeRead(image: Picture, chapter: ChapterOf, signal: AbortSignal, read: Bubble[], faces?: FacesSoFar): Promise<Bubble[]> {
  const { width: W, height: H } = image;
  const items = read.map((b): VisionBubble => ({
    box: [(b.y / H) * 1000, (b.x / W) * 1000, ((b.y + b.h) / H) * 1000, ((b.x + b.w) / W) * 1000],
    text: b.original,
    translation: b.translation,
  }));
  return visionPage(image, chapter, signal, undefined, { read: items, faces });
}

/** The busy rows of each page, and the rows not to cut through (each page decoded once). */
async function stripProfiles(pages: Page[], signal: AbortSignal): Promise<{ busy: Uint16Array; guard?: Uint8Array }[]> {
  const out: { busy: Uint16Array; guard?: Uint8Array }[] = [];
  for (const p of pages) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const image = await openPage(p);
    try {
      out.push(await rowsOf(image, true));
    } finally {
      image.close();
    }
  }
  return out;
}

/**
 * One stretch of the strip read by the AI, or by the local OCR and then
 * translated as a whole; the texts of each page, in its own coordinates.
 */
async function processChunk(chunk: Chunk, chapter: Chapter, signal: AbortSignal): Promise<{ per: Map<string, Bubble[]>; engine?: string; device?: boolean }> {
  const settings = getSettings();
  const { width: W, height: H, segments } = chunk;
  const joined = await openRows(segments.map((sg) => ({ page: sg.page, from: sg.srcY, at: sg.dstY, h: sg.h })), W, H);
  const start = performance.now();
  const first = segments[0].page;
  const last = segments[segments.length - 1].page;
  // A stretch with no lettering at all (artwork only: no bubble holding ink,
  // no block of letters): not sent to the AI. A third of the passages of a
  // chapter were such, each a request out of the 4 or 5 a minute NVIDIA
  // takes, for "0 texte(s)".
  let all: Bubble[];
  const vision = visionEnabled();
  if (
    !(await hasText(joined, signal).catch((err) => {
      joined.close();
      throw err;
    }))
  ) {
    joined.close();
    const pagesText = first.index === last.index ? `Page ${first.index + 1}` : `Pages ${first.index + 1} à ${last.index + 1}`;
    logInfo('ocr', `${pagesText} : passage sans texte, ${vision ? 'pas envoyé à l’IA' : 'pas lu'}`, { taille: `${W}×${H}`, ms: since(start) });
    return { per: new Map(segments.map((sg) => [sg.page.id, []])) };
  }
  let engine: string | undefined = vision ? 'llm' : undefined;
  /** Read on the device, the AI reading no image. */
  let device = false;
  if (vision) {
    const [context, faces] = await Promise.all([storySoFar(chapter, first.index), facesBefore(chapter, first.index)]);
    try {
      try {
        all = await visionPage(joined, chapter, signal, context, { group: true, faces });
        setJob(chapter.id, { device: false });
      } catch (err) {
        if (!isImagesOut(err)) throw err;
        device = true;
        const read = await readWithoutImages(joined, chapter, signal, context, faces);
        all = read.bubbles;
        engine = read.engine ?? engine;
      }
    } finally {
      joined.close();
    }
  } else {
    // Local OCR on the whole stretch: a bubble the site cut between two
    // images is read whole, its text in one piece, not as two halves.
    try {
      const detected = await ocrPage(joined, chapter.sourceLang, { minConfidence: settings.minConfidence, signal });
      all = inReadingOrder(detected.map((d) => toBubble(d, '')), chapter.layout);
    } finally {
      joined.close();
    }
    if (all.length > 0) {
      // The texts of the stretch translated together: more context than one image.
      setJob(chapter.id, { phase: 'translate' });
      const result = await translateBubbles(all, chapter, signal);
      all = result.bubbles;
      engine = result.engine;
    }
  }
  const per = new Map<string, Bubble[]>(segments.map((sg) => [sg.page.id, []]));
  for (const b of all) {
    // Everything drawn for it: its letters, the room of its bubble, the repaired patch.
    const parts = [b, b.area, b.patchBox, b.shape && { y: b.shape.y, h: (b.shape.x.length / 2) * b.shape.step }].filter(Boolean) as { y: number; h: number }[];
    const top = Math.min(...parts.map((p) => p.y));
    const bottom = Math.max(...parts.map((p) => p.y + p.h));
    const hit = segments.filter((sg) => bottom > sg.dstY && top < sg.dstY + sg.h);
    if (hit.length === 0) continue;
    // Within one page: whole. Across a break between two images of the
    // site: on each, the upper part carrying the text, the others only erasing.
    hit.forEach((sg, k) => {
      const here = shiftBubble(b, sg.srcY - sg.dstY);
      // (Its room to grow stops at the end of the page: cut there otherwise.)
      if (hit.length === 1) per.get(sg.page.id)!.push({ ...here, room: here.room && roomOnPage(here.room, sg.page.height) });
      else per.get(sg.page.id)!.push({ ...here, id: k === 0 ? b.id : uid(), seam: k === 0 ? 'next' : 'prev' });
    });
  }
  const pagesText = first.index === last.index ? `Page ${first.index + 1}` : `Pages ${first.index + 1} à ${last.index + 1}`;
  const byAi = vision && !device;
  logInfo('ocr', `${pagesText} : passage lu ${byAi ? 'par l’IA' : device ? 'sur l’appareil (images en panne chez l’IA)' : 'par l’OCR local'}, coupé entre les cases : ${all.length} texte(s)`, {
    taille: `${W}×${H}`,
    de: `${first.index + 1}:${segments[0].srcY}`,
    à: `${last.index + 1}:${segments[segments.length - 1].srcY + segments[segments.length - 1].h}`,
    ...(byAi ? { modèle: settings.llm.model } : { langue: chapter.sourceLang, traduction: engine }),
    ms: since(start),
  });
  return { per, engine, device };
}

/** The part of a room that is on the page (undefined when none is). */
export function roomOnPage(room: Box, height: number): Box | undefined {
  const y = Math.max(0, room.y);
  const h = Math.min(height, room.y + room.h) - y;
  return h > 0 ? { ...room, y, h } : undefined;
}

/** A bubble moved up or down (page coordinates), with everything placed on the page. */
export function shiftBubble(b: Bubble, dy: number): Bubble {
  if (!dy) return { ...b };
  return {
    ...b,
    y: b.y + dy,
    area: b.area ? { ...b.area, y: b.area.y + dy } : undefined,
    room: b.room ? { ...b.room, y: b.room.y + dy } : undefined,
    patchBox: b.patchBox ? { ...b.patchBox, y: b.patchBox.y + dy } : undefined,
    // The body's own top too: left behind, the bubble drawn bigger for a long
    // translation came out empty a panel higher, the text overflowing the
    // real bubble below it (chapter 8, page 8).
    shape: b.shape ? { ...b.shape, y: b.shape.y + dy, bodyY: b.shape.bodyY !== undefined ? b.shape.bodyY + dy : undefined } : undefined,
  };
}

/**
 * The bubbles cut by the end of a page, read and translated as one with the
 * start of the next page, and lettered on both (see joinCut in vision.ts).
 */
async function stitchSeam(page: Page, image: Picture, chapter: Chapter, signal: AbortSignal, bubbles: Bubble[], context?: string): Promise<Bubble[]> {
  const { width: W, height: H } = image;
  if (!(await cutAtEnd(image))) return bubbles;
  const [next] = await getPagesAt(chapter.id, page.index + 1, page.index + 1);
  // (Chapters sometimes mix sizes.)
  if (!next || Math.abs(next.width - W) > W * 0.02) return bubbles;
  const at = Math.min(H, Math.round(W * BREAK_LOOK));
  const h = Math.min(next.height, Math.round(W * BREAK_LOOK));
  const strip = await openRows([{ page, from: H - at, at: 0, h: at }, { page: next, from: 0, at, h }], W, at + h);
  let joined: Awaited<ReturnType<typeof joinCut>>;
  try {
    joined = await joinCut(strip, chapter, signal, at, { height: H, bubbles }, context);
  } finally {
    strip.close();
  }
  if (joined.upper.length === 0) return bubbles;
  logInfo('ocr', `Bulle coupée entre les pages ${page.index + 1} et ${page.index + 2} recollée et traduite`, { page: page.index + 1 });
  const lower = joined.lower.map((b) => shiftBubble(b, -at));
  const fresh = await getPage(next.id);
  if (fresh) {
    const zones = lower.map((l) => visiblePart(l, next.height));
    // The same text already lettered there by the next page's own reading
    // (pages read two at a time, the next pair sometimes done first): it
    // stayed, squeezed in a corner of the bubble, beside the joined one.
    const kept = fresh.bubbles.filter(
      (x) =>
        x.seam !== 'prev' &&
        !zones.some((z) => coversCentre(z, x) || overlapShare(z, x) > 0.3) &&
        !lower.some((l) => similarText(l.original, x.original) || similarText(l.translation, x.translation)),
    );
    await patchPage(next.id, { bubbles: [...kept, ...lower] });
  }
  // What the page read on its own of these bubbles is replaced.
  const zones = joined.zones.map((z) => ({ ...z, y: z.y + H - at }));
  return [...bubbles.filter((x) => !zones.some((z) => coversCentre(z, x))), ...joined.upper.map((b) => shiftBubble(b, H - at))];
}

async function processPage(page: Page, chapter: Chapter, signal: AbortSignal): Promise<string | undefined> {
  const settings = getSettings();
  const useVision = visionEnabled();
  setJob(chapter.id, { pageIndex: page.index, phase: 'ocr' });
  await patchPage(page.id, { status: 'ocr', error: undefined });
  const image = await openPage(page);
  const start = performance.now();
  const where = { page: page.index + 1, taille: `${image.width}×${image.height}` };
  try {
    let refused = false;
    if (useVision) {
      const [context, faces] = await Promise.all([storySoFar(chapter, page.index), facesBefore(chapter, page.index)]);
      let bubbles: Bubble[];
      try {
        bubbles = await visionPage(image, chapter, signal, context, { faces });
        setJob(chapter.id, { device: false });
      } catch (err) {
        if (isImagesOut(err)) {
          const read = await readWithoutImages(image, chapter, signal, context, faces);
          logInfo('ocr', `Page ${page.index + 1} lue sur l’appareil (images en panne chez l’IA) : ${read.bubbles.length} texte(s)`, { ...where, langue: chapter.sourceLang, traduction: read.engine, ms: since(start) });
          await patchPage(page.id, { bubbles: read.bubbles, status: 'done', stalled: 0, direction: undefined, readBy: 'device' });
          return read.engine;
        }
        // The provider's content filter refuses this image: the page is read
        // on the device instead and only its texts are sent to translate,
        // rather than staying in English.
        if (!(err instanceof TranslateError) || !err.message.startsWith(CONTENT_REFUSED)) throw err;
        logWarn('ocr', `Page ${page.index + 1} refusée par le filtre de contenu de l’IA : lecture sur l’appareil à la place`, where);
        refused = true;
        bubbles = [];
        await findLanguage(chapter, signal);
      }
      if (!refused) {
      try {
        bubbles = await stitchSeam(page, image, chapter, signal, bubbles, context);
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        logWarn('ocr', `Bulle à cheval sur la page ${page.index + 2} non recollée : ${(err as Error).message.slice(0, 120)}`);
      }
      // The end of a bubble begun on the previous page is already lettered.
      const own = (await getPage(page.id))?.bubbles.filter((b) => b.seam === 'prev') ?? [];
      if (own.length > 0) bubbles = [...bubbles.filter((b) => !own.some((o) => coversCentre(visiblePart(o, image.height), b) || similarText(o.original, b.original))), ...own];
      logInfo('ocr', `Page ${page.index + 1} lue par l’IA : ${bubbles.length} texte(s)`, {
        ...where,
        modèle: settings.llm.model,
        ms: since(start),
      });
      await patchPage(page.id, { bubbles, status: 'done', stalled: 0, direction: undefined, readBy: undefined });
      rememberSpeakers(chapter.title, bubbles);
      return 'llm';
      }
    }
    const detected = await ocrPage(image, chapter.sourceLang, { minConfidence: settings.minConfidence, signal });
    logInfo('ocr', `Page ${page.index + 1} lue (OCR local) : ${detected.length} texte(s)`, { ...where, langue: chapter.sourceLang, ms: since(start) });
    let bubbles = detected.map((d) => toBubble(d, ''));
    // Save the OCR result first: if translation fails the work is not lost.
    await patchPage(page.id, { bubbles, status: 'translating', direction: undefined });
    setJob(chapter.id, { phase: 'translate' });
    const tStart = performance.now();
    const result = await translateBubbles(bubbles, chapter, signal);
    bubbles = result.bubbles;
    logInfo('translate', `Page ${page.index + 1} traduite`, { page: page.index + 1, moteur: result.engine, ms: since(tStart) });
    await patchPage(page.id, { bubbles, status: 'done', stalled: 0 });
    return result.engine;
  } finally {
    image.close();
  }
}

export async function refreshStats(chapterId: string): Promise<void> {
  await patchChapter(chapterId, { stats: await countPages(chapterId) }, false);
}

export interface StartOptions {
  /** Pages to (re)process. Default: every page not done yet. */
  pageIds?: string[];
  /** Only translate again, keep the detected bubbles. */
  translateOnly?: boolean;
  /** Only proofread the translations of the pages. */
  proofreadOnly?: boolean;
}

export function isRunning(chapterId: string): boolean {
  return jobs.get(chapterId)?.running ?? false;
}

export function cancelChapter(chapterId: string): void {
  controllers.get(chapterId)?.abort();
}

const runs = new Map<string, Promise<void>>();

/** Cancels the job of a chapter and resolves once it has really stopped. */
export async function stopChapter(chapterId: string): Promise<void> {
  cancelChapter(chapterId);
  await runs.get(chapterId);
}

/** Starts the pages still to do once the job under way, if any, is over. */
export function startWhenIdle(chapterId: string): void {
  void (runs.get(chapterId) ?? Promise.resolve()).then(() => startChapter(chapterId));
}

let recovery: Promise<void> | null = null;

/**
 * Run once at start-up: a job that died with the previous session (tab
 * reloaded, phone locked, browser killed in the background) is picked up
 * where it stopped, without re-reading the pages that were finished.
 */
export function resumeInterrupted(): Promise<void> {
  recovery ??= (async () => {
    try {
      // Another tab is working: its in-flight pages are not leftovers.
      if (await otherTabIsProcessing()) return;
      const noted = underWay();
      const interrupted = await resetStalePages(noted ?? undefined);
      noteUnderWay(noted ?? [], false);
      for (const id of interrupted) {
        await refreshStats(id);
        // Only what was still queued: pages in error (the one that may have
        // killed the tab included) wait for the reader to retry them by hand.
        const pending = (await getPages(id)).filter((p) => p.status === 'pending').map((p) => p.id);
        if (pending.length > 0) void startChapter(id, { pageIds: pending });
      }
    } catch {
      /* the library still works; the chapter keeps its "Resume" button */
    }
  })();
  return recovery;
}

let ocrQueue: Promise<unknown> = Promise.resolve();

/** Processes a chapter in the background (one chapter at a time). */
/** Lines proofread per request: the context of a few pages, an answer kept short. */
const PROOFREAD_BATCH = 60;

/** Proofreads the translations of some pages of a chapter and saves the fixes. */
export async function proofreadChapter(
  chapter: Chapter,
  pageIds: string[],
  signal: AbortSignal,
  /** Proofread in the background while pages are still translated: no progress shown. */
  quiet = false,
): Promise<number> {
  const pages = (await getPagesById(pageIds)).filter((p) => p.status === 'done').sort((a, b) => a.index - b.index);
  const lines: { page: string; bubble: string; id: number; original: string; text: string; speaker?: string; gender?: string }[] = [];
  for (const p of pages) {
    for (const b of p.bubbles) {
      // A line the reader wrote stays theirs.
      // The end of a cut bubble follows its start (fixed with it below).
      if (b.hidden || b.asDrawn || b.edited || b.seam === 'prev' || !b.original.trim() || !/\p{L}/u.test(b.translation)) continue;
      lines.push({
        page: p.id,
        bubble: b.id,
        id: lines.length + 1,
        original: b.original,
        text: b.translation,
        speaker: b.speaker && !/^(narrator|sign)$/i.test(b.speaker) ? b.speaker : undefined,
        gender: b.gender,
      });
    }
  }
  let fixed = 0;
  let skipped = 0;
  // The provider's recommended model proofreads (text only, a few requests
  // a chapter): a small vision model chosen for speed wrote "j'ai faut",
  // "nu" for a woman, "ma matinée d'après", and let them through again.
  const main = getSettings().llm;
  const preset = LLM_PRESETS.find((x) => x.id === main.preset);
  // None chosen: the best text model the account still has (NVIDIA retires
  // models without notice; the one named here before answered "410 Gone").
  const gone = new Set<string>();
  const picked = main.proofModel?.trim() ? undefined : await proofModelFor(main).catch(() => undefined);
  let llm = { ...main, model: main.proofModel?.trim() || picked || preset?.model || main.model };
  if (llm.model !== main.model) logInfo('job', `Relecture par ${llm.model}`);
  // A batch the provider refuses (the content filter on an explicit scene,
  // an answer cut short): halved and asked again, so that one scene does not
  // keep the whole chapter from being proofread.
  const ask = async (batch: typeof lines): Promise<Map<number, string>> => {
    try {
      return await withRetries(() => proofreadTexts(batch, chapter.targetLang, signal, llm), signal, [4000]);
    } catch (err) {
      if (signal.aborted) throw err;
      // The proofreading model is not on this account (or keeps failing):
      // the main model proofreads instead.
      // An answer that never comes counts too: deepseek-v4.1-flash timed out
      // at 60 s on every batch, halved and asked again, a quarter of an hour.
      const silent = /unreachable|expir|timed? ?out|no complete answer/i.test((err as Error).message);
      if (llm.model !== main.model && (silent || (err instanceof TranslateError ? err.fatal || !err.retryable || /HTTP 4\d\d/.test(err.message) : true)) && !/HTTP 429/.test((err as Error).message) && !(err as Error).message.startsWith(CONTENT_REFUSED)) {
        if (silent) noteSilent(llm.model);
        // A model chosen for the account and since retired: the next best one.
        if (picked && !main.proofModel?.trim()) {
          gone.add(llm.model);
          forgetProofModel();
          const next = await proofModelFor(main, gone).catch(() => undefined);
          if (next && !gone.has(next)) {
            logWarn('job', `Relecture : ${llm.model} indisponible (${(err as Error).message.slice(0, 80)}), relecture par ${next}`);
            llm = { ...main, model: next };
            return ask(batch);
          }
        }
        logWarn('job', `Relecture : ${llm.model} indisponible (${(err as Error).message.slice(0, 80)}), relecture par ${main.model}`);
        llm = main;
        return ask(batch);
      }
      if (err instanceof TranslateError && err.fatal) throw err;
      if (batch.length <= 6) {
        skipped += batch.length;
        logWarn('job', `Relecture : ${batch.length} ligne(s) non relue(s) : ${(err as Error).message.slice(0, 120)}`);
        return new Map();
      }
      const half = Math.ceil(batch.length / 2);
      const a = await ask(batch.slice(0, half));
      const b = await ask(batch.slice(half));
      return new Map([...a, ...b]);
    }
  };
  for (let k = 0; k < lines.length; k += PROOFREAD_BATCH) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const batch = lines.slice(k, k + PROOFREAD_BATCH);
    if (!quiet) setJob(chapter.id, { message: `Relecture des traductions… ${Math.min(lines.length, k + batch.length)}/${lines.length}` });
    const fixes = await ask(batch);
    if (fixes.size === 0) continue;
    const byPage = new Map<string, Map<string, string>>();
    for (const l of batch) {
      const t = fixes.get(l.id);
      if (!t) continue;
      if (!byPage.has(l.page)) byPage.set(l.page, new Map());
      byPage.get(l.page)!.set(l.bubble, t);
      logInfo('job', `Relu : « ${l.text.slice(0, 50)} » → « ${t.slice(0, 50)} »`);
    }
    // The end of a cut bubble, on the next page, takes the same fix.
    for (const [pageId, changes] of [...byPage]) {
      const p = pages.find((q) => q.id === pageId);
      const nextPage = p && [...changes.keys()].some((id) => p.bubbles.find((b) => b.id === id)?.seam === 'next') ? (await getPagesAt(chapter.id, p.index + 1, p.index + 1))[0] : undefined;
      if (!p || !nextPage) continue;
      for (const [bubbleId, text] of changes) {
        const start = p.bubbles.find((b) => b.id === bubbleId);
        if (start?.seam !== 'next') continue;
        const end = nextPage.bubbles.find((b) => b.seam === 'prev' && b.original === start.original);
        if (!end) continue;
        if (!byPage.has(nextPage.id)) byPage.set(nextPage.id, new Map());
        byPage.get(nextPage.id)!.set(end.id, text);
      }
    }
    for (const [pageId, changes] of byPage) {
      // Saved on the latest copy of the page (the reader may have edited it meanwhile).
      const fresh = await getPage(pageId);
      if (!fresh) continue;
      const bubbles = fresh.bubbles.map((b) => {
        const t = changes.get(b.id);
        if (!t || b.edited) return b;
        fixed++;
        return { ...b, translation: t };
      });
      await patchPage(pageId, { bubbles });
    }
  }
  logInfo('job', `Relecture de « ${chapter.title} » : ${fixed} correction(s) sur ${lines.length} ligne(s)${skipped ? `, ${skipped} non relue(s)` : ''}`);
  return fixed;
}

/**
 * A chapter already in the language it would be translated into: shown as it
 * is, with no OCR nor translation (the texts found so far are dropped, they
 * would only be lettered over themselves). The next chapters of the series
 * are imported the same way.
 */
async function readAsIs(chapter: Chapter): Promise<void> {
  for (const p of await getPages(chapter.id)) {
    if (p.status !== 'done' || p.bubbles.length > 0 || p.error || p.textRead) {
      await patchPage(p.id, { status: 'done', bubbles: [], error: undefined, stalled: 0, textRead: undefined, direction: undefined });
    }
  }
  await patchChapter(chapter.id, { raw: true, sameLanguage: true });
  await refreshStats(chapter.id);
  logInfo('job', `« ${chapter.title} » est déjà en ${chapter.targetLang} : affiché tel quel, sans traduction`, { langue: chapter.sourceLang });
}

// --- Reading aloud a chapter read as it is -------------------------------------
//
// Shown as it came, such a chapter has no text: reading aloud had nothing to
// say and only went through the pictures, a page every second and a half.
// The texts of a page are read on the device when the voice comes to it:
// said, never lettered over the drawing (it already shows them), nothing
// translated nor sent anywhere.

/** The language the texts of a chapter read as it is are in (found once from its pages when not known). */
export async function textLanguage(chapter: Chapter, pages: Page[], signal?: AbortSignal): Promise<string> {
  if (chapter.sameLanguage) return chapter.targetLang;
  if (chapter.sourceLang !== AUTO) return chapter.sourceLang;
  try {
    for (const page of pages.slice(0, DETECTION_PAGES)) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const image = await openPage(page);
      let code: string | null;
      try {
        code = await detectPageLanguage(image);
      } finally {
        image.close();
      }
      if (code) {
        await patchChapter(chapter.id, { sourceLang: code, autoSource: true });
        logInfo('voix', `Langue du chapitre lu tel quel : ${code}`, { titre: chapter.title });
        return code;
      }
    }
  } finally {
    await finishLanguageDetection();
  }
  // Nothing to tell from: most likely the reader's own language.
  return chapter.targetLang;
}

/**
 * Raised when the texts of chapters read as is are read another way: their
 * pages are read again. 2: each image with the end of the one above and the
 * start of the one below, so that a bubble the site cut between two images
 * is said whole (it was said in two halves, the reading stopping between).
 * 3: lines with a full stop before "ME", "TO"… were taken for a site's
 * address and left out, so were short bubbles under the site's address and
 * words shouted alone ("NON !") outside a bubble found.
 */
export const TEXT_V = 3;
/**
 * Read by the iPhone's own reader (nativeocr.ts): it finds the shouts, the
 * slanted and the small texts Tesseract leaves out, so the pages read
 * without it are read again.
 */
const NATIVE_TEXT_V = 4;

function textVersion(): number {
  return canReadText() ? NATIVE_TEXT_V : TEXT_V;
}

/** A page of a chapter read as it is whose texts were not read yet (or read the older way). */
export function needsText(page: Page, chapter: Chapter): boolean {
  return (
    Boolean(chapter.raw) &&
    page.status === 'done' &&
    Number(page.textRead ?? 0) < textVersion() &&
    page.bubbles.every((b) => b.asDrawn)
  );
}

/** A text that ends a sentence: what comes under it is another one. */
const SENTENCE_END = /[.!?…»"”)\]~♡♥]\s*$/;

/** Whether `b` goes on with the text `a`: the next lines of the same block, read apart. */
function continuedBy(a: DetectedText, b: DetectedText): boolean {
  if (a.vertical || b.vertical || SENTENCE_END.test(a.text.trim())) return false;
  const line = Math.max(a.fontSize, b.fontSize, 8);
  const gap = b.box.y - (a.box.y + a.box.h);
  if (gap < -line * 0.5 || gap > line * 1.2) return false;
  const overlap = Math.min(a.box.x + a.box.w, b.box.x + b.box.w) - Math.max(a.box.x, b.box.x);
  return overlap >= Math.min(a.box.w, b.box.w) * 0.5;
}

function boxAround(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/**
 * Pieces of one text the OCR read apart (the lines of a block split in two,
 * one line under the other, the first not ending its sentence): joined, so
 * that the voice says it in one go and with one voice.
 */
export function joinPieces(found: DetectedText[]): DetectedText[] {
  const out: DetectedText[] = [];
  for (const d of [...found].sort((a, b) => a.box.y - b.box.y)) {
    const i = out.findIndex((o) => continuedBy(o, d));
    if (i < 0) {
      out.push(d);
      continue;
    }
    const a = out[i];
    out[i] = {
      ...a,
      box: boxAround(a.box, d.box),
      area: a.area && d.area ? boxAround(a.area, d.area) : (a.area ?? d.area),
      text: `${a.text}\n${d.text}`,
      confidence: Math.min(a.confidence, d.confidence),
    };
  }
  return out;
}

/** The texts of a page as the voice says them: whole words, in sentence case (capitals are spelt out). */
export function spokenFrom(found: DetectedText[], lang: string): Bubble[] {
  const texts = found.flatMap((d) => {
    if (!/[\p{L}\p{N}]/u.test(d.text)) return [];
    // A sound effect drawn on the artwork (PAN, GRRRR): heard, not read out.
    // A word only shouted ("NON !") is said: its bubble's outline may not have been found.
    if (!d.area && isDrawnEffect(d.text, false)) return [];
    // The site's address lettered over a bubble: the bubble is still said.
    const text = withoutWatermark(d.text);
    return text ? [{ ...d, text }] : [];
  });
  return joinPieces(texts).map((d) => ({
    id: uid(),
    x: d.box.x,
    y: d.box.y,
    w: d.box.w,
    h: d.box.h,
    area: d.area,
    original: d.text,
    translation: prepareForTranslation(d.text, lang),
    confidence: Math.round(d.confidence),
    asDrawn: true,
  }));
}

/** Empty rows at the start of `busy` (at its end when `fromEnd`). */
export function emptyRows(busy: ArrayLike<number>, fromEnd = false): number {
  let n = 0;
  while (n < busy.length && busy[fromEnd ? busy.length - 1 - n : n] <= 1) n++;
  return n;
}

/** Rows of the neighbouring images looked at for a bubble cut by the join, in widths. */
const JOIN_LOOK = 1.2;

/**
 * How many rows of a neighbouring image are read with a page: those before
 * the first gutter from the join (empty rows as many as between two panels),
 * so that a bubble cut by the join is read whole. `busy` (rowBusy) goes from
 * the join outwards; `lead` is the page's own empty rows at the join. None
 * when the join lies in a gutter; at most JOIN_LOOK widths.
 */
export function rowsToGutter(busy: ArrayLike<number>, W: number, lead: number): number {
  const band = Math.max(12, Math.round(W * 0.03));
  if (lead >= band) return 0;
  const max = Math.min(busy.length, Math.round(W * JOIN_LOOK));
  let run = lead;
  for (let i = 0; i < max; i++) {
    if (busy[i] > 1) run = 0;
    else if (++run >= band) return Math.max(0, i + 1 - run);
  }
  return max;
}

/**
 * The texts read on a page joined with the last `up` rows of the image above
 * it (and the first rows of the one below): those that begin on the page, in
 * its own coordinates, cut at its end. A text begun above is said with the
 * page above, one begun below with the page below: each once, whole.
 */
export function ownTexts(bubbles: Bubble[], up: number, H: number): Bubble[] {
  const clip = <T extends { y: number; h: number }>(b: T): T => {
    const y = Math.max(0, b.y);
    return { ...b, y, h: Math.max(1, Math.min(b.y + b.h, H) - y) };
  };
  return bubbles
    .filter((b) => b.y >= up && b.y < up + H)
    .map((b) => {
      const here = shiftBubble(b, -up);
      return { ...clip(here), area: here.area && clip(here.area) };
    });
}

const reading = new Map<string, Promise<Page>>();

/**
 * The page with its texts, read by the local OCR when missing (once at a
 * time per page). `lang` is the language they are in (textLanguage);
 * `around`, the pages before and after it, for a bubble cut between them.
 */
export function ensureText(page: Page, chapter: Chapter, lang: string, around: Around = {}, signal?: AbortSignal): Promise<Page> {
  if (!needsText(page, chapter)) return Promise.resolve(page);
  let job = reading.get(page.id);
  if (!job) {
    // Read ahead while the page before was said: the copy in hand may not show it yet.
    job = getPage(page.id)
      .then((fresh) => (fresh && !needsText(fresh, chapter) ? fresh : readText(page, lang, around)))
      .finally(() => reading.delete(page.id));
    reading.set(page.id, job);
  }
  return stoppable(job, signal);
}

async function readText(page: Page, lang: string, around: Around): Promise<Page> {
  const start = performance.now();
  const { width: W, height: H } = page;
  /** The page before or after, when its image goes on from this one (as wide). */
  const beside = (p?: Page) => (p && p.status === 'done' && Math.abs(p.width - W) <= 2 ? p : undefined);
  const edge = Math.min(H, Math.max(12, Math.round(W * 0.03)));
  const prev = beside(around.prev);
  const next = beside(around.next);
  /** How many rows of a page beside it a bubble cut by their join takes. */
  const taken = async (p: Page | undefined, above: boolean): Promise<number> => {
    if (!p) return 0;
    const far = Math.min(p.height, Math.round(W * JOIN_LOOK));
    const there: PageRows = { page: p, from: above ? p.height - far : 0, at: above ? 0 : edge, h: far };
    const here: PageRows = { page, from: above ? 0 : H - edge, at: above ? far : 0, h: edge };
    try {
      const image = await openRows([there, here], W, far + edge);
      try {
        const { busy } = await rowsOf(image);
        return above ? rowsToGutter(busy.slice(0, far).reverse(), W, emptyRows(busy.subarray(far))) : rowsToGutter(busy.subarray(edge), W, emptyRows(busy.subarray(0, edge), true));
      } finally {
        image.close();
      }
    } catch {
      return 0;
    }
  };
  const up = await taken(prev, true);
  const down = await taken(next, false);
  const rows: PageRows[] = [{ page, from: 0, at: up, h: H }];
  // What a bubble cut at its top or bottom holds on the images around it.
  if (prev && up > 0) rows.push({ page: prev, from: prev.height - up, at: 0, h: up });
  if (next && down > 0) rows.push({ page: next, from: 0, at: up + H, h: down });
  const image = await (rows.length > 1 ? openRows(rows, W, up + H + down) : openPage(page));
  let bubbles: Bubble[];
  try {
    bubbles = ownTexts(spokenFrom(await ocrPage(image, lang, { minConfidence: getSettings().minConfidence }), lang), up, H);
  } finally {
    image.close();
  }
  logInfo('voix', `Page ${page.index + 1} lue pour la voix (OCR local, sans traduction) : ${bubbles.length} texte(s)`, {
    taille: `${page.width}×${page.height}`,
    ...(up > 0 || down > 0 ? { raccords: `${up} px au-dessus, ${down} px en dessous` } : {}),
    langue: lang,
    ms: since(start),
  });
  // A direction made while the page had no text (or other texts) is made again.
  const patch = { bubbles, textRead: textVersion(), direction: undefined };
  return (await patchPage(page.id, patch)) ?? { ...page, ...patch };
}

export function startChapter(chapterId: string, opts: StartOptions = {}): Promise<void> {
  if (isRunning(chapterId)) return Promise.resolve();
  const controller = new AbortController();
  controllers.set(chapterId, controller);
  // Chapters are processed one after the other (the AI's rate limits and the
  // phone's memory are shared): a second one waits its turn, and says so.
  setJob(chapterId, { running: true, queued: true, done: 0, failed: 0, total: 0, phase: 'idle', message: undefined, pageIndex: null, device: false, report: undefined });
  const run = ocrQueue.then(async () => {
    setJob(chapterId, { queued: false });
    noteUnderWay([chapterId], true);
    const chapter = await getChapter(chapterId);
    if (!chapter) {
      // Deleted while it waited its turn.
      setJob(chapterId, { running: false, phase: 'idle' });
      controllers.delete(chapterId);
      return;
    }
    const pages = await getPages(chapterId);
    const todo = pages.filter((p) => (opts.pageIds ? opts.pageIds.includes(p.id) : p.status !== 'done'));
    setJob(chapterId, { total: todo.length });
    const jobStart = performance.now();
    // The provider whose quota of the day ran out, taken back once renewed.
    resumeAfterQuota();
    const st = getSettings();
    logInfo('job', `Traitement de « ${chapter.title} » : ${todo.length} page(s)${opts.translateOnly ? ' (retraduction)' : ''}`, {
      de: chapter.sourceLang,
      vers: chapter.targetLang,
      lecture: visionEnabled() ? 'IA' : 'OCR local',
      traduction: st.provider,
      modèle: visionEnabled() || st.provider === 'llm' ? st.llm.model : undefined,
    });
    setOcrStatusListener((message, progress) =>
      setJob(chapterId, {
        phase: 'download',
        message: progress !== undefined ? `${message} ${Math.round(progress * 100)}%` : message,
      }),
    );
    // Already in the target language: nothing to read nor translate.
    const asIs = async (): Promise<boolean> => {
      if (opts.proofreadOnly || !sameLanguage(chapter.sourceLang, chapter.targetLang)) return false;
      await readAsIs(chapter);
      setOcrStatusListener(null);
      setJob(chapterId, { running: false, phase: 'idle', pageIndex: null, message: undefined });
      controllers.delete(chapterId);
      return true;
    };
    if (await asIs()) return;
    // Local OCR needs the language up front; the AI vision mode reports it itself.
    if (chapter.sourceLang === AUTO && todo.length > 0 && !visionEnabled() && !opts.translateOnly) {
      const dStart = performance.now();
      const code = await detectChapterLanguage(chapter, pages, controller.signal);
      logInfo('ocr', `Langue détectée : ${code}`, { ms: since(dStart) });
      chapter.sourceLang = code;
      chapter.autoSource = true;
      await patchChapter(chapterId, { sourceLang: code, autoSource: true });
      if (await asIs()) return;
    }
    let done = 0;
    let failed = 0;
    let stopped = false;
    // AI reading: two pages at once. A page mostly waits for the provider
    // (3 to 30 s an answer), so the chapter takes about half the time; the
    // pace of requests stays under the provider's limit (see paceRequest).
    const parallel = visionEnabled() && !opts.translateOnly ? PAGE_PARALLEL : 1;
    // The chapter read as one strip cut between panels, by the AI and by the
    // local OCR alike: a bubble the site cut between two images is read whole.
    const strip = !opts.translateOnly && !opts.proofreadOnly && todo.length > 0;
    // Passages of the AI can be taller (fewer requests); the local OCR keeps the usual height.
    const passage = visionEnabled() ? passageScale() : 1;
    let nextPage = 0;
    // Short pages read by the AI two or three at a time (one request).
    // AI reading: the pages put back end to end and cut again between panels
    // (see planChunks), each stretch read by one request.
    type Unit = { page: Page } | { chunk: Chunk };
    let units: Unit[] = todo.map((page) => ({ page }));
    const pending = new Map<string, { bubbles: Bubble[]; need: number; got: number; device?: boolean }>();
    const solo = new Set<string>();
    if (strip) {
      setJob(chapterId, { message: 'Préparation des pages…' });
      try {
        const runs: Page[][] = [];
        for (const p of todo) {
          const run = runs[runs.length - 1];
          const tail = run?.[run.length - 1];
          if (run && tail!.index + 1 === p.index && Math.abs(p.width - run[0].width) <= 2) run.push(p);
          else runs.push([p]);
        }
        const planned: Unit[] = [];
        for (const run of runs) {
          // One page of an ordinary height: read as it is (with its neighbours joined if a bubble crosses).
          if (run.length === 1 && run[0].height <= run[0].width * GROUP_MAX_RATIO * passage) {
            planned.push({ page: run[0] });
            continue;
          }
          const profiles = await stripProfiles(run, controller.signal);
          for (const chunk of planChunks(run.map((page, i) => ({ page, ...profiles[i] })), run[0].width, passage)) planned.push({ chunk });
        }
        units = planned;
        for (const u of units) {
          if (!('chunk' in u)) continue;
          for (const sg of u.chunk.segments) {
            const a = pending.get(sg.page.id) ?? { bubbles: [], need: 0, got: 0 };
            a.need++;
            pending.set(sg.page.id, a);
          }
        }
        const nChunks = units.filter((u) => 'chunk' in u).length;
        logInfo('job', `Chapitre recollé en une bande et recoupé entre les cases : ${nChunks} passage(s) pour ${todo.length} page(s)`);
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        logWarn('job', `Découpage entre les cases impossible, pages lues une à une : ${(err as Error).message.slice(0, 120)}`);
        units = todo.map((page) => ({ page }));
        pending.clear();
      }
      setJob(chapterId, { message: undefined });
    }
    // The free quota of the day spent: another provider set up in Réglages
    // goes on with the chapter (see backup.ts). Each provider takes over
    // once at most, so this always ends. The model gone from its provider
    // (they retire them without notice): another one of the account takes its
    // place, for good.
    const takeOver = async (err: unknown): Promise<boolean> => {
      if (controller.signal.aborted) return false;
      if (isModelGone(err)) {
        const old = getSettings().llm.model;
        const model = await replaceGone(visionEnabled());
        if (model && model !== old) logWarn('job', `Le modèle ${old} n’existe plus chez ce fournisseur : ${model} prend sa place`);
        return model !== undefined && !controller.signal.aborted;
      }
      if (!isDailyQuota(err)) return false;
      const before = getSettings().llm.preset;
      const label = switchToBackup();
      if (!label) return false;
      if (getSettings().llm.preset !== before)
        logWarn('job', `Quota gratuit du jour épuisé chez ${LLM_PRESETS.find((p) => p.id === before)?.label ?? before} : la traduction continue avec ${label}`, { modèle: getSettings().llm.model });
      return true;
    };
    const doUnit = async (unit: Unit): Promise<'next' | 'stop'> => {
      if ('page' in unit) return doPage(unit.page);
      const pages = unit.chunk.segments.map((sg) => sg.page).filter((p) => !solo.has(p.id));
      if (pages.length === 0) return 'next';
      setJob(chapterId, { pageIndex: pages[0].index, phase: 'ocr' });
      for (const p of pages) if (p.status !== 'ocr') await patchPage(p.id, { status: 'ocr', error: undefined });
      try {
        const { per, engine, device } = await processChunk(unit.chunk, chapter, controller.signal);
        for (const p of pages) {
          const a = pending.get(p.id)!;
          a.bubbles.push(...(per.get(p.id) ?? []));
          a.device ||= device;
          a.got++;
          if (a.got < a.need) continue;
          // (Read again, a page has other texts: the way the old ones were to be said goes.)
          await patchPage(p.id, { bubbles: a.bubbles, status: 'done', stalled: 0, direction: undefined, readBy: a.device ? 'device' : undefined });
          rememberSpeakers(chapter.title, a.bubbles);
          done++;
        }
        setJob(chapterId, { done, engine: engine ?? 'llm', message: undefined });
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          for (const p of pages) await patchPage(p.id, { status: 'pending' });
          return 'stop';
        }
        if (err instanceof TranslateError && err.fatal) {
          if (await takeOver(err)) return doUnit(unit);
          for (const p of pages) await patchPage(p.id, { status: 'pending', error: undefined });
          logError('job', `Traduction arrêtée à la page ${pages[0].index + 1} : ${(err as Error).message}`, { chapitre: chapter.title });
          setJob(chapterId, { report: { key: 'reader.report.stopped', vars: { why: (err as Error).message } } });
          stopped = true;
          return 'stop';
        }
        // Read page by page instead (a refusal of the content filter, an
        // answer that never came…): each page then takes its own way.
        logWarn('job', `Pages ${pages[0].index + 1} à ${pages[pages.length - 1].index + 1} lues une à une : ${(err as Error).message.slice(0, 120)}`);
        for (const p of pages) {
          if (pending.get(p.id)!.got >= pending.get(p.id)!.need) continue;
          solo.add(p.id);
          if ((await doPage(p)) === 'stop') return 'stop';
        }
        return 'next';
      }
      await refreshStats(chapterId);
      return 'next';
    };
    const doPage = async (page: Page): Promise<'next' | 'stop'> => {
      try {
        let engine: string | undefined;
        if (opts.translateOnly && page.bubbles.length > 0) {
          setJob(chapterId, { pageIndex: page.index, phase: 'translate' });
          await patchPage(page.id, { status: 'translating', error: undefined });
          const result = await translateBubbles(page.bubbles, chapter, controller.signal);
          engine = result.engine;
          await patchPage(page.id, { bubbles: result.bubbles, status: 'done', stalled: 0 });
        } else {
          engine = await processPage(page, chapter, controller.signal);
        }
        done++;
        setJob(chapterId, { done, engine, message: undefined });
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          await patchPage(page.id, { status: page.bubbles.length ? 'done' : 'pending' });
          return 'stop';
        }
        const message = (err as Error).message || String(err);
        if (err instanceof TranslateError && err.fatal) {
          if (await takeOver(err)) return doPage(page);
          // The next pages would be refused the same way: they wait, untouched.
          await patchPage(page.id, { status: page.bubbles.length ? 'done' : 'pending', error: undefined });
          logError('job', `Traduction arrêtée à la page ${page.index + 1} : ${message}`, { chapitre: chapter.title });
          setJob(chapterId, { report: { key: 'reader.report.stopped', vars: { why: message } } });
          stopped = true;
          return 'stop';
        }
        failed++;
        logError('job', `Page ${page.index + 1} en erreur : ${message}`, { chapitre: chapter.title });
        await patchPage(page.id, { status: 'error', error: message });
        setJob(chapterId, { failed, message });
      }
      await refreshStats(chapterId);
      return 'next';
    };
    // The translations read again by the AI as the chapter goes (typos and
    // words left untranslated, which the reading of one image lets through):
    // a batch as soon as enough lines are done in a row, the rest at the
    // end. Done only at the end, a chapter read or exported meanwhile kept
    // its mistakes ("JE CRYAIS", fixed half a minute after the export).
    const proofreads = !opts.proofreadOnly && (visionEnabled() || st.provider === 'llm');
    const proofed = new Set<string>();
    let proofing: Promise<unknown> = Promise.resolve();
    const proofreadSoFar = async (last: boolean): Promise<number> => {
      const known = await standings(chapterId);
      const batch: string[] = [];
      let lines = 0;
      for (const { id } of todo) {
        const page = known.get(id);
        if (!page || proofed.has(id)) continue;
        // In reading order, up to the first page not done yet.
        if (page.status !== 'done' && page.status !== 'error') {
          if (last) continue;
          break;
        }
        batch.push(id);
        lines += page.lines;
      }
      if (batch.length === 0 || (!last && lines < PROOFREAD_BATCH)) return 0;
      batch.forEach((id) => proofed.add(id));
      return proofreadChapter(chapter, batch, controller.signal, !last);
    };
    const startedAt = Date.now();
    let sameFound = false;
    const worker = async (n: number) => {
      while (nextPage < units.length && !controller.signal.aborted && !stopped) {
        // The provider refused a request for going too fast: one page at a
        // time while it does (two at once only made both wait, refused).
        // Three quiet minutes later, two again: a single refusal kept the
        // rest of the chapter, sometimes 100 pages, one page at a time.
        if (n > 0 && lastRateLimitAt() >= startedAt && Date.now() - lastRateLimitAt() < 180_000) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 15_000);
            controller.signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
          });
          continue;
        }
        const unit = units[nextPage++];
        if ((await doUnit(unit)) === 'stop') return;
        // The AI said the chapter is already in the target language: the rest is not sent.
        if (!opts.translateOnly && !opts.proofreadOnly && sameLanguage(chapter.sourceLang, chapter.targetLang)) {
          sameFound = true;
          controller.abort();
          return;
        }
        if (proofreads && nextPage < units.length)
          proofing = proofing.then(() =>
            proofreadSoFar(false).catch((err) => {
              if ((err as Error).name !== 'AbortError') logWarn('job', `Relecture en cours de route non faite : ${(err as Error).message.slice(0, 120)}`);
            }),
          );
      }
    };
    if (opts.proofreadOnly) done = todo.length;
    else if (opts.translateOnly && proofreads) {
      const again = async (): Promise<void> => {
        try {
          await retranslateChapter(chapter, todo, controller.signal, (n, page) => setJob(chapterId, { done: n, pageIndex: page.index, phase: 'translate' }));
          for (const p of todo) if (p.status !== 'done') await patchPage(p.id, { status: 'done', error: undefined });
          done = todo.length;
          setJob(chapterId, { done, engine: 'llm', message: undefined });
        } catch (err) {
          if ((err as Error).name === 'AbortError') return;
          if (await takeOver(err)) return again();
          // The translations there were stay.
          stopped = true;
          logError('job', `Retraduction arrêtée : ${(err as Error).message}`, { chapitre: chapter.title });
          setJob(chapterId, { report: { key: 'reader.report.stopped', vars: { why: (err as Error).message } } });
        }
      };
      await again();
    } else await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, (_, n) => worker(n)));
    await proofing;
    if (sameFound) {
      await readAsIs(chapter);
      setOcrStatusListener(null);
      setJob(chapterId, { running: false, phase: 'idle', pageIndex: null, message: undefined });
      controllers.delete(chapterId);
      return;
    }
    if (done > 0 && !opts.proofreadOnly && !controller.signal.aborted && !stopped) {
      await translateLeftOut(chapter, todo.map((p) => p.id), controller.signal).catch((err) => {
        if ((err as Error).name !== 'AbortError') logWarn('job', `Textes sans traduction : ${(err as Error).message.slice(0, 120)}`);
      });
    }
    if (done > 0 && !controller.signal.aborted && !stopped && (visionEnabled() || st.provider === 'llm')) {
      setJob(chapterId, { phase: 'translate', pageIndex: null, message: 'Relecture des traductions…' });
      try {
        const fixed = opts.proofreadOnly ? await proofreadChapter(chapter, todo.map((p) => p.id), controller.signal) : await proofreadSoFar(true);
        setJob(chapterId, { message: undefined });
        if (opts.proofreadOnly) setJob(chapterId, { report: fixed > 0 ? { key: 'reader.report.proofread', vars: { n: fixed } } : { key: 'reader.report.proofread.none' } });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          logWarn('job', `Relecture non faite : ${(err as Error).message.slice(0, 120)}`);
          setJob(chapterId, { message: undefined });
          if (opts.proofreadOnly) setJob(chapterId, { report: { key: 'reader.report.proofread.failed', vars: { why: (err as Error).message.slice(0, 120) } } });
        }
      }
    }
    // Pages read without the AI, its provider reading no image: they can be read again once it does.
    const now = await standings(chapterId);
    const byDevice = opts.translateOnly || opts.proofreadOnly ? 0 : todo.filter((p) => now.get(p.id)?.byDevice).length;
    if (byDevice > 0 && !jobs.get(chapterId)?.report) setJob(chapterId, { report: { key: 'reader.report.device', vars: { n: byDevice } } });
    await refreshStats(chapterId);
    logInfo('job', `Fin de « ${chapter.title} » : ${done} page(s) faite(s), ${failed} en erreur${controller.signal.aborted || stopped ? ', arrêté' : ''}`, {
      ms: since(jobStart),
    });
    setOcrStatusListener(null);
    setJob(chapterId, { running: false, phase: 'idle', pageIndex: null });
    controllers.delete(chapterId);
  });
  ocrQueue = run.catch(() => undefined);
  const settled = run.catch((err) => {
    setOcrStatusListener(null);
    controllers.delete(chapterId);
    // Stopped by the reader while it was getting ready: not an error to show.
    setJob(chapterId, { running: false, phase: 'idle', message: (err as Error).name === 'AbortError' ? undefined : (err as Error).message });
  });
  runs.set(chapterId, settled);
  void settled.then(() => {
    noteUnderWay([chapterId], false);
    if (runs.get(chapterId) === settled) runs.delete(chapterId);
  });
  return settled;
}
