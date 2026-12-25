/**
 * Which model reads the images. The one chosen in Réglages, or, while its
 * provider reads no image with it (outage.ts), another image model of the
 * account that proved it can: every free model NVIDIA lists is not one that
 * answers, and none says so in its name. When none does, the error raised
 * (isImagesOut) tells the callers to read on the device.
 */
import { context2d, createCanvas } from '../image';
import { logInfo, logWarn } from '../log';
import { getSettings, updateSettings } from '../settings';
import type { LlmSettings } from '../types';
import { aborted, stoppable } from '../wait';
import { IMAGES_OUT, MODEL_GONE, listModels, modelKey, proofModelFor, visionTranslate, type VisionBubble } from './llm';
import { imagesOut, isGone } from './outage';
import { TranslateError } from './types';

// --- does a model read a page? -------------------------------------------------

/** A page of two bubbles, their words and places known (as tall as the passages sent). */
const PROBE = {
  width: 800,
  height: 1400,
  texts: [
    { text: 'HELLO THERE', x: 90, y: 150, w: 330, h: 60 },
    { text: 'SEE YOU SOON', x: 360, y: 1180, w: 360, h: 60 },
  ],
};

let probe: string | undefined;

function probeImage(): string {
  if (probe) return probe;
  const canvas = createCanvas(PROBE.width, PROBE.height);
  const c = context2d(canvas);
  c.fillStyle = '#cfd6dd';
  c.fillRect(0, 0, PROBE.width, PROBE.height);
  for (const t of PROBE.texts) {
    const cx = t.x + t.w / 2;
    const cy = t.y + t.h / 2;
    c.fillStyle = '#ffffff';
    c.strokeStyle = '#111111';
    c.lineWidth = 4;
    c.beginPath();
    c.ellipse(cx, cy, t.w * 0.68, t.h * 1.6, 0, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.fillStyle = '#111111';
    c.font = 'bold 46px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(t.text, cx, cy, t.w);
  }
  probe = canvas.toDataURL('image/jpeg', 0.88);
  canvas.width = canvas.height = 0;
  return probe;
}

const letters = (text: string) => text.toLocaleUpperCase().replace(/[^A-Z]/g, '');

/** What a model got of that page: its texts, and where they are. */
export function probeResult(bubbles: VisionBubble[]): 'ok' | 'texts' | 'places' {
  const found = PROBE.texts.map((t) => bubbles.find((b) => letters(b.text) === letters(t.text)));
  if (found.some((b) => !b)) return 'texts';
  const placed = PROBE.texts.every((t, i) => {
    const [y0, x0, y1, x1] = found[i]!.box;
    const dx = ((x0 + x1) / 2000) * PROBE.width - (t.x + t.w / 2);
    const dy = ((y0 + y1) / 2000) * PROBE.height - (t.y + t.h / 2);
    // In the bubble: a translation is put on the letters nearest to its box.
    return Math.abs(dx) <= t.w * 0.6 && Math.abs(dy) <= t.h * 1.6;
  });
  return placed ? 'ok' : 'places';
}

/**
 * Why a model does not do: the provider no longer has it, it reads no image
 * now, it did not answer in time, it misread the page, it put the texts in
 * the wrong places, or its request was refused.
 */
export type WhyNot = 'gone' | 'out' | 'slow' | 'texts' | 'places' | 'refused';

export interface ModelCheck {
  model: string;
  ok: boolean;
  /** Answer time in milliseconds. */
  ms: number;
  why?: WhyNot;
}

/** Sends the test page to `model`, asked as any page is: does it answer, read it, put its texts in place, and how fast. */
export async function checkPageReader(llm: LlmSettings, model: string, timeoutMs = 60_000): Promise<ModelCheck> {
  const start = Date.now();
  const tried = { ...llm, model };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const not = (why: WhyNot): ModelCheck => ({ model, ok: false, ms: Date.now() - start, why });
  try {
    const target = getSettings().targetLang;
    const size = { width: PROBE.width, height: PROBE.height };
    const answer = await stoppable(visionTranslate(probeImage(), 'en', target, ctrl.signal, tried, size, undefined, undefined, PROBE.texts.length), ctrl.signal);
    const got = probeResult(answer.bubbles);
    return got === 'ok' ? { model, ok: true, ms: Date.now() - start } : not(got);
  } catch (err) {
    const message = (err as Error).message;
    if (isGone(modelKey(tried))) return not('gone');
    if (ctrl.signal.aborted || /no complete answer/.test(message)) return not('slow');
    if (/HTTP 5\d\d/.test(message)) return not('out');
    return not(/not valid JSON|Empty AI response/.test(message) ? 'texts' : 'refused');
  } finally {
    clearTimeout(timer);
  }
}

// --- standing in ---------------------------------------------------------------

/** Tried in this order: those that place what they read best come first, small ones last. */
const PREFERRED = [/qwen/i, /nemotron[^/]*vl/i, /minimax/i, /step-/i, /inkling[^/]*(small|large)/i, /kimi/i, /mistral|pixtral/i, /llama/i, /omni/i, /gemma/i];

/** Models tried at the same time (NVIDIA counts its limits per model), and in all. */
const TOGETHER = 3;
const AT_MOST = 9;
/** Nobody found: looked for again after this. */
const SEARCH_AGAIN_MS = 10 * 60_000;

interface Search {
  at: number;
  model?: string;
  job?: Promise<string | undefined>;
}
const searches = new Map<string, Search>();

/** The model known to stand in for `main`, when it still reads images itself. */
function standing(main: LlmSettings): string | undefined {
  const model = searches.get(modelKey(main))?.model;
  return model && !imagesOut(modelKey({ ...main, model })) ? model : undefined;
}

async function search(main: LlmSettings): Promise<string | undefined> {
  // Only where every model of the account is free: nothing is ever billed.
  if (main.preset !== 'nvidia') return undefined;
  const rank = (id: string) => (PREFERRED.findIndex((p) => p.test(id)) + PREFERRED.length + 1) % (PREFERRED.length + 1);
  const ids = (await listModels(main))
    .filter((m) => m.vision && m.id !== main.model && !imagesOut(modelKey({ ...main, model: m.id })))
    .map((m) => m.id)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, AT_MOST);
  for (let k = 0; k < ids.length; k += TOGETHER) {
    const checks = await Promise.all(ids.slice(k, k + TOGETHER).map((id) => checkPageReader(main, id, 30_000)));
    const best = checks.find((c) => c.ok);
    if (best) {
      logInfo('ia', `Images lues par ${best.model} à la place de ${main.model}`, { ms: best.ms });
      return best.model;
    }
    // Every one of them out: the provider's own check of the images is down, the others would answer the same.
    if (checks.every((c) => c.why === 'out')) break;
  }
  logWarn('ia', 'Aucun autre modèle du compte ne lit les images : elles sont lues sur l’appareil', { modèles: ids.length });
  return undefined;
}

