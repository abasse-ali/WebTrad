/** What the app does for the work on the pages (see appside.ts). */
import type { AppSide } from './appside';
import { askImage, translateApart } from './asking';
import { patchChapter } from './db';
import { seeColours, seeLetters } from './eye';
import { AUTO } from './languages';
import { canReadText, readTextNatively } from './native';
import { getSettings, passageScale } from './settings';
import { readByTesseract } from './tesseract';

export const services: AppSide = {
  prefs: () => ({ passages: passageScale(), minConfidence: getSettings().minConfidence, canReadText: canReadText() }),
  askImage,
  translateApart,
  async foundLanguage(chapter, code) {
    // (Two pages are read at once: the first one to tell it has it.)
    if (chapter.sourceLang !== AUTO) return chapter.sourceLang;
    chapter.sourceLang = code;
    chapter.autoSource = true;
    await patchChapter(chapter.id, { sourceLang: code, autoSource: true });
    return code;
  },
  readNatively: readTextNatively,
  readByTesseract,
  seeLetters,
  seeColours,
};
