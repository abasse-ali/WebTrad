/** The AI asked for the pages: an image to read, texts to translate. */
import type { ChapterOf, Sent } from './appside';
import { AUTO, sourceLanguage } from './languages';
import { logInfo, logWarn, since } from './log';
import { getSettings } from './settings';
import { mendCutWords, normaliseCase, tidyTranslation } from './text';
import { translateTexts } from './translate';
import { imageReader } from './translate/imagereader';
import { isModelGone, isSilent, llmEngine, modelKey, noteSilent, proofModelFor, visionTranslate } from './translate/llm';
import { imagesOut } from './translate/outage';

export function prepareForTranslation(text: string, source: string): string {
  return sourceLanguage(source).noSpaces ? text : normaliseCase(mendCutWords(text));
}

/**
 * Language given to the AI: a language found automatically is not imposed
 * (one wrong guess, "Korean" for an English scan, would bias every page):
 * the model reads it again on each image. A language chosen by hand is.
 */
function aiSource(chapter: ChapterOf): string {
  return chapter.autoSource ? AUTO : chapter.sourceLang;
}

/**
 * A few lines the vision model sent back untranslated, translated by the
 * provider's text model (the proofreading one) when there is one: NVIDIA
 * counts its limit per model, and each such request took a turn of the
 * vision model (a wait of 13 s, three or four times a chapter). Undefined
 * when there is none, or it does not answer in 25 s: the main model then
 * translates them.
 */
async function translateAside(texts: string[], source: string, target: string, signal: AbortSignal): Promise<string[] | undefined> {
  const main = getSettings().llm;
  const model = main.proofModel?.trim() || (await proofModelFor(main).catch(() => undefined));
  if (!model || model === main.model || isSilent(model)) return undefined;
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 25_000);
  const start = performance.now();
  try {
    const out = await llmEngine({ ...main, model }).translate({ texts, source, target, signal: controller.signal });
    logInfo('translate', `Traduction de ${texts.length} texte(s) par ${model}`, { de: source, vers: target, ms: since(start) });
    return out;
  } catch (err) {
    if (signal.aborted) throw err;
    if (controller.signal.aborted || /no complete answer/.test((err as Error).message)) noteSilent(model);
    logWarn('translate', `Traduction à part par ${model} impossible, faite par ${main.model} : ${(err as Error).message.slice(0, 100)}`);
    return undefined;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

const NOT_LATIN = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}\p{Script=Thai}]/u;

/**
 * Texts the AI read and left without a translation, translated as text: by
 * the provider's text model when there is one, then by the engines set in
 * Réglages. One that nobody translated comes back empty.
 */
export async function translateApart(texts: string[], chapter: ChapterOf, signal: AbortSignal): Promise<string[]> {
  // Lettering in Latin letters in a chapter said to be Korean or Japanese
  // (the model reported the language of a drawn effect): English.
  const latin = texts.every((t) => !NOT_LATIN.test(t));
  const cjk = ['ko', 'ja', 'zh', 'zh-Hans', 'zh-Hant', 'ru', 'th'].includes(chapter.sourceLang);
  const source = chapter.sourceLang !== AUTO && !(latin && cjk) ? chapter.sourceLang : 'en';
  const out = (await translateAside(texts, source, chapter.targetLang, signal)) ?? texts.map(() => '');
  const left = texts.map((_, i) => i).filter((i) => !out[i]?.trim());
  if (left.length > 0) {
    const { translations } = await translateTexts(left.map((i) => prepareForTranslation(texts[i], source)), source, chapter.targetLang, signal);
    left.forEach((i, k) => (out[i] = translations[k] ?? ''));
  }
  return out.map((t, i) => tidyTranslation(t, texts[i]));
}

/**
 * One image read and translated by the AI: by the model of Réglages, or by
 * the one standing in for it while its provider reads no image with it. The
 * failure that puts a model aside is not waited after: on with the next one,
 * or with the device (isImagesOut).
 */
export async function askImage(
  image: Sent,
  chapter: ChapterOf,
  signal: AbortSignal,
  context?: string,
  texts?: number,
): ReturnType<typeof visionTranslate> {
  for (;;) {
    const llm = await imageReader(signal);
    try {
      return await visionTranslate(image.image, aiSource(chapter), chapter.targetLang, signal, llm, { width: image.width, height: image.height }, context, chapter.layout, texts);
    } catch (err) {
      if (signal.aborted || isModelGone(err) || !imagesOut(modelKey(llm))) throw err;
    }
  }
}
