/**
 * Downloading the pages of a chapter: all of them. A page that does not come
 * the first time (the website is slow, or refuses for a moment because too
 * much was asked at once) used to be left out without a word, and the chapter
 * was read with holes in it. It is asked for again, another way too; what
 * still does not come is given back with its place, to be tried later and
 * shown to the reader (see complete.ts).
 */
import { logInfo, logWarn } from './log';
import { checkedImage, fetchImage, ImportError, pause, type ImageGot } from './net';
import { fileName, numberedPages } from './pick';
import { downloadNatively, isNativeApp, readFile } from './plugin';

export interface ImportedImage {
  name: string;
  blob: Blob;
  width?: number;
  height?: number;
  /** Place among the images of the website's page (from 1) and address, for a page that came from one. */
  n?: number;
  src?: string;
}

/** A page the website shows and that could not be downloaded. */
export interface MissingPage {
  n: number;
  url: string;
}

export interface Candidate {
  url: string;
  /** Found in the page of a chapter (not given by the reader): small images are icons or ads. */
  fromPage: boolean;
  referer?: string;
}

export interface Downloaded {
  images: ImportedImage[];
  missing: MissingPage[];
}

export interface DownloadOptions {
  proxy: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Look for the pages the website has not shown yet (see furtherPages). */
  further?: boolean;
  /** The other pages of the chapter, when only some are downloaded: their width tells a slice from an icon. */
  usual?: { width: number; height: number }[];
  /** Waits before each try (tests). */
  waits?: number[];
}

/** Before each try: the websites that refuse for a moment accept again after a few seconds. */
const WAITS = [0, 1500, 3000, 8000];
/** Pages the website has not shown, asked for by their number: at most this many. */
const MOST_MORE = 200;
/** Lower than this, an image is a spacer. */
const LEAST_HEIGHT = 16;

interface Slot extends Candidate {
  place: number;
  got?: ImageGot;
}

