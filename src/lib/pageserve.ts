/** The end of the thread of the pages: it does the jobs the app sends (see pagelink.ts). */
import { setAppSide, type PagePrefs } from './appside';
import type { DecodedImage } from './image';
import { setLogSink } from './log';
import { cutFrom, drawn, pageJobs } from './pagejobs';
import { arraysIn, toFailure, Waiting, type Asked, type Port, type ToApp, type ToThread } from './pagelink';

export function servePages(port: Port): void {
  const pictures = new Map<number, DecodedImage>();
  const stops = new Map<number, AbortController>();
  const jobOf = new WeakMap<AbortSignal, number>();
  const waiting = new Waiting();
  let prefs: PagePrefs = { passages: 1, minConfidence: 0, canReadText: false };
  let made = 0;
  const post = (message: ToApp, transfer: Transferable[] = []) => port.postMessage(message, transfer);
  const ask = <T>(name: Asked, args: unknown[], signal?: AbortSignal, transfer: Transferable[] = []) =>
    waiting.ask<T>((id) => post({ is: 'ask', id, job: signal && jobOf.get(signal), name, args }, transfer));

  setLogSink((line) => post({ is: 'log', line }));
  setAppSide({
    prefs: () => prefs,
    askImage: (image, _chapter, signal, context, texts) => ask('askImage', [image, context, texts], signal),
    translateApart: (texts, _chapter, signal) => ask('translateApart', [texts], signal),
    async foundLanguage(chapter, code, signal) {
      const kept = await ask<string>('foundLanguage', [code], signal);
      // (The chapter here is a copy: the app has changed its own.)
      chapter.sourceLang = kept;
      chapter.autoSource = true;
      return kept;
    },
    readNatively: (image, languages) => ask('readNatively', [image, languages]),
    readByTesseract: (lang, image, psm) => ask('readByTesseract', [lang, image, psm]),
    seeLetters: (rgba, w, h) => ask('seeLetters', [rgba, w, h], undefined, [rgba.buffer as ArrayBuffer]),
    seeColours: (grey, w, h, drawn) => ask('seeColours', [grey, w, h, drawn], undefined, [grey.buffer as ArrayBuffer]),
  });

  const pictureOf = (id: number): DecodedImage => {
    const picture = pictures.get(id);
    if (!picture) throw new Error('picture closed');
    return picture;
  };
  const keep = (picture: DecodedImage) => {
    pictures.set(++made, picture);
    return { picture: made, width: picture.width, height: picture.height };
  };

  const work = async (m: Extract<ToThread, { id: number }>): Promise<unknown> => {
    if (m.do === 'open') return keep(await drawn(m.parts.map((p) => ({ ...p, file: 'bytes' in p.file ? new Blob([p.file.bytes], { type: p.file.type }) : p.file })), m.size));
    if (m.do === 'cut') return keep(cutFrom(pictureOf(m.picture), m.top, m.height));
    if (m.do !== 'job') return undefined;
    const stop = new AbortController();
    stops.set(m.id, stop);
    jobOf.set(stop.signal, m.id);
    prefs = m.prefs;
    try {
      const job = pageJobs[m.name] as (image: DecodedImage, signal: AbortSignal, ...args: unknown[]) => Promise<unknown>;
      return await job(pictureOf(m.picture), stop.signal, ...m.args);
    } finally {
      stops.delete(m.id);
    }
  };

  port.onmessage = (e: MessageEvent<ToThread>) => {
    const m = e.data;
    if (m.do === 'answer') return waiting.answered(m);
    if (m.do === 'stop') return stops.get(m.id)?.abort();
    if (m.do === 'close') {
      pictures.get(m.picture)?.close();
      pictures.delete(m.picture);
      return;
    }
    work(m).then(
      (value) => post({ is: 'done', id: m.id, value }, arraysIn(value)),
      (err) => post({ is: 'done', id: m.id, failure: toFailure(err) }),
    );
  };
}
