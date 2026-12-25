import { logInfo, logWarn } from '../log';

/**
 * A model that reads no image any more while its provider still answers
 * texts. On 25 December 2026 NVIDIA refused every request holding an image,
 * for hours ("content safety screening is temporarily unavailable", HTTP
 * 503), and went on translating texts: each passage was tried three times,
 * then its pages one by one, and they all ended in error.
 *
 * After a few failures in a row the model is left alone for a while. Another
 * one of the account, or the device, reads the images meanwhile (see
 * imagereader.ts); the model is asked again now and then.
 */

/** How long a model is left alone, longer each time it still fails when asked again. */
const HOLDS = [5, 10, 20, 30].map((minutes) => minutes * 60_000);

/** Failures further apart than this are two stories. */
const FORGOTTEN_MS = 10 * 60_000;

interface Trouble {
  /** Failures in a row, no answer between them. */
  strikes: number;
  since: number;
  last: number;
  /** Times it was left alone. */
  holds: number;
  until: number;
}

const troubles = new Map<string, Trouble>();
/** Models the provider no longer has (404, 410). */
const gone = new Set<string>();

/**
 * An image a model (`host|model`) did not read. `sure`: the provider said it
 * cannot look at images, or nothing came at all; any other failure (HTTP 500,
 * 502…) may come from one image, and takes more of them. One failure is never
 * enough, nor two at the same second (two pages are read at once).
 */
export function noteImageFailure(model: string, sure: boolean, now = Date.now()): void {
  let t = troubles.get(model);
  // (A request sent just before it was left alone.)
  if (t && t.until > now) return;
  if (!t || (t.holds === 0 && now - t.last > FORGOTTEN_MS)) {
    t = { strikes: 0, since: now, last: now, holds: 0, until: 0 };
    troubles.set(model, t);
  }
  t.strikes++;
  t.last = now;
  const enough = t.holds > 0 || (sure ? t.strikes >= 2 && now - t.since >= 3_000 : t.strikes >= 4 && now - t.since >= 10_000);
  if (!enough) return;
  const hold = HOLDS[Math.min(t.holds, HOLDS.length - 1)];
  t.holds++;
  t.until = now + hold;
  logWarn('ia', `Images en panne chez le fournisseur : ce modèle est laissé de côté ${hold / 60_000} min`, { modèle: nameOf(model), échecs: t.strikes });
}

/** The model read an image: whatever went wrong is over. */
export function noteImageAnswer(model: string): void {
  const t = troubles.get(model);
  if (!t) return;
  troubles.delete(model);
  if (t.holds > 0) logInfo('ia', 'Fin de la panne : ce modèle lit de nouveau les images', { modèle: nameOf(model) });
}

/** The provider no longer has this model. */
export function noteGone(model: string): void {
  gone.add(model);
}

export function isGone(model: string): boolean {
  return gone.has(model);
}

/** Whether no image is to be sent to this model now. */
export function imagesOut(model: string, now = Date.now()): boolean {
  return gone.has(model) || (troubles.get(model)?.until ?? 0) > now;
}

/** Everything forgotten (tests). */
export function forgetOutages(): void {
  troubles.clear();
  gone.clear();
}

const nameOf = (model: string) => model.split('|').pop() ?? model;
