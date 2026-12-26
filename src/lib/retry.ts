import { logWarn } from './log';
import { TranslateError } from './translate/types';
import { pause } from './wait';

/**
 * Free AI tiers time out or answer "busy" (429, 5xx) now and then: a slice
 * is tried again twice, after a pause, before the page is marked in error.
 */
export async function withRetries<T>(run: () => Promise<T>, signal: AbortSignal, waits = [4000, 15000], timeoutRetries = 1): Promise<T> {
  let limited = 0;
  let timeouts = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      const retryable = !(err instanceof TranslateError) || err.retryable;
      // Rate limits (429) only mean "wait": the request waits for the window
      // to reset (see llm.ts) and is tried again, up to 8 times.
      const rateLimited = /HTTP 429/.test((err as Error).message);
      if (rateLimited) limited++;
      // No answer at all: the same image sent again hung the same way (three
      // times 3 minutes for two pages read in 8 s once sent one by one).
      const timedOut = /no complete answer/.test((err as Error).message);
      if (timedOut) timeouts++;
      const giveUp = rateLimited ? limited > 8 : attempt - limited >= waits.length || timeouts > timeoutRetries;
      if ((err as Error).name === 'AbortError' || !retryable || giveUp) throw err;
      const wait = rateLimited ? 0 : waits[attempt - limited];
      if (!rateLimited) logWarn('ia', `Nouvel essai dans ${wait / 1000} s : ${(err as Error).message.slice(0, 120)}`, { essai: attempt + 2 });
      await pause(wait, signal);
    }
  }
}
