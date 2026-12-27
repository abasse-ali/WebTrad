/**
 * The work on the pages asked by the app: finding their texts, taking the
 * letters off the drawing, reading them. It is done on a thread of its own:
 * a page took a second or two of the screen's, which stood still meanwhile
 * (every page of a chapter translated while another part of it was read).
 * Where there is no such thread (an old browser), it is done here, as before.
 */
import { setAppSide, type ChapterOf } from './appside';
import { getPage } from './db';
import { canvasToBlob, context2d, createCanvas, decodeImage, type DecodedImage } from './image';
import { logInfo, logWarn } from './log';
import type { Erased } from './layout';
import type { Look } from './looks';
import type { JobArgs, JobName, JobResult, Rows } from './pagejobs';
import { PagesThread, type Port, type SentPart } from './pagelink';
import { services } from './services';
import type { Box } from './text';
import type { Drawn, Known } from './tint';
import type { Tinted } from './tintpage';
import type { Bubble, Page } from './types';
import type { DetectedText, PageOcrOptions } from './ocr';
import type { Joined, VisionOptions } from './vision';

setAppSide(services);

/** The picture of a page, of some rows of it, or of several pages one under the other. To be closed. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  close(): void;
}

/** Where a picture is: on the thread, or here. */
interface Held extends Picture {
  thread?: PagesThread;
  id: number;
  here?: DecodedImage;
}

/** A page, or a file that is not one. */
type Source = Page | { blob: Blob };

/** Some rows of a page, and where they go in a picture. */
export interface PageRows {
  page: Source;
  from: number;
  at: number;
  h: number;
}

const NEVER = new AbortController().signal;
/** The thread, and the memory of what it did, are given back once nothing was asked of it for that long. */
const IDLE = 60_000;
/** The thread that has not said it works by then does not. */
const HELLO = 8_000;

let thread: Promise<PagesThread | null> | undefined;
let end: (() => void) | undefined;
let busy = 0;
let idle: ReturnType<typeof setTimeout> | undefined;

function taken(): void {
  busy++;
  clearTimeout(idle);
}

function freed(): void {
  if (--busy > 0) return;
  clearTimeout(idle);
  idle = setTimeout(() => end?.(), IDLE);
}

async function start(): Promise<PagesThread | null> {
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') return null;
  let worker: Worker | undefined;
  try {
    const { default: PagesWorker } = await import('./pages.worker?worker&inline');
    worker = new PagesWorker();
    const link = new PagesThread(worker as unknown as Port, services);
    const stop = (why: string) => {
      worker?.terminate();
      link.lost(new Error(why));
      thread = end = undefined;
    };
    worker.onerror = (e) => {
      logWarn('ocr', `Le fil des pages s’est arrêté : ${(e.message || 'erreur').slice(0, 160)}`);
      stop(e.message || 'worker');
    };
    await works(link);
    end = () => stop('idle');
    return link;
  } catch (err) {
    worker?.terminate();
    logWarn('ocr', `Pas de fil à part pour les pages : ${(err as Error).message.slice(0, 160)}`);
    return null;
  }
}

/** A small picture sent, looked at and closed: the thread can do what is asked of it. */
async function works(link: PagesThread): Promise<void> {
  const canvas = createCanvas(16, 16);
  const c = context2d(canvas);
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, 16, 16);
  c.fillStyle = '#000000';
  c.fillRect(4, 4, 8, 8);
  const bytes = await (await canvasToBlob(canvas)).arrayBuffer();
  const late = new Promise<never>((_, failed) => setTimeout(() => failed(new Error('no answer')), HELLO));
  const tried = (async () => {
    const { picture } = await link.open([{ file: { bytes, type: 'image/jpeg' } }], { width: 16, height: 16 });
    const { busy: rows } = await link.run('rows', picture, NEVER, [false]);
    link.close(picture);
    if (rows.length !== 16 || rows[8] === 0 || rows[0] !== 0) throw new Error('images not drawn off the screen');
  })();
  await Promise.race([tried, late]);
}

const jobsHere = () => import('./pagejobs');

/** The file of a page, read again from storage when iOS lost the bytes held in memory. */
async function bytesOf(page: Source): Promise<ArrayBuffer> {
  try {
    return await page.blob.arrayBuffer();
  } catch (err) {
    page.blob = await storedImage(page, err);
    return page.blob.arrayBuffer();
  }
}

