/** Tesseract, the reader of the web version: one thread of its own per language, its models downloaded the first time. */
import { createWorker, type Worker } from 'tesseract.js';
import { ANY_SCRIPT } from './languages';
import type { OcrResult } from './nativeocr';

type StatusFn = (message: string, progress?: number) => void;
let statusListener: StatusFn | null = null;

/** Receives model download / OCR progress messages. */
export function setOcrStatusListener(fn: StatusFn | null): void {
  statusListener = fn;
}

interface ManagedWorker {
  worker: Promise<Worker>;
  queue: Promise<unknown>;
}

const workers = new Map<string, ManagedWorker>();

function managed(lang: string): ManagedWorker {
  let entry = workers.get(lang);
  if (!entry) {
    const worker = createWorker(lang, 1 /* OEM.LSTM_ONLY */, {
      logger: (m) => {
        if (m.status && m.status.startsWith('loading') && statusListener) statusListener(m.status, m.progress);
      },
    });
    entry = { worker, queue: Promise.resolve() };
    workers.set(lang, entry);
    // Drop failed workers so the next call can retry (e.g. offline at first try).
    worker.catch(() => workers.delete(lang));
  }
  return entry;
}

/** Runs one recognition on a worker, serialised with other jobs on that worker. */
export function readByTesseract(lang: string, image: HTMLCanvasElement | Blob, psm: string): Promise<OcrResult> {
  const entry = managed(lang);
  const job = entry.queue.then(async () => {
    const worker = await entry.worker;
    await worker.setParameters({ tessedit_pageseg_mode: psm as never, preserve_interword_spaces: '1' });
    return worker.recognize(image, {}, { blocks: true, text: false });
  });
  entry.queue = job.catch(() => undefined);
  return job;
}

/** Frees the multi-language model once the language of a chapter is known. */
export async function finishLanguageDetection(): Promise<void> {
  const entry = workers.get(ANY_SCRIPT);
  if (!entry) return;
  workers.delete(ANY_SCRIPT);
  await entry.queue;
  (await entry.worker.catch(() => null))?.terminate();
}
