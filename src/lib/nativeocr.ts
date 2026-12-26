/**
 * The iPhone's own text recogniser (Vision, behind Live Text) in the place of
 * Tesseract, in the app: it reads outlined and tilted lettering that Tesseract
 * misses, finds no text in drawings, and has no model to download. Its answer
 * is given the shape of Tesseract's: everything after the reading (bubbles,
 * noise, layout) is the same for both.
 */
import { app } from './appside';
import { context2d, jpegOf } from './image';
import { ANY_SCRIPT } from './languages';
import { logInfo, logWarn } from './log';
import type { NativeLine } from './plugin';

type Bbox = { x0: number; y0: number; x1: number; y1: number };

/** What ocr.ts uses of a Tesseract result. */
export interface OcrResult {
  data: {
    blocks:
      | {
          paragraphs: {
            lines: {
              text: string;
              confidence: number;
              bbox: Bbox;
              baseline?: Bbox;
              /** Height of the letters, when the box is that of a tilted line. */
              size?: number;
              words: { text: string; confidence: number; bbox: Bbox; symbols: { text: string; confidence: number }[] }[];
            }[];
          }[];
        }[]
      | null;
  };
}

/** Tesseract's names of the languages, and Vision's. No name for the model that tells the scripts apart: the system does it. */
const LANGUAGES: Record<string, string[]> = {
  kor: ['ko'],
  jpn: ['ja'],
  chi_sim: ['zh-Hans'],
  chi_tra: ['zh-Hant'],
  eng: ['en'],
  fra: ['fr', 'en'],
  spa: ['es', 'en'],
  por: ['pt', 'en'],
  ita: ['it', 'en'],
  deu: ['de', 'en'],
  rus: ['ru'],
  ind: ['id', 'en'],
  vie: ['vi'],
  tha: ['th'],
  [ANY_SCRIPT]: [],
};

/** Those written with our letters. */
const LATIN = new Set(['eng', 'fra', 'spa', 'por', 'ita', 'deu', 'ind', 'vie']);

/** Letters of the Cyrillic and Greek alphabets drawn like ours (the small ones of the second row like small capitals), and ours. */
const ALIKE = new Map(
  [
    ['АВСЕНІЈКМОРЅТУХИЯ', 'ABCEHIJKMOPSTYXNR'],
    ['внкмт', 'BHKMT'],
    ['асеіјорѕух', 'aceijopsyx'],
    ['ΑΒΕΖΗΙΚΜΝΟΡΤΥΧο', 'ABEZHIKMNOPTYXo'],
  ].flatMap(([theirs, ours]) => [...theirs].map((c, i): [string, string] => [c, ours[i]])),
);
const OTHER_ALPHABET = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

/**
 * A word read in another alphabet than the page's: Vision writes the short
 * ones it is not sure of in Cyrillic ("OKAY?", "MY", "HEY" drawn in
 * capitals). They were no letters of the language, and the bubble was left
 * untranslated, or the word missing from its sentence.
 */
export function latinLetters(text: string): string {
  return text.replace(/\p{L}+/gu, (word) => {
    if (!OTHER_ALPHABET.test(word)) return word;
    const ours = [...word].map((c) => ALIKE.get(c) ?? c).join('');
    // A letter that is like none of ours: really written so.
    if (OTHER_ALPHABET.test(ours)) return word;
    return /\p{Ll}\p{Lu}|^\p{Lu}{2}/u.test(ours) ? ours.toUpperCase() : ours;
  });
}

/** Languages the system refused (an older iOS): read by Tesseract. */
const refused = new Set<string>();
let failures = 0;
let told = false;

/** Vision's three marks (0.3, 0.5, 1) on Tesseract's scale: "0.5" is short or unusual words read right most of the time. */
export function confidenceOf(c: number): number {
  if (c >= 0.5) return 84 + (Math.min(1, c) - 0.5) * 26;
  return c >= 0.3 ? 50 + (c - 0.3) * 170 : c * 166;
}

/** "[ ÉPÉE DU ROI 1": the bracket that closes a game's window, taken for a digit or a letter. */
export function closedBracket(text: string): string {
  return /\[/.test(text) && !/\]/.test(text) ? text.replace(/\s[1Il|J]$/, ' ]') : text;
}

