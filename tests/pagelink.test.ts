import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSide, ChapterOf } from '../src/lib/appside';
import type { DecodedImage } from '../src/lib/image';

/** The log of the app (in these tests both ends are on one thread: the lines would go round). */
const written: unknown[][] = [];
vi.mock('../src/lib/log', async (real) => ({ ...(await real<typeof import('../src/lib/log')>()), writeLog: (...line: unknown[]) => void written.push(line) }));

/** What the jobs of the thread do in these tests: no canvas here, only what they ask of the app. */
const closed: number[] = [];
let width = 0;
vi.mock('../src/lib/pagejobs', () => ({
  drawn: async (parts: { file: Blob }[], size?: { width: number; height: number }): Promise<Partial<DecodedImage>> => {
    const w = size?.width ?? parts[0].file.size;
    if (w === 13) throw new Error('not an image');
    return { width: w, height: size?.height ?? 10, close: () => void closed.push(w) };
  },
  cutFrom: (image: DecodedImage, _top: number, height: number) => ({ width: image.width, height, close: () => undefined }),
  pageJobs: {
    vision: async (image: DecodedImage, signal: AbortSignal, chapter: ChapterOf, context?: string) => {
      width = image.width;
      const { app } = await import('../src/lib/appside');
      const { logInfo } = await import('../src/lib/log');
      const answer = await app().askImage({ image: 'data:', width: 1, height: 2 }, chapter, signal, context, 3);
      if (chapter.sourceLang === 'auto' && answer.sourceLanguage) await app().foundLanguage(chapter, answer.sourceLanguage, signal);
      logInfo('ocr', `lu en ${chapter.sourceLang}`, { passages: app().prefs().passages });
      return answer.bubbles;
    },
    read: async (_image: DecodedImage, signal: AbortSignal) => {
      const { app } = await import('../src/lib/appside');
      const seen = await app().seeLetters(new Uint8ClampedArray(16), 2, 2);
      try {
        await app().readNatively('…', ['ko']);
      } catch (err) {
        return [(err as { code?: string }).code, (err as Error).message, seen?.[0][0]];
      }
      return signal.aborted;
    },
    rows: async () => ({ busy: new Uint16Array([1, 2, 3]) }),
    language: async (_image: DecodedImage, signal: AbortSignal) => new Promise((_, stop) => signal.addEventListener('abort', () => stop(new DOMException('Aborted', 'AbortError')))),
  },
}));

const { PagesThread } = await import('../src/lib/pagelink');
const { servePages } = await import('../src/lib/pageserve');
const { TranslateError } = await import('../src/lib/translate/types');
const { isImagesOut, IMAGES_OUT } = await import('../src/lib/translate/llm');

const chapterOf = (): ChapterOf => ({ id: 'c', title: 'Essai', sourceLang: 'auto', targetLang: 'fr' });
const asked: { chapter: ChapterOf; signal: AbortSignal; context?: string; texts?: number }[] = [];
let answer: () => Promise<unknown>;
const side: AppSide = {
  prefs: () => ({ passages: 2, minConfidence: 40, canReadText: true }),
  askImage: (_image, chapter, signal, context, texts) => {
    asked.push({ chapter, signal, context, texts });
    return answer() as ReturnType<AppSide['askImage']>;
  },
  translateApart: async (texts) => texts,
  foundLanguage: async (chapter, code) => {
    chapter.sourceLang = code;
    return code;
  },
  readNatively: async () => {
    throw Object.assign(new Error('langue inconnue'), { code: 'LANGUAGE' });
  },
  readByTesseract: async () => ({ data: { blocks: null } }),
  seeLetters: async (rgba) => [new Uint8Array(rgba.length).fill(7)],
  seeColours: async (grey) => [new Uint8Array(grey.length * 4).fill(9), new Uint8Array(0)],
};

let link: InstanceType<typeof PagesThread>;
let ends: MessagePort[] = [];
const never = new AbortController().signal;
const file = (size: number) => ({ file: { bytes: new ArrayBuffer(size), type: 'image/jpeg' } });