/** A model standing in for `main`: the one known, else looked for (once for all those who wait). */
function standIn(main: LlmSettings): Promise<string | undefined> {
  const key = modelKey(main);
  const known = standing(main);
  if (known) return Promise.resolve(known);
  const last = searches.get(key);
  if (last?.job) return last.job;
  if (last && !last.model && Date.now() - last.at < SEARCH_AGAIN_MS) return Promise.resolve(undefined);
  const job = search(main)
    .catch((err: Error) => {
      logWarn('ia', `Recherche d’un autre modèle impossible : ${err.message.slice(0, 120)}`);
      return undefined;
    })
    .then((model) => {
      searches.set(key, { at: Date.now(), model });
      return model;
    });
  searches.set(key, { at: Date.now(), job });
  return job;
}

/**
 * The settings to read an image with. Raises an error (isImagesOut) when no
 * model reads images now.
 */
export async function imageReader(signal?: AbortSignal): Promise<LlmSettings> {
  if (signal?.aborted) throw aborted();
  const main = getSettings().llm;
  if (!imagesOut(modelKey(main))) return main;
  const model = await stoppable(standIn(main), signal);
  if (model) return { ...main, model };
  // Nothing comes back by itself for a model that is gone: the reader chooses another one.
  if (isGone(modelKey(main))) throw new TranslateError(`${MODEL_GONE} : choisis-en un autre dans Réglages.`, 'llm', false, true);
  throw new TranslateError(`${IMAGES_OUT} (panne chez le fournisseur)`, 'llm', false);
}

/** Whether an image can be sent now, as far as it is known (nothing is asked). */
export function imagesReadable(): boolean {
  const main = getSettings().llm;
  return !imagesOut(modelKey(main)) || standing(main) !== undefined;
}

/**
 * The model in use is gone from the provider: another one of the account
 * takes its place in Réglages, one that reads images when `reads`. Its name;
 * undefined when there is none.
 */
export async function replaceGone(reads: boolean): Promise<string | undefined> {
  const main = getSettings().llm;
  // (The one standing in was gone, or another page replaced it already.)
  if (!isGone(modelKey(main))) return main.model;
  const model = reads ? await standIn(main) : await proofModelFor(main, new Set([main.model])).catch(() => undefined);
  if (!model) return undefined;
  const now = getSettings().llm;
  if (modelKey(now) === modelKey(main)) updateSettings({ llm: { ...now, model } });
  return model;
}

/** The searches made forgotten (tests). */
export function forgetStandIns(): void {
  searches.clear();
}