/** The width of most pages of a chapter. */
export function usualWidth(sizes: { width: number; height: number }[]): number {
  const rows = new Map<number, number>();
  for (const s of sizes) if (s.width >= 300) rows.set(s.width, (rows.get(s.width) ?? 0) + s.height);
  return [...rows].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

/**
 * Icons and ads are small. A low image as wide as the other pages is a slice
 * of the strip (websites cut a webtoon anywhere): it was taken for an icon,
 * and a line of dialogue disappeared with it.
 */
export function isPageSize(size: { width: number; height: number }, usual: number): boolean {
  if (size.width < 300 || size.height < LEAST_HEIGHT) return false;
  return size.height >= 300 || Math.abs(size.width - usual) <= Math.max(2, usual * 0.02);
}

export async function downloadPages(candidates: Candidate[], { proxy, signal, onProgress, further = true, usual = [], waits = WAITS }: DownloadOptions): Promise<Downloaded> {
  let slots: Slot[] = candidates.map((c, i) => ({ ...c, place: i + 1 }));
  let lastError: unknown;
  let phone = isNativeApp();
  const left = () => slots.filter((s) => !s.got);
  const report = (more = 0) => onProgress?.(Math.min(slots.length, slots.length - left().length + more), slots.length);

  /** iPhone app: the phone downloads them itself, as its browser would. */
  const byPhone = async (list: Slot[]) => {
    for (const referer of new Set(list.map((s) => s.referer))) {
      const group = list.filter((s) => s.referer === referer);
      const files = await stoppable(downloadNatively(group.map((s) => s.url), referer, (n) => report(n)), signal);
      for (const f of files) {
        signal?.throwIfAborted();
        try {
          group[f.at].got = await checkedImage(await readFile(f.path));
        } catch (err) {
          lastError = err;
        }
      }
    }
  };
  /** The page itself, four images at a time, through a relay when the website asks for it. */
  const byRoutes = async (list: Slot[], quick = false) => {
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const slot = list[next++];
        try {
          slot.got = await fetchImage(slot.url, proxy, signal, slot.referer, quick);
        } catch (err) {
          if (signal?.aborted) throw err;
          lastError = err;
        }
        if (!quick) report();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  };

  report();
  for (const [round, wait] of waits.entries()) {
    const list = left();
    if (list.length === 0) break;
    if (wait > 0) await pause(wait, signal);
    signal?.throwIfAborted();
    // The phone first, then the relays for what it did not get, then each again.
    if (phone && round % 2 === 0) {
      await byPhone(list);
      // Refused altogether: not asked again this way, and the relays at once.
      if (left().length === slots.length) {
        phone = false;
        await byRoutes(left());
      }
    } else await byRoutes(list);
    report();
    // Nothing at all after two tries: the website does not give its images.
    if (round >= 1 && left().length === slots.length) break;
  }

  // --- pages the website had not put in its page yet
  const width = usualWidth([...usual, ...slots.flatMap((s) => (s.got ? [s.got] : []))]);
  const more = await furtherPages(further ? slots : [], width, async (urls) => {
    const extra: Slot[] = urls.map((url) => ({ url, fromPage: true, referer: slots[0].referer, place: 0 }));
    if (phone) await byPhone(extra);
    else await byRoutes(extra, true);
    return extra.map((s) => s.got);
  });
  if (more.length > 0) {
    slots = [...slots, ...more].sort((a, b) => a.place - b.place);
    logInfo('import', `${more.length} page(s) que le site n’avait pas encore affichée(s), trouvée(s) par leur numéro`);
  }

  const images: ImportedImage[] = [];
  const missing: MissingPage[] = [];
  let small = 0;
  slots.forEach((s, i) => {
    const n = i + 1;
    if (!s.got) missing.push({ n, url: s.url });
    else if (s.fromPage && !isPageSize(s.got, width)) small++;
    else images.push({ name: `${String(n).padStart(3, '0')}-${fileName(s.url) || 'image'}`, ...s.got, n, src: s.url });
  });
  if (missing.length > 0) {
    logWarn('import', `${missing.length} image(s) sur ${slots.length} non téléchargée(s) après ${waits.length} essais`, {
      numéros: missing.map((m) => m.n).join(', ').slice(0, 200),
      raison: (lastError as Error | undefined)?.message?.slice(0, 200),
    });
  }
  if (small > 0) logInfo('import', `${small} petite(s) image(s) laissée(s) de côté (icônes, publicités)`);
  if (images.length === 0 && missing.length > 0) throw lastError ?? new ImportError('IMAGE_UNREACHABLE', missing[0].url, 'no answer');
  return { images, missing };
}

/**
 * The pages before the first gap filled, and the ones after the last: a
 * website that adds its pages while the reader scrolls only shows the first
 * ones, and the chapter stopped there. When the files are numbered, the
 * following numbers are asked for until one does not exist.
 */
async function furtherPages(slots: Slot[], width: number, ask: (urls: string[]) => Promise<(ImageGot | undefined)[]>): Promise<Slot[]> {
  if (slots.length === 0 || !slots.every((s) => s.fromPage)) return [];
  const series = numberedPages(slots.map((s) => s.url));
  if (!series) return [];
  const numberOf = new Map(slots.map((s) => [s.url, s]));
  const slotOf = (n: number) => numberOf.get(series.at(n));
  // The page shows them in order (else their numbers say nothing of their place).
  const places = Array.from({ length: series.last - series.first + 1 }, (_, i) => slotOf(series.first + i)?.place).filter((p) => p !== undefined);
  if (places.some((p, i) => i > 0 && p! <= places[i - 1]!)) return [];
  const seen = new Set(slots.flatMap((s) => (s.got ? [`${s.got.width}×${s.got.height}×${s.got.blob.size}`] : [])));
  // A page like the others: some websites answer every number, with the same "not found" picture.
  const good = (got: ImageGot | undefined): got is ImageGot => {
    if (!got || !isPageSize(got, width) || Math.abs(got.width - width) > Math.max(2, width * 0.02)) return false;
    const key = `${got.width}×${got.height}×${got.blob.size}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const found: Slot[] = [];
  const add = (n: number, got: ImageGot, place: number) => found.push({ url: series.at(n), fromPage: true, referer: slots[0].referer, place, got });
  try {
    if (series.gaps.length > 0) {
      const got = await ask(series.gaps.map(series.at));
      series.gaps.forEach((n, i) => {
        if (!good(got[i])) return;
        let before = n - 1;
        while (before > series.first && !slotOf(before)) before--;
        add(n, got[i], (slotOf(before)?.place ?? 0) + (n - before) / 1000);
      });
    }
    const end = slots[slots.length - 1].place;
    // One number first (most chapters are whole), then several at a time.
    for (let n = series.last + 1, step = 1; found.length < MOST_MORE; n += step, step = 4) {
      const numbers = Array.from({ length: step }, (_, i) => n + i);
      const got = await ask(numbers.map(series.at));
      let whole = true;
      for (const [i, g] of got.entries()) {
        if (whole && good(g)) add(numbers[i], g, end + numbers[i]);
        else whole = false;
      }
      if (!whole) break;
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }
  return found;
}

/** The phone's download cannot be stopped: its answer is no longer waited for. */
function stoppable<T>(job: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return job;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    job.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
