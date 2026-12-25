import { logInfo, logWarn, since } from '../log';
import { getSettings } from '../settings';
import type { ProviderId } from '../types';
import { builtinEngine, builtinOnlyEngine, hasBuiltinTranslator, prepareBuiltin } from './chrome';
import { googleEngine } from './google';
import { llmEngine } from './llm';
import { myMemoryEngine } from './mymemory';
import { TranslateError, type TranslationEngine } from './types';

export { TranslateError } from './types';

function engineChain(provider: ProviderId): TranslationEngine[] {
  switch (provider) {
    case 'chrome':
      return [builtinOnlyEngine];
    case 'google':
      return [googleEngine, myMemoryEngine];
    case 'mymemory':
      return [myMemoryEngine];
    case 'llm':
      // If the AI endpoint fails (quota, offline…) keep going with free engines.
      return [llmEngine(), googleEngine, myMemoryEngine];
    case 'auto':
    default:
      return hasBuiltinTranslator() ? [builtinEngine, googleEngine, myMemoryEngine] : [googleEngine, myMemoryEngine];
  }
}

/**
 * Engines that refused for good (pair unsupported, quota of the day spent),
 * and until when they are left alone: the app stays open for days, and the
 * quota is back the next one.
 */
const disabled = new Map<string, number>();
const LEFT_ALONE_MS = 3_600_000;
const cache = new Map<string, string>();

export interface TranslateResult {
  translations: string[];
  engine: string;
}

/**
 * Translates a list of bubble texts, trying each engine of the chain until
 * one succeeds. Identical texts are translated only once per session.
 */
export async function translateTexts(
  texts: string[],
  source: string,
  target: string,
  signal?: AbortSignal,
  provider: ProviderId = getSettings().provider,
  /** Asked again, even if translated before in this session. */
  fresh = false,
  /** The last lines before these, with their translation (for the AI). */
  context?: string,
): Promise<TranslateResult> {
  const keyOf = (t: string) => `${provider}|${source}|${target}|${t}`;
  let missing = [...new Set(texts.filter((t) => t.trim() && (fresh || !cache.has(keyOf(t)))))];
  let engineUsed = 'cache';
  if (missing.length > 0) {
    const errors: string[] = [];
    let done = false;
    for (const engine of engineChain(provider)) {
      const pairKey = `${engine.id}|${source}|${target}`;
      if ((disabled.get(pairKey) ?? 0) > Date.now()) continue;
      for (let attempt = 0; ; attempt++) {
        const start = performance.now();
        try {
          const out = await engine.translate({ texts: missing, source, target, signal, context });
          logInfo('translate', `Traduction de ${missing.length} texte(s) par ${engine.id}`, { de: source, vers: target, ms: since(start) });
          const left: string[] = [];
          missing.forEach((t, i) => {
            if (!out[i]?.trim()) left.push(t);
            else cache.set(keyOf(t), out[i]);
          });
          if (!done) engineUsed = engine.id;
          done = true;
          // A line the AI skipped goes to the next engine instead of staying
          // in English.
          missing = left.filter((t) => /\p{L}/u.test(t));
          break;
        } catch (err) {
          if ((err as Error).name === 'AbortError') throw err;
          // The AI refused for going too fast: asked again once its pause is
          // over (the next request waits for it), instead of handing the line
          // to a word-for-word translator ("Ack!" became "Ouf !").
          if (engine.id === 'llm' && /HTTP 429/.test((err as Error).message) && attempt < 3) continue;
          errors.push((err as Error).message);
          logWarn('translate', `${engine.id} a échoué : ${(err as Error).message}`, { de: source, vers: target, ms: since(start) });
          if (err instanceof TranslateError && !err.retryable) disabled.set(pairKey, Date.now() + LEFT_ALONE_MS);
          break;
        }
      }
      if (done && missing.length === 0) break;
    }
    if (!done) throw new TranslateError(errors.join(' · ') || 'No translation engine available', 'all');
  }
  return { translations: texts.map((t) => (t.trim() ? (cache.get(keyOf(t)) ?? '') : '')), engine: engineUsed };
}

/**
 * Must be called synchronously from a user gesture (button click): the
 * browser only lets a page download an on-device model after a gesture.
 */
export function warmUpTranslator(source: string, target: string, onProgress?: (ratio: number) => void): void {
  const { provider } = getSettings();
  if ((provider === 'auto' || provider === 'chrome') && hasBuiltinTranslator() && source !== 'auto') {
    // Start the creation right now, while the gesture is still active. An
    // unsupported pair simply rejects and the engine chain falls back.
    prepareBuiltin(source, target, onProgress).catch(() => undefined);
  }
}

export { hasBuiltinTranslator };