async function storedImage(page: Source, err: unknown): Promise<Blob> {
  if (!('id' in page)) throw err;
  const fresh = await getPage(page.id);
  if (!fresh) throw new Error(`Image de la page ${page.index + 1} illisible`);
  logWarn('job', `Image de la page ${page.index + 1} relue depuis le stockage`);
  return fresh.blob;
}

/** The image of a page decoded here (the image element of the document opens some the thread does not). */
async function decodedHere(page: Source): Promise<DecodedImage> {
  try {
    return await decodeImage(page.blob);
  } catch (err) {
    page.blob = await storedImage(page, err);
    return decodeImage(page.blob);
  }
}

async function open(rows: (Omit<PageRows, 'from' | 'at' | 'h'> & Partial<PageRows>)[], size?: { width: number; height: number }): Promise<Picture> {
  taken();
  try {
    const link = await (thread ??= start());
    if (link) {
      const parts = async (file: (page: Source) => Promise<SentPart['file']>) => Promise.all(rows.map(async ({ page, ...where }): Promise<SentPart> => ({ ...where, file: await file(page) })));
      const opened = await link
        .open(await parts(async (page) => ({ bytes: await bytesOf(page), type: page.blob.type || 'image/jpeg' })), size)
        .catch(async (err: Error) => {
          logInfo('ocr', `Image décodée à l’écran plutôt qu’à part : ${err.message.slice(0, 100)}`);
          const bitmaps = await parts(async (page) => {
            const image = await decodedHere(page);
            try {
              return await createImageBitmap(image.source as ImageBitmapSource);
            } finally {
              image.close();
            }
          });
          return link.open(bitmaps, size);
        });
      return held({ thread: link, id: opened.picture, width: opened.width, height: opened.height });
    }
    const { drawn } = await jobsHere();
    const here = await drawn(rows.map(({ page, ...where }) => ({ ...where, file: () => decodedHere(page) })), size);
    return held({ id: 0, here, width: here.width, height: here.height });
  } catch (err) {
    freed();
    throw err;
  }
}

/** Counted as being used until it is closed. */
function held(p: Omit<Held, 'close'>): Held {
  let closed = false;
  return {
    ...p,
    close() {
      if (closed) return;
      closed = true;
      if (p.thread) p.thread.close(p.id);
      else p.here?.close();
      freed();
    },
  };
}

/** The picture of a page (or of an image that is not one). */
export const openPage = (page: Source): Promise<Picture> => open([{ page }]);

/** A picture made of rows of several pages. */
export const openRows = (rows: PageRows[], width: number, height: number): Promise<Picture> => open(rows, { width, height });

/** Some rows of a picture, as a picture of their own. */
export async function cutRows(picture: Picture, top: number, height: number): Promise<Picture> {
  const from = picture as Held;
  taken();
  try {
    if (from.thread) {
      const cut = await from.thread.cut(from.id, top, height);
      return held({ thread: from.thread, id: cut.picture, width: cut.width, height: cut.height });
    }
    const here = (await jobsHere()).cutFrom(from.here!, top, height);
    return held({ id: 0, here, width: here.width, height: here.height });
  } catch (err) {
    freed();
    throw err;
  }
}

async function run<K extends JobName>(name: K, picture: Picture, signal: AbortSignal, args: JobArgs<K>, chapter?: ChapterOf): Promise<JobResult<K>> {
  const { thread: link, id, here } = picture as Held;
  if (link) return link.run(name, id, signal, args, chapter);
  const job = (await jobsHere()).pageJobs[name] as unknown as (image: DecodedImage, signal: AbortSignal, ...args: unknown[]) => Promise<JobResult<K>>;
  return job(here!, signal, ...args);
}

/** What a job on the thread needs to know of the chapter (here, the chapter itself: it is told its language). */
function brief(picture: Picture, chapter: ChapterOf): ChapterOf {
  if (!(picture as Held).thread) return chapter;
  const { id, title, sourceLang, targetLang, autoSource, layout } = chapter;
  return { id, title, sourceLang, targetLang, autoSource, layout };
}

