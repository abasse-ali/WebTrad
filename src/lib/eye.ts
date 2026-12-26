/** The network that finds letters (smallnets.ts), on a thread of its own: a page takes it a second or two. */
import { logInfo, logWarn } from './log';
import { canRunNets, LetterNet } from './smallnets';
import type { Asked } from './smallnets.worker';

/** The two maps of a picture whose sides are multiples of `STEP`. */
type Runner = (rgba: Uint8ClampedArray, w: number, h: number) => Promise<Uint8Array[]>;

let thread: Worker | null | undefined;
let runner: Promise<Runner | null> | undefined;
const waiting = new Map<number, { done: (maps: Uint8Array[]) => void; failed: (err: Error) => void }>();
let last = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
let busy = 0;

function stop(why: string): void {
  thread?.terminate();
  thread = undefined;
  runner = undefined;
  for (const w of waiting.values()) w.failed(new Error(why));
  waiting.clear();
}

async function numbers(): Promise<ArrayBuffer> {
  const { default: address } = await import('../assets/eye.bin?url&inline');
  const text = address.slice(address.indexOf(',') + 1);
  // By the browser itself where it can: letter by letter, the screen stood still for a while.
  const { fromBase64 } = Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array<ArrayBuffer> };
  if (fromBase64) return fromBase64.call(Uint8Array, text).buffer;
  const letters = atob(text);
  const bytes = new Uint8Array(letters.length);
  for (let i = 0; i < letters.length; i++) bytes[i] = letters.charCodeAt(i);
  return bytes.buffer;
}

function ask(worker: Worker, asked: Omit<Asked, 'id'>, transfer: Transferable[]): Promise<Uint8Array[]> {
  return new Promise((done, failed) => {
    const id = ++last;
    waiting.set(id, { done, failed });
    worker.postMessage({ id, ...asked }, transfer);
  });
}

async function start(): Promise<Runner | null> {
  if (!canRunNets()) {
    logInfo('ocr', 'Repérage fin des lettres indisponible sur cet appareil');
    return null;
  }
  const file = await numbers();
  if (thread === undefined && typeof Worker === 'function') {
    try {
      const { default: NetsWorker } = await import('./smallnets.worker?worker&inline');
      thread = new NetsWorker();
      thread.onmessage = (e: MessageEvent<{ id: number; maps?: Uint8Array[]; error?: string }>) => {
        const w = waiting.get(e.data.id);
        waiting.delete(e.data.id);
        if (e.data.error) w?.failed(new Error(e.data.error));
        else w?.done(e.data.maps ?? []);
      };
      thread.onerror = (e) => {
        for (const w of waiting.values()) w.failed(new Error(e.message || 'worker'));
        waiting.clear();
      };
    } catch (err) {
      thread = null;
      logWarn('ocr', `Pas de fil à part pour les lettres : ${(err as Error).message.slice(0, 120)}`);
    }
  }
  if (thread) {
    const worker = thread;
    await ask(worker, { file }, [file]);
    return (rgba, w, h) => ask(worker, { rgba, w, h }, [rgba.buffer as ArrayBuffer]);
  }
  const net = new LetterNet(file);
  return async (rgba, w, h) => {
    // (The screen first.)
    await new Promise((done) => setTimeout(done, 0));
    return net.run(rgba, w, h);
  };
}

/**
 * The two maps of a picture; null when the device cannot run the network. The
 * memory it takes is given back once no page has needed it for a while.
 */
export async function seeLetters(rgba: Uint8ClampedArray, w: number, h: number): Promise<Uint8Array[] | null> {
  busy++;
  clearTimeout(idle);
  try {
    const run = await (runner ??= start());
    return run && (await run(rgba, w, h));
  } catch (err) {
    // Started again for the next page.
    stop('stopped');
    throw err;
  } finally {
    busy--;
    if (busy === 0) idle = setTimeout(() => stop('idle'), 45_000);
  }
}