beforeEach(() => {
  const { port1, port2 } = new MessageChannel();
  ends = [port1, port2];
  servePages(port2 as never);
  link = new PagesThread(port1 as never, side);
  asked.length = closed.length = written.length = 0;
  answer = async () => ({ bubbles: [{ text: 'HI', translation: 'SALUT' }], sourceLanguage: 'ko' });
});
afterEach(() => ends.forEach((p) => p.close()));

describe('the thread of the pages', () => {
  it('works on the pictures opened there, until they are closed', async () => {
    const whole = await link.open([file(21)]);
    expect(whole).toMatchObject({ width: 21, height: 10 });
    const strip = await link.open([{ ...file(5), from: 1, at: 0, h: 4 }, { ...file(6), from: 0, at: 4, h: 6 }], { width: 40, height: 10 });
    expect(await link.cut(strip.picture, 2, 3)).toMatchObject({ width: 40, height: 3 });
    expect((await link.run('rows', whole.picture, never, [false])).busy).toEqual(new Uint16Array([1, 2, 3]));
    link.close(whole.picture);
    await expect(link.run('rows', whole.picture, never, [false])).rejects.toThrow('picture closed');
    expect(closed).toEqual([21]);
    await expect(link.open([file(13)])).rejects.toThrow('not an image');
  });

  it('asks the app what it has not: with the chapter itself, whose language is then known on both sides', async () => {
    const chapter = chapterOf();
    const { picture } = await link.open([file(8)]);
    const { signal } = new AbortController();
    expect(await link.run('vision', picture, signal, [{ ...chapter }, 'avant'], chapter)).toEqual([{ text: 'HI', translation: 'SALUT' }]);
    expect(width).toBe(8);
    expect(asked).toHaveLength(1);
    expect(asked[0].chapter).toBe(chapter);
    expect(asked[0].signal).toBe(signal);
    expect(asked[0]).toMatchObject({ context: 'avant', texts: 3 });
    expect(chapter.sourceLang).toBe('ko');
    // What it writes in the log goes to that of the app, with the settings it was given.
    expect(written).toEqual([['info', 'ocr', 'lu en ko', { passages: 2 }]]);
  });

  it('fails there as it would here: the error is of the same kind', async () => {
    const { picture } = await link.open([file(8)]);
    const tell = (err: Error) => {
      answer = async () => {
        throw err;
      };
      return link.run('vision', picture, never, [chapterOf()], chapterOf()).catch((e: unknown) => e);
    };
    const out = await tell(new TranslateError(`${IMAGES_OUT} (HTTP 503)`, 'llm', false));
    expect(out).toBeInstanceOf(TranslateError);
    expect(isImagesOut(out)).toBe(true);
    expect(out).toMatchObject({ engine: 'llm', retryable: false, fatal: false });
    expect(await tell(new TranslateError('clé refusée', 'llm', false, true))).toMatchObject({ fatal: true });
    expect(await tell(new TypeError('raté'))).toMatchObject({ name: 'TypeError', message: 'raté' });
    // The code of the iPhone's errors, and arrays handed over.
    expect(await link.run('read', picture, never, ['ko', { minConfidence: 1 }])).toEqual(['LANGUAGE', 'langue inconnue', 7]);
  });

  it('stops when it is told to', async () => {
    const { picture } = await link.open([file(8)]);
    const stop = new AbortController();
    const job = link.run('language', picture, stop.signal, []);
    setTimeout(() => stop.abort(), 5);
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    await expect(link.run('language', picture, stop.signal, [])).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('leaves nobody waiting once it is gone', async () => {
    const { picture } = await link.open([file(8)]);
    const job = link.run('language', picture, never, []);
    link.lost(new Error('worker'));
    await expect(job).rejects.toThrow('worker');
    await expect(link.run('rows', picture, never, [false])).rejects.toThrow('worker');
    await expect(link.open([file(8)])).rejects.toThrow('worker');
  });
});
