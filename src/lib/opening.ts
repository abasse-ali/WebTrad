/**
 * A chapter is got ready before its screen takes the place of the one before:
 * its record, the pages around the place where it was left, and their images,
 * decoded. The reader shows them from its first instant. It came black, then
 * empty, then with a page, more than half a second later: the images of the
 * whole chapter were read first. The other pages are read once it is there
 * (hooks.ts).
 */
import { inColour } from './colour';
import { getChapter, getPages, getPagesById, onDbChange, pageKeys } from './db';
import { facesNeeded, loadFaces } from './faces';
import { fontsReady } from './fonts';
import { pageUrl, forgetPageUrls } from './pageurls';
import { loadPosition, placeToOpen } from './progress';
import { getSettings } from './settings';
import type { Chapter, Page } from './types';
import { openedByVoice } from './voicerun';

export interface Opening {
  chapter: Chapter;
  /** Where it opens: a page, and how far into it; null: at its top. */
  at: { page: number; offset: number } | null;
  /**
   * Its pages. When their sizes are known all of them are there, those not
   * read yet hollow: nothing moves once they are. Else only the first ones.
   */
  column: Page[];
  /** The pages of the first screen. */
  first: ReadonlySet<string>;
  /** The pages still to read, in the order to do it. */
  rest: string[];
  /** Those changed since they were read (null: all of them). */
  changed: Set<string> | null;
}

/** Width of the column on a wide screen (styles.css). */
const COLUMN = 900;
/** Heights of the screen read ahead, after the first one. */
const AHEAD = 2;
/** What was got ready and not opened is let go after this long. */
const KEPT = 20_000;

const NO_IMAGE = new Blob([]);

/** A page of which only the size is known yet. */
const hollow = (chapterId: string, id: string, index: number, width: number, height: number): Page => ({
  id,
  chapterId,
  index,
  name: '',
  width,
  height,
  blob: NO_IMAGE,
  status: 'done',
  bubbles: [],
  hollow: true,
});

/** The pages in the order of the chapter, with those just read in their place. */
export function withRead(column: Page[], read: Page[]): Page[] {
  const byId = new Map(read.map((p) => [p.id, p]));
  const kept = column.map((p) => {
    const fresh = byId.get(p.id);
    byId.delete(p.id);
    return fresh ?? p;
  });
  return byId.size > 0 ? [...kept, ...byId.values()].sort((a, b) => a.index - b.index) : kept;
}

/** The height the pages take on this screen, from a page on (in heights of the screen). */
function* heights(column: Page[], from: number, offset: number): Generator<[page: Page, top: number]> {
  const width = Math.min(window.innerWidth, COLUMN);
  let top = 0;
  for (const p of column.slice(from)) {
    yield [p, top];
    top += (width * p.height) / p.width / window.innerHeight;
    if (p.index === from) top -= (offset * width * p.height) / p.width / window.innerHeight;
  }
}

async function open(id: string): Promise<Opening | null> {
  const [chapter, keys] = await Promise.all([getChapter(id), pageKeys(id), fontsReady()]);
  if (!chapter) return null;
  const at = openedByVoice(id) ? null : placeToOpen(loadPosition(id));
  const ids = chapter.pageIds;
  const listed = new Set(ids);
  const start = Math.max(0, Math.min(at?.page ?? 0, ids.length - 1));
  let column: Page[];
  let rest: string[] = [];
  if (listed.size !== ids.length || keys.length !== ids.length || !keys.every((k) => listed.has(k))) {
    // The record does not say which pages there are.
    column = await getPages(id);
  } else {
    const { sizes } = chapter;
    let near: string[];
    if (sizes?.length === ids.length * 2) {
      column = ids.map((page, i) => hollow(id, page, i, sizes[i * 2], sizes[i * 2 + 1]));
      near = [...heights(column, start, at?.offset ?? 0)].filter(([, top]) => top < 1 + AHEAD).map(([p]) => p.id);
      if (start > 0) near.push(ids[start - 1]);
      column = withRead(column, await getPagesById(near));
      // Those after first, as they will be read.
      rest = [...ids.slice(start), ...ids.slice(0, start).reverse()].filter((page) => !near.includes(page));
    } else {
      column = await getPagesById(ids.slice(0, start + 1));
      for (let k = start + 1; k < ids.length && [...heights(column, start, at?.offset ?? 0)].at(-1)![1] < AHEAD; k += 2) column = withRead(column, await getPagesById(ids.slice(k, k + 2)));
      rest = ids.slice(column.length);
    }
    // Numbered otherwise than in the list.
    if (column.some((p) => p.id !== ids[p.index])) [column, rest] = [await getPages(id), []];
  }
  // The images of the first screen are decoded before it shows, those after it meanwhile.
  const first = new Set<string>();
  const decoded: Promise<unknown>[] = [];
  const ahead = (src: string) => {
    const image = new Image();
    image.src = src;
    images.push(image);
    return image.decode().catch(() => undefined);
  };
  const colour = chapter.grey === true && inColour(chapter.title);
  for (const [p, top] of heights(column, start, at?.offset ?? 0)) {
    if (p.hollow || top >= 1 + AHEAD) break;
    const done = Promise.all([ahead(pageUrl(p)!), colour && p.tint?.layer && ahead(p.tint.layer)]);
    if (top >= 1) continue;
    first.add(p.id);
    decoded.push(done);
  }
  // The letters of their texts too.
  const { font } = getSettings();
  decoded.push(loadFaces(facesNeeded(column.filter((p) => first.has(p.id)).flatMap((p) => p.bubbles), font)));
  void loadFaces(facesNeeded(column.flatMap((p) => p.bubbles), font));
  await Promise.all(decoded);
  return { chapter, at, column, first, rest, changed: new Set() };
}

interface Ready {
  id: string;
  ready: Promise<Opening | null>;
  value?: Opening | null;
  /** A reader shows it. */
  taken?: boolean;
}

let last: Ready | undefined;
/** Held, decoded, until the reader shows them. */
let images: HTMLImageElement[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function letGo(): void {
  if (last && !last.taken) forgetPageUrls(last.id);
  last = undefined;
  images = [];
}

/** Gets a chapter ready to be opened. */
export function prepareChapter(id: string): Promise<Opening | null> {
  // Already done, or being done, since the finger touched its link.
  if (last?.id === id && !last.taken && (last.value === undefined || last.value?.changed?.size === 0)) return last.ready;
  letGo();
  const ready = open(id)
    .catch(() => null)
    .then((value) => (mine.value = value));
  const mine: Ready = (last = { id, ready });
  clearTimeout(timer);
  timer = setTimeout(() => last === mine && letGo(), KEPT);
  return ready;
}

/** What was got ready for this chapter, for its reader. */
export function takeOpening(id: string): Opening | undefined {
  if (last?.id !== id || !last.value) return undefined;
  last.taken = true;
  return last.value;
}

// What changes between the reading of the pages and the moment the reader follows them itself.
onDbChange(({ chapterId, pageId, record }) => {
  const opening = last?.value;
  if (!opening || record || (chapterId !== null && chapterId !== last!.id)) return;
  if (pageId) opening.changed?.add(pageId);
  else opening.changed = null;
});
