/**
 * What goes between the app and the thread of the pages: the pictures opened
 * there, the jobs done on them, and what these ask of the app on the way (an
 * answer of the AI, a text read by the iPhone…). Here is the end of the app;
 * that of the thread is in pageserve.ts.
 */
import type { AppSide, ChapterOf, PagePrefs } from './appside';
import { writeLog, type LogLine } from './log';
import type { JobArgs, JobName, JobResult, Part } from './pagejobs';
import { TranslateError } from './translate/types';
import { aborted } from './wait';

/** An end of the link: a Worker, the inside of one, a MessagePort. */
export interface Port {
  postMessage(message: unknown, transfer: Transferable[]): void;
  onmessage: ((e: MessageEvent) => void) | null;
}

/** A part of a picture as it is sent: the bytes of a file (a blob made on one thread does not always open on another), or an image. */
export type SentPart = Pick<Part, 'from' | 'at' | 'h'> & { file: { bytes: ArrayBuffer; type: string } | ImageBitmap };

/** An error, in a form that goes from one thread to the other. */
interface Failure {
  name: string;
  message: string;
  code?: string;
  translate?: { engine: string; retryable: boolean; fatal: boolean };
}

export type Asked = Exclude<keyof AppSide, 'prefs'>;

export type ToThread =
  | { do: 'open'; id: number; parts: SentPart[]; size?: { width: number; height: number } }
  | { do: 'cut'; id: number; picture: number; top: number; height: number }
  | { do: 'close'; picture: number }
  | { do: 'job'; id: number; name: JobName; picture: number; args: unknown[]; prefs: PagePrefs }
  | { do: 'stop'; id: number }
  | { do: 'answer'; id: number; value?: unknown; failure?: Failure };

export type ToApp =
  | { is: 'done'; id: number; value?: unknown; failure?: Failure }
  | { is: 'ask'; id: number; job?: number; name: Asked; args: unknown[] }
  | { is: 'log'; line: LogLine };

export function toFailure(err: unknown): Failure {
  const e = err as Error & { code?: unknown };
  return {
    name: e?.name || 'Error',
    message: e?.message || String(err),
    ...(typeof e?.code === 'string' ? { code: e.code } : {}),
    ...(err instanceof TranslateError ? { translate: { engine: err.engine, retryable: err.retryable, fatal: err.fatal } } : {}),
  };
}

function toError({ name, message, code, translate }: Failure): Error {
  if (name === 'AbortError') return aborted();
  if (translate) return new TranslateError(message, translate.engine, translate.retryable, translate.fatal);
  return Object.assign(new Error(message), { name }, code ? { code } : {});
}

/** What is waited for from the other end, by number. */
export class Waiting {
  private readonly all = new Map<number, { done: (value: never) => void; failed: (err: Error) => void }>();
  private last = 0;
  private gone?: Error;

  /** `send` posts the question with its number. */
  ask<T>(send: (id: number) => void): Promise<T> {
    if (this.gone) return Promise.reject(this.gone);
    return new Promise<T>((done, failed) => {
      const id = ++this.last;
      this.all.set(id, { done, failed });
      try {
        send(id);
      } catch (err) {
        this.all.delete(id);
        failed(err as Error);
      }
    });
  }

  answered({ id, value, failure }: { id: number; value?: unknown; failure?: Failure }): void {
    const w = this.all.get(id);
    this.all.delete(id);
    if (failure) w?.failed(toError(failure));
    else w?.done(value as never);
  }

  /** The other end is gone: nothing more will come. */
  lost(err: Error): void {
    this.gone = err;
    for (const w of this.all.values()) w.failed(err);
    this.all.clear();
  }
}

/** The arrays of a result, handed over rather than copied. */
export function arraysIn(value: unknown): Transferable[] {
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).flatMap((v) => (ArrayBuffer.isView(v) && v.byteLength === v.buffer.byteLength ? [v.buffer as ArrayBuffer] : []));
}

/** A picture opened on the thread. */
export interface Opened {
  picture: number;
  width: number;
  height: number;
}

export class PagesThread {
  private readonly waiting = new Waiting();
  private readonly jobs = new Map<number, { chapter?: ChapterOf; signal: AbortSignal }>();

  constructor(
    private readonly port: Port,
    private readonly app: AppSide,
  ) {
    port.onmessage = (e: MessageEvent<ToApp>) => {
      const m = e.data;
      if (m.is === 'done') this.waiting.answered(m);
      else if (m.is === 'log') writeLog(...m.line);
      else
        this.answer(m).then(
          (value) => this.post({ do: 'answer', id: m.id, value }, Array.isArray(value) ? arraysIn(value) : arraysIn([value])),
          (err) => this.post({ do: 'answer', id: m.id, failure: toFailure(err) }),
        );
    };
  }

  private post(message: ToThread, transfer: Transferable[] = []): void {
    this.port.postMessage(message, transfer);
  }

  private async answer({ job: id, name, args }: Extract<ToApp, { is: 'ask' }>): Promise<unknown> {
    const job = id === undefined ? undefined : this.jobs.get(id);
    const { app } = this;
    // The chapter itself, not the copy the thread has; and the signal of the one who asked for the job.
    const rest = args as never[];
    if (name === 'askImage' || name === 'translateApart' || name === 'foundLanguage') {
      if (!job?.chapter) throw aborted();
      if (name === 'askImage') return app.askImage(rest[0], job.chapter, job.signal, rest[1], rest[2]);
      if (name === 'translateApart') return app.translateApart(rest[0], job.chapter, job.signal);
      return app.foundLanguage(job.chapter, rest[0], job.signal);
    }
    if (name === 'readNatively') return app.readNatively(rest[0], rest[1]);
    if (name === 'readByTesseract') return app.readByTesseract(rest[0], rest[1], rest[2]);
    if (name === 'seeColours') return app.seeColours(rest[0], rest[1], rest[2], rest[3]);
    return app.seeLetters(rest[0], rest[1], rest[2]);
  }

  open(parts: SentPart[], size?: { width: number; height: number }): Promise<Opened> {
    const transfer = parts.map(({ file }) => ('bytes' in file ? file.bytes : file));
    return this.waiting.ask((id) => this.post({ do: 'open', id, parts, size }, transfer));
  }

  cut(picture: number, top: number, height: number): Promise<Opened> {
    return this.waiting.ask((id) => this.post({ do: 'cut', id, picture, top, height }));
  }

  close(picture: number): void {
    this.post({ do: 'close', picture });
  }

  /** `chapter`: the one the job is about, when it asks something of the AI. */
  async run<K extends JobName>(name: K, picture: number, signal: AbortSignal, args: JobArgs<K>, chapter?: ChapterOf): Promise<JobResult<K>> {
    if (signal.aborted) throw aborted();
    let stop = () => undefined as void;
    let job = 0;
    try {
      return await this.waiting.ask<JobResult<K>>((id) => {
        job = id;
        this.jobs.set(id, { chapter, signal });
        stop = () => this.post({ do: 'stop', id });
        signal.addEventListener('abort', stop, { once: true });
        this.post({ do: 'job', id, name, picture, args, prefs: this.app.prefs() });
      });
    } finally {
      this.jobs.delete(job);
      signal.removeEventListener('abort', stop);
    }
  }

  lost(err: Error): void {
    this.waiting.lost(err);
  }
}