/**
 * The rows of a line that hold ink, on an even ground. Vision's boxes have
 * room above and below the letters; Tesseract's are tight, and the size of
 * the lettering is measured on them. On a drawing: the usual room taken off.
 */
export function inkRows(lum: (x: number, y: number) => number, box: number[]): [number, number] {
  const [x0, y0, x1, y1] = box.map(Math.round);
  const h = y1 - y0;
  const usual: [number, number] = [y0 + h * 0.07, y1 - h * 0.15];
  if (h < 6 || x1 - x0 < 4) return usual;
  // The ground: what most of the box is made of.
  const seen = new Array<number>(32).fill(0);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x += 2) seen[Math.min(31, lum(x, y) >> 3)]++;
  const total = seen.reduce((a, b) => a + b, 0);
  const at = seen.indexOf(Math.max(...seen));
  const near = seen[at] + (seen[at - 1] ?? 0) + (seen[at + 1] ?? 0);
  if (near < total * 0.55) return usual;
  const ground = at * 8 + 4;
  let top = -1;
  let bottom = -1;
  for (let y = y0; y < y1; y++) {
    let ink = 0;
    for (let x = x0; x < x1; x++) if (Math.abs(lum(x, y) - ground) > 70) ink++;
    if (ink < 2) continue;
    if (top < 0) top = y;
    bottom = y + 1;
  }
  return top >= 0 && bottom - top >= h * 0.45 ? [top, bottom] : usual;
}

/** Vision's lines as a Tesseract result. `latin`: of a page written with our letters. */
export function asTesseract(lines: NativeLine[], lum: (x: number, y: number) => number, latin = false): OcrResult {
  return {
    data: {
      blocks: [
        {
          paragraphs: [
            {
              lines: lines.map((l) => {
                const read = latin ? latinLetters(l.text) : l.text;
                // The shapes of the letters were read well, only their alphabet was not.
                const confidence = confidenceOf(read === l.text ? l.confidence : Math.max(0.5, l.confidence));
                const tilted = Math.abs(l.angle) >= 2;
                const [y0, y1] = tilted ? [l.box[1], l.box[3]] : inkRows(lum, l.box);
                const middle = (y0 + y1) / 2;
                const half = ((l.box[2] - l.box[0]) / 2) * Math.tan((l.angle * Math.PI) / 180);
                return {
                  text: closedBracket(read),
                  confidence,
                  bbox: { x0: l.box[0], y0, x1: l.box[2], y1 },
                  baseline: { x0: l.box[0], y0: middle - half, x1: l.box[2], y1: middle + half },
                  ...(tilted ? { size: l.height * 0.8 } : {}),
                  words: l.words.map((w) => ({
                    text: latin ? latinLetters(w.text) : w.text,
                    confidence,
                    bbox: { x0: w.box[0], y0: w.box[1], x1: w.box[2], y1: w.box[3] },
                    symbols: [...(latin ? latinLetters(w.text) : w.text)].map((text) => ({ text, confidence })),
                  })),
                };
              }),
            },
          ],
        },
      ],
    },
  };
}

/** The text of an image read by the iPhone (`lang`: Tesseract's name of the language); undefined when Tesseract has to do it. */
export async function recogniseNatively(lang: string, canvas: HTMLCanvasElement): Promise<OcrResult | undefined> {
  const languages = LANGUAGES[lang];
  if (!languages || refused.has(lang) || failures >= 3 || !app().prefs().canReadText) return undefined;
  try {
    const image = await jpegOf(canvas, 0.92);
    const lines = await app().readNatively(image.slice(image.indexOf(',') + 1), languages);
    failures = 0;
    if (!told) {
      told = true;
      logInfo('ocr', 'Texte lu par l’iPhone (reconnaissance d’Apple)');
    }
    const { data, width } = context2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
    const height = canvas.height;
    const lum = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return 255;
      const i = (y * width + x) * 4;
      return data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    };
    return asTesseract(lines, lum, LATIN.has(lang));
  } catch (err) {
    if ((err as { code?: string }).code === 'LANGUAGE') refused.add(lang);
    else failures++;
    logWarn('ocr', `Reconnaissance de l’iPhone impossible (${lang}) : ${(err as Error).message}. Lecture par Tesseract.`);
    return undefined;
  }
}
