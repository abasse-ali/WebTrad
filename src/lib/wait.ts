/**
 * Waiting: a pause that can be cut short, and jobs several callers wait for
 * (a line of the voice, the direction of a page). Each caller stops waiting
 * with its own signal; the job itself goes on for the others. The signal of
 * the first caller used to stop it for everyone: the voice paused then
 * resumed found its line cancelled, and said it with another voice.
 */

export function aborted(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

/** A pause, ended at once (rejected) by `signal`. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/** What a job gives, or an abort as soon as `signal` stops this caller waiting (the job goes on). */
export function stoppable<T>(job: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return job;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(aborted());
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    job.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** What a job gives within `ms`, else `late()` (the job goes on). */
export function within<T, L>(job: Promise<T>, ms: number, late: () => L): Promise<T | L> {
  return new Promise<T | L>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        resolve(late());
      } catch (err) {
        reject(err as Error);
      }
    }, ms);
    job.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * A job shared by several callers, stopped once nobody has waited for it for
 * `grace` ms, unless it said that it is `begun` (a request sent is paid for:
 * its answer is kept).
 */
export class Shared<T> {
  readonly job: Promise<T>;
  private readonly ctrl = new AbortController();
  private waiting = 0;
  private firm = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    start: Start<T>,
    private readonly grace: number,
  ) {
    this.job = start(this.ctrl.signal, () => (this.firm = true));
    // Those who waited may be gone: its failure is then nobody's.
    this.job.catch(() => undefined);
  }

  get stopped(): boolean {
    return this.ctrl.signal.aborted;
  }

  wait(signal?: AbortSignal): Promise<T> {
    clearTimeout(this.timer);
    this.waiting++;
    const stop = () => {
      if (!this.firm) this.ctrl.abort();
    };
    const leave = () => {
      if (--this.waiting > 0) return;
      if (this.grace <= 0) stop();
      else this.timer = setTimeout(stop, this.grace);
    };
    if (signal?.aborted) leave();
    else signal?.addEventListener('abort', leave, { once: true });
    return stoppable(this.job, signal).finally(() => signal?.removeEventListener('abort', leave));
  }
}

type Start<T> = (signal: AbortSignal, begun: () => void) => Promise<T>;

/** The job shared under `key`, started when there is none (or it was stopped). */
export function share<T>(jobs: Map<string, Shared<T>>, key: string, start: Start<T>, grace = 20_000): Shared<T> {
  const running = jobs.get(key);
  if (running && !running.stopped) return running;
  const made = new Shared(start, grace);
  jobs.set(key, made);
  const done = () => {
    if (jobs.get(key) === made) jobs.delete(key);
  };
  made.job.then(done, done);
  return made;
}