/** The texts of a picture read and translated by the AI, or put in place (see vision.ts). */
export const visionPage = (picture: Picture, chapter: ChapterOf, signal: AbortSignal, context?: string, opts?: VisionOptions): Promise<Bubble[]> =>
  run('vision', picture, signal, [brief(picture, chapter), context, opts], chapter);

/** The texts of a picture read on the device. */
export const ocrPage = (picture: Picture, lang: string, { signal = NEVER, ...opts }: PageOcrOptions): Promise<DetectedText[]> => run('read', picture, signal, [lang, opts]);

/** The text inside a box, read on the device. */
export const ocrRegion = (picture: Picture, ...args: JobArgs<'readBox'>): Promise<JobResult<'readBox'>> => run('readBox', picture, NEVER, args);

/** The language of the texts of a picture; null when there is too little to tell. */
export const detectPageLanguage = (picture: Picture): Promise<string | null> => run('language', picture, NEVER, []);

/** Whether there is any text to read on a picture (a doubt is a yes). */
export const hasText = (picture: Picture, signal: AbortSignal): Promise<boolean> => run('hasText', picture, signal, []);

/** How busy each row of a picture is and, when `guarded`, those not to cut through. */
export const rowsOf = (picture: Picture, guarded = false): Promise<Rows> => run('rows', picture, NEVER, [guarded]);

/** Whether a bubble goes on past the end of a page. */
export const cutAtEnd = (picture: Picture): Promise<boolean> => run('cutAtEnd', picture, NEVER, []);

/** The bubbles cut by the break between two pages, read as one (see vision.ts). */
export const joinCut = (picture: Picture, chapter: ChapterOf, signal: AbortSignal, at: number, { height, bubbles }: { height: number; bubbles: Bubble[] }, context?: string): Promise<Joined> =>
  run('joinCut', picture, signal, [brief(picture, chapter), at, { height, bubbles: light(bubbles) }, context], chapter);

/** Something done on one picture, opened for it. */
async function on<T>(source: Source, job: (picture: Picture) => Promise<T>): Promise<T> {
  const picture = await openPage(source);
  try {
    return await job(picture);
  } finally {
    picture.close();
  }
}

/** The texts without the pictures of what is under them: a job that does not need them is sent less. */
const light = (bubbles: Bubble[]): Bubble[] => bubbles.map(({ patch: _, ...b }) => b);

/** What is around each text of a page, by bubble id (see looks.ts). */
export async function looksOf(page: Page, items: Bubble[]): Promise<Map<string, Look>> {
  if (items.length === 0) return new Map();
  return on(page, (picture) => run('looks', picture, NEVER, [light(items), light(page.bubbles)]));
}

/** Whether a page is in black and white. */
export const greyPage = (page: Page): Promise<boolean> => on(page, (picture) => run('grey', picture, NEVER, []));

/** The layer that colours a page without the letters `erased` from it (see tintpage.ts); null: it has its own colours; undefined: not made. */
export const tintPage = (page: Page, erased: Erased[], drawn: Drawn, signal: AbortSignal): Promise<Tinted | null | undefined> =>
  on(page, (picture) => run('tint', picture, signal, [erased, drawn]));

/** A page in small in each of the palettes `drawn.tried` (see tintpage.ts); none: it has its own colours; undefined: not made. */
export const tryPalettes = (page: Page, erased: Erased[], drawn: Drawn): Promise<string[] | undefined> => on(page, (picture) => run('palettes', picture, NEVER, [erased, drawn]));

/** What is known of the colours of a series after a picture of it (see tintpage.ts); undefined: nothing more. */
export const studyPage = (source: Page | { blob: Blob }, drawn: Drawn): Promise<Known | undefined> => on(source, (picture) => run('study', picture, NEVER, [drawn]));

/** A strip of pages with its texts numbered, for the AI (see numbered.ts). */
export const numbered = (picture: Picture, places: Box[]): Promise<{ image: string; arrows: number }> => run('numbered', picture, NEVER, [places]);

/** Small cover for the library: top part of the first page. */
export const makeThumbnail = (blob: Blob): Promise<string> => on({ blob }, (picture) => run('thumbnail', picture, NEVER, []));

/** Library artwork: the image cropped to a 3:4 card. */
export const makeCover = (blob: Blob, width: number): Promise<string> => on({ blob }, (picture) => run('cover', picture, NEVER, [width]));
