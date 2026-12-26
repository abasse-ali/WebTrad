import { faceReady, setLetters, type Lettered } from './faces';
import { contrastColor } from './imageproc';
import { targetLanguage } from './languages';
import type { Bubble, FontId, LetterCase, Page } from './types';
import type { Box } from './text';

/** From one line to the next when the original does not tell, in sizes of the font. */
const LINE_HEIGHT = 1.12;

export interface LayoutOptions {
  font: FontId;
  letterCase: LetterCase;
  target: string;
  /** Changes when a face comes (faces.ts): texts waiting for it are laid out again. */
  faces?: number;
}

export interface BubbleLayout {
  /** Rectangle painted with `fill` to hide the original lettering. */
  erase: Box;
  radius: number;
  /** Rectangle the translated lines are centred in (padding included). */
  area: Box;
  padding: number;
  fill: string;
  color: string;
  outline: boolean;
  fontSize: number;
  lines: string[];
  family: string;
  weight: number;
  /** From one line to the next, and height of the capitals (in the middle of their line): shares of the font size. */
  pitch: number;
  cap: number;
  /** How much wider than drawn the letters are set, and the line of their own colour that makes them heavier (a share of the font size). */
  stretch: number;
  bold: number;
  /** Added between two words, before the stretch (a share of the font size). */
  apart: number;
  /** Taken off the space before "!" and "?" (the same). */
  thin: number;
  /** The colours the letters go from and to, from their top to their foot. */
  fade?: [string, string];
  /** A second outline around the first one, as far from the letters as `width` (a share of the font size). */
  rim?: { color: string; width: number };
  /** Their shadow: how far it falls on the page (shares of the font size). */
  shade?: { x: number; y: number; color: string };
  rtl: boolean;
  /** Tilt in degrees, clockwise, around the centre of `area`. */
  rotation: number;
  /** Lean of italic letters (rightward shift per unit of height). */
  slant: number;
  /** Colour of the stroke around outlined letters. */
  outlineColor: string;
  /** Its thickness, as a share of the font size. */
  outlineWidth: number;
  /** A glow instead of a stroke: how far it fades around the letters, as a share of the font size. */
  glow?: number;
  /** Turn of the plain band hiding tilted lettering on the artwork (degrees), drawn with soft edges. */
  eraseRotation?: number;
  /** Plain band over lettering on the artwork (no repaired artwork): drawn with soft edges. */
  softErase?: boolean;
  /** The bubble drawn again a little bigger (its outline as a polygon, page pixels), to give a long translation room. */
  bubbleOutline?: { points: number[]; rim: string; width: number };
  /** Shift of each line's centre from the centre of `area` (lines fitted to the bubble's shape). */
  lineX?: number[];
  align: 'left' | 'center' | 'right';
  /** Repaired artwork drawn over `erase` instead of a flat colour. */
  patch?: string;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function ctx(): CanvasRenderingContext2D {
  if (!measureCtx) {
    const c = document.createElement('canvas');
    measureCtx = c.getContext('2d');
    if (!measureCtx) throw new Error('Canvas 2D unavailable');
  }
  return measureCtx;
}

type Measure = (s: string) => number;
const spacesIn = (s: string): number => s.match(/[ \u00a0]/g)?.length ?? 0;
/** French puts a space before "!" and "?" and inside « », as it is printed: thinner than between two words. */
const THIN = /\u00a0(?=[!?;:»])|(?<=«)\u00a0/g;
const thinIn = (s: string): number => s.match(THIN)?.length ?? 0;
/** How much of a space is taken off for that. */
const THINNER = 0.4;
/** A line cut before each of these spaces: every piece but the first one is drawn a little closer. */
export const piecesOf = (line: string): string[] => line.split(/(?=\u00a0[!?;:»])|(?<=«)(?=\u00a0)/);

/** Size at which the letters are measured. */
const MEASURED_AT = 100;
/** Widths of the texts already measured, by font. */
const widths = new Map<string, Map<string, number>>();
let measuredFont = '';

/**
 * The width of texts in a font, at any size: measured at one size only. Some
 * thirty sizes are tried for each text, and asking the canvas for every one
 * of them held the screen when a page came. (The letters of the system are
 * not the same at every size: they are measured at the one asked for.)
 */
export function widthIn(font: { family: string; weight: number }, size: number): Measure {
  const at = font.family.startsWith('system-ui') ? Math.round(size * 4) / 4 : MEASURED_AT;
  const name = `${font.weight} ${at}px ${font.family}`;
  let found = widths.get(name);
  if (!found) {
    if (widths.size > 200) widths.clear();
    widths.set(name, (found = new Map()));
  }
  const known = found;
  const k = size / at;
  return (s) => {
    let w = known.get(s);
    if (w === undefined) {
      const c = ctx();
      if (measuredFont !== name) c.font = measuredFont = name;
      w = c.measureText(s).width;
      if (known.size > 20_000) known.clear();
      known.set(s, w);
    }
    return w * k;
  };
}

const CLOSING = /^[!?:;»)\]}…,.%]+$/u;
const OPENING = /^[«(\[{¿¡]+$/u;

/**
 * Marks a piece of word that follows the previous unit without a space: a
 * long compound word may go to the next line after its hyphen
 * ("REGARDE-" / "MOI."), as French lettering does, instead of the whole
 * bubble being lettered tiny to hold it on one line.
 */
const GLUE = '\u2060';

/** `line` and `unit` put together on one line (a glued unit takes no space). */
function joinUnit(line: string, unit: string, sep: string): string {
  if (!line) return unit.replace(GLUE, '');
  return unit.startsWith(GLUE) ? line + unit.slice(1) : line + sep + unit;
}

/**
 * French typography: a space before ! ? ; : and inside « », which the
 * model often left out (« D'EAU!! », « HEIN?! »). The space is glued to
 * the word before when lines are cut (see segments).
 */
export function frenchSpacing(text: string): string {
  return text
    .replace(/([\p{L}\p{N}….»"')\]])([!?;]+)/gu, '$1 $2')
    .replace(/([\p{L}\p{N}…»)])(:)(?=\s|$)/gu, '$1 $2')
    .replace(/«(?=[^\s\u00a0\u202f])/g, '« ')
    .replace(/([^\s\u00a0\u202f])»/g, '$1 »');
}

/** A line as drawn: without the glue marks. */
function drawn(line: string): string {
  return line.split(GLUE).join('').trim();
}

function segments(text: string, lang: string, noSpaces: boolean): string[] {
  if (/^fr\b/i.test(lang)) text = frenchSpacing(text);
  if (!noSpaces) {
    // Keep French-style detached punctuation (« vas-tu ? ») with its word.
    const out: string[] = [];
    let pendingOpen = '';
    for (const token of text.split(/\s+/).filter(Boolean)) {
      if (CLOSING.test(token) && out.length) out[out.length - 1] += '\u00a0' + token;
      else if (OPENING.test(token)) pendingOpen += token + '\u00a0';
      else {
        // A long compound word may break after its hyphen, between parts
        // of three letters or more ("PEUT-|ÊTRE", not "QU'EST-|CE"), or
        // before two short ones ("RENDS-|LE-MOI").
        const parts = token.replace(/[^\p{L}]/gu, '').length >= 9 ? token.split(/(?<=\p{L}{3}-)(?=\p{L}{3}|\p{L}{2}-\p{L})/u) : [token];
        out.push(pendingOpen + parts[0], ...parts.slice(1).map((p) => GLUE + p));
        pendingOpen = '';
      }
    }
    if (pendingOpen) out.push(pendingOpen.trim());
    return out;
  }
  const Seg = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Seg) return [...new Seg(lang, { granularity: 'word' }).segment(text)].map((s) => s.segment);
  return [...text];
}

/**
 * Greedy line breaking. Words wider than the box are split, unless
 * `allowSplit` is false: then null is returned so a smaller size is tried.
 */
export function wrapText(text: string, maxWidth: number, measure: Measure, lang: string, noSpaces: boolean): string[];
export function wrapText(
  text: string,
  maxWidth: number,
  measure: Measure,
  lang: string,
  noSpaces: boolean,
  allowSplit: false,
): string[] | null;
export function wrapText(
  text: string,
  maxWidth: number,
  measure: Measure,
  lang: string,
  noSpaces: boolean,
  allowSplit = true,
): string[] | null {
  const sep = noSpaces ? '' : ' ';
  const lines: string[] = [];
  for (const paragraph of text.split(/\n+/)) {
    let line = '';
    for (const raw of segments(paragraph, lang, noSpaces)) {
      const candidate = joinUnit(line, raw, sep);
      if (measure(drawn(candidate)) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (drawn(line)) lines.push(drawn(line));
      const unit = raw.replace(GLUE, '');
      if (measure(unit) <= maxWidth) {
        line = unit;
        continue;
      }
      if (!allowSplit) return null;
      // Word longer than the box: hard break by grapheme.
      line = '';
      const hyphen = noSpaces ? '' : '-';
      for (const ch of unit) {
        if (line && measure(line + ch + hyphen) > maxWidth) {
          lines.push(line + hyphen);
          line = '';
        }
        line += ch;
      }
    }
    if (drawn(line)) lines.push(drawn(line));
  }
  return lines;
}

/** The pieces of a text that lines are made of, and where a line has to end. */
interface Units {
  /** Without their glue. */
  text: string[];
  /** Follows the previous one without a space. */
  glued: boolean[];
  /** A line break of the text comes after it. */
  ends: boolean[];
  /** A piece of a word that goes on: a line that ends after it takes a hyphen. */
  soft: boolean[];
}

const VOWEL = /[aeiouyàâäáãéèêëíîïóôöõúùûüÿœæ]/i;
const TOGETHER = /^(?:[bcdfgkptv][rl]|[cpst]h|gn)$/i;
/** Languages whose words are cut by the syllables below. */
const SYLLABIC = /^(fr|es|pt|it|ca|ro)\b/i;

/**
 * A long word cut where a line may end, by its syllables ("LENDE" "MAIN"),
 * three letters or more on each side. In one piece when it is short.
 */
export function syllables(word: string): string[] {
  const letters = (s: string) => s.replace(/[^\p{L}]/gu, '').length;
  if (letters(word) < 8 || /\p{L}-\p{L}/u.test(word)) return [word];
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i < word.length; i++) {
    if (!VOWEL.test(word[i]) || VOWEL.test(word[i + 1] ?? '')) continue;
    // The consonants up to the next vowel.
    let next = i + 1;
    while (next < word.length && /\p{L}/u.test(word[next]) && !VOWEL.test(word[next])) next++;
    const between = next - i - 1;
    if (between < 1 || !VOWEL.test(word[next] ?? '')) continue;
    const cut = between >= 2 && TOGETHER.test(word.slice(next - 2, next)) ? next - 2 : next - 1;
    if (letters(word.slice(from, cut)) < 3 || letters(word.slice(cut)) < 3) continue;
    out.push(word.slice(from, cut));
    from = cut;
  }
  return [...out, word.slice(from)];
}

/** `split`: long words may be cut by syllables. */
function unitsOf(text: string, lang: string, noSpaces: boolean, split = false): Units {
  const out: Units = { text: [], glued: [], ends: [], soft: [] };
  for (const paragraph of text.split(/\n+/)) {
    for (const u of segments(paragraph, lang, noSpaces)) {
      const pieces = split && !noSpaces && SYLLABIC.test(lang) ? syllables(u.replace(GLUE, '')) : [u.replace(GLUE, '')];
      pieces.forEach((p, k) => {
        out.text.push(p);
        out.glued.push(noSpaces || k > 0 || u.startsWith(GLUE));
        out.ends.push(false);
        out.soft.push(k < pieces.length - 1);
      });
    }
    if (out.ends.length) out.ends[out.ends.length - 1] = true;
  }
  return out;
}

/** Words that belong to the next one: a line does not end after them. */
const SMALL = /^(?:l[ae]s?|une?|des?|du|aux?|et|ou|[cdlmst]es|[mst](?:on|a)|ce|cet(?:te)?|que?|qui|ne|se|je|tu|ils?|en|par|sur|the|an?|of|to|in|on|at|my|your|his|her|and|or|el|los|las|del|y|o|der|die|das|und)$/i;

/**
 * A text cut into exactly as many lines as there are `rooms`, each within
 * its room. Of all the ways to do it, the one whose lines fill their rooms
 * most evenly, and that goes to the next line where the sentence pauses
 * rather than after an article ("… QUE JE NE / PERDRAIS PLUS"). Null when it
 * does not fit.
 */
function breakInto(units: Units, measure: Measure, rooms: number[]): { lines: string[]; cost: number } | null {
  const u = units.text.length;
  const n = rooms.length;
  if (u === 0 || n > u) return null;
  const space = measure('a a') - measure('aa');
  // (What leaning letters go past their line, once for each line.)
  const over = measure('');
  const dash = measure('-') - over;
  const widths = units.text.map((t) => measure(t) - over);
  // What ending a line after each unit costs.
  const after = units.text.map((t, i) => {
    if (i === u - 1 || units.ends[i]) return 0;
    if (units.soft[i]) return 0.16;
    if (units.glued[i + 1]) return 0.06;
    if (/[.!?…,:;»)\]}]["'”’]?$/u.test(t)) return -0.03;
    return SMALL.test(t) ? 0.05 : t.replace(/[^\p{L}\p{N}]/gu, '').length <= 3 ? 0.025 : 0;
  });
  // best[k][j]: the first j units on the first k lines.
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(u + 1).fill(Infinity));
  const from: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(u + 1).fill(-1));
  best[0][0] = 0;
  for (let k = 1; k <= n; k++) {
    const room = rooms[k - 1];
    for (let i = k - 1; i < u; i++) {
      if (best[k - 1][i] === Infinity) continue;
      let w = over;
      for (let j = i; j < u; j++) {
        w += widths[j] + (j > i && !units.glued[j] ? space : 0);
        if (w > room) break;
        const full = units.soft[j] ? w + dash : w;
        if (full > room) continue;
        const slack = (room - full) / room;
        // The last line may be shorter than the others.
        const cost = best[k - 1][i] + slack * slack * (k === n && n > 1 ? 0.7 : 1) + after[j];
        if (cost < best[k][j + 1]) {
          best[k][j + 1] = cost;
          from[k][j + 1] = i;
        }
        if (units.ends[j]) break;
      }
    }
  }
  if (best[n][u] === Infinity) return null;
  const lines: string[] = [];
  for (let k = n, j = u; k > 0; k--) {
    const i = from[k][j];
    const line = units.text.slice(i, j).reduce((all, t, x) => all + (x > 0 && !units.glued[i + x] ? ' ' : '') + t, '').trim();
    lines.unshift(units.soft[j - 1] ? `${line}-` : line);
    j = i;
  }
  return { lines, cost: best[n][u] / n };
}

/** The lines of a text, one under the other, in sizes of the font. */
export interface Spacing {
  /** From one to the next. */
  pitch: number;
  /** Height of the capitals, in the middle of their line, when the original was measured: what is above the first line and under the last one is no part of the text then. */
  cap?: number;
  /** How many lines it should have, all else being equal. */
  like?: number;
  /** No line wider than that, around that place of the page: about as wide as the original. */
  within?: { at: number; wide: number };
}
const USUAL: Spacing = { pitch: LINE_HEIGHT };

/** Height of `n` lines, in sizes of the font. */
const tall = (n: number, { pitch, cap }: Spacing): number => (cap === undefined ? n * pitch : (n - 1) * pitch + cap * 1.1);
/** What a number of lines costs: about as many as the original, or few. */
const crowd = (n: number, fewest: number, { like }: Spacing): number => (like === undefined ? (n - fewest) * 0.02 : Math.abs(n - like) * 0.015 + (n - fewest) * 0.004);

/** The lines of a text at a size in a box of even width, the best number of them; null when it does not fit. */
function fitToBox(text: string, box: { w: number; h: number }, size: number, measure: Measure, lang: string, noSpaces: boolean, split: boolean, spacing: Spacing): string[] | null {
  const units = unitsOf(text, lang, noSpaces, split);
  let best: { lines: string[]; cost: number } | null = null;
  for (let n = 1; n <= units.text.length && tall(n, spacing) * size <= box.h; n++) {
    const set = breakInto(units, measure, new Array<number>(n).fill(box.w));
    if (!set) continue;
    const cost = set.cost + crowd(n, 0, spacing);
    if (best && cost >= best.cost && n > (spacing.like ?? 0)) break;
    if (!best || cost < best.cost) best = { lines: set.lines, cost };
  }
  return best?.lines ?? null;
}

/**
 * Lines of one or two letters ("TE", "JE") in the middle of a text, and half
 * as much those of three: a column of small words, hard to read. (The first
 * and the last line of an oval bubble are short as a rule: "NE / T'APPROCHE /
 * PAS DE / LUI !!".)
 */
function shortLines(lines: string[]): number {
  return lines.slice(1, -1).reduce((sum, l) => {
    const n = l.replace(/[^\p{L}\p{N}]/gu, '').length;
    return sum + (n <= 2 ? 1 : n === 3 ? 0.5 : 0);
  }, 0);
}

/** The biggest size, from `lo` to `hi`, at which `fit` finds a place for the text. */
function biggest<T>(lo: number, hi: number, fit: (size: number) => T | null): { size: number; value: T } | null {
  let found: { size: number; value: T } | null = null;
  for (let i = 0; i < 14 && hi - lo > 0.25; i++) {
    const mid = (lo + hi) / 2;
    const value = fit(mid);
    if (value) {
      found = { size: mid, value };
      lo = mid;
    } else hi = mid;
  }
  return found;
}

/**
 * Evens out the lines of a wrapped text, in the same number. Greedy
 * wrapping fills the first lines and leaves an orphan word on the last one
 * ("…si / tard ?"); lettering reads better as a compact, centred block.
 */
export function balanceLines(
  text: string,
  lines: string[],
  maxWidth: number,
  measure: Measure,
  lang: string,
  noSpaces: boolean,
): string[] {
  if (lines.length < 2) return lines;
  // About as wide as the lines have to be, not the whole room: lines of the
  // same length, whatever is left on their sides.
  const total = lines.reduce((a, l) => a + measure(l), 0);
  const units = unitsOf(text, lang, noSpaces);
  for (const k of [1.08, 1.2, 1.4, Infinity]) {
    const room = Math.min(maxWidth, (total / lines.length) * k);
    const even = breakInto(units, measure, lines.map(() => room));
    if (even) return even.lines;
    if (room === maxWidth) break;
  }
  let best = lines;
  let lo = 0;
  let hi = Math.max(...lines.map(measure));
  for (let i = 0; i < 8 && hi - lo > 1; i++) {
    const mid = (lo + hi) / 2;
    const candidate = wrapText(text, Math.min(mid, maxWidth), measure, lang, noSpaces, false);
    if (candidate && candidate.length <= lines.length) {
      best = candidate;
      hi = mid;
    } else lo = mid;
  }
  return best;
}

/** Lettering written in capitals only, as most comics and scanlations are. */
export function isAllCaps(text: string): boolean {
  let cased = 0;
  let upper = 0;
  for (const ch of text) {
    const up = ch.toUpperCase();
    if (up === ch.toLowerCase()) continue; // digits, punctuation, scripts without case
    cased++;
    if (ch === up) upper++;
  }
  return cased >= 3 && upper / cased >= 0.8;
}

/** Translation size allowed for an original line box of height 1. */
const SIZE_RATIO = 1.2;
/**
 * The line box of capitals-only lettering is its cap height, about 0.7 em,
 * while the translation is set in mixed case: same factor on the real em size.
 */
const SIZE_RATIO_CAPS = 1.5;

function fits(lines: string[], size: number, box: { w: number; h: number }, measure: Measure, spacing: Spacing): boolean {
  if (tall(lines.length, spacing) * size > box.h) return false;
  return lines.every((l) => measure(l) <= box.w + 0.5);
}

function clampBox(b: Box, W: number, H: number): Box {
  const x = Math.max(0, b.x);
  const y = Math.max(0, b.y);
  return { x, y, w: Math.min(W, b.x + b.w) - x, h: Math.min(H, b.y + b.h) - y };
}

/**
 * A bubble that can be drawn again bigger: a smooth, round or oval shape in
 * one piece, holding all of the original lettering. A spiky bubble (a
 * shout), one with gaps (cut by a panel border) or one only partly found
 * was redrawn as a broken polygon, the English left visible beside it.
 */
export function growable(shape: NonNullable<Bubble['shape']>, text: Box): boolean {
  const rows = shape.x.length / 2;
  if (rows < 6) return false;
  const widths: number[] = [];
  for (let i = 0; i < rows; i++) {
    const l = shape.x[i * 2];
    const r = shape.x[i * 2 + 1];
    if (r < l) return false;
    widths.push(r - l);
  }
  const sorted = [...widths].sort((a, b) => a - b);
  const typical = sorted[Math.floor(rows * 0.75)];
  // A box (a narration box, a square bubble): drawn again bigger, its
  // corners came out cut, a polygon over the panel. Its text gets smaller.
  const widest = sorted[rows - 1];
  if (widths.filter((w) => w >= widest * 0.96).length >= rows * 0.7) return false;
  for (let i = 1; i < rows; i++) {
    // The sides of a round bubble move little from one row to the next.
    const jump = Math.max(Math.abs(shape.x[i * 2] - shape.x[i * 2 - 2]), Math.abs(shape.x[i * 2 + 1] - shape.x[i * 2 - 1]));
    if (jump > Math.max(4, typical * 0.12) * Math.max(1, shape.step / 4)) return false;
  }
  for (let i = 1; i < rows - 1; i++) {
    // A spike: a row much wider than both its neighbours.
    if (widths[i] - Math.max(widths[i - 1], widths[i + 1]) > typical * 0.08) return false;
  }
  const top = shape.y;
  const bottom = shape.y + (rows - 1) * shape.step;
  return top <= text.y + text.h * 0.25 && bottom >= text.y + text.h * 0.75 && ovalOf(shape) !== null;
}

/**
 * The oval a bubble is, from the rows of its body; null when it is no oval
 * (cut by the edge of a panel or of the page, spiky, a box). Drawn again
 * from its rows, a bubble came out with a scalloped rim, over the border of
 * its panel.
 */
export function ovalOf(shape: NonNullable<Bubble['shape']>): { cx: number; cy: number; rx: number; ry: number } | null {
  const { body, bodyY, step } = shape;
  if (!body || bodyY === undefined || body.length < 12) return null;
  const n = body.length / 2;
  const rows = Array.from({ length: n }, (_, i) => ({ y: bodyY + i * step, mid: (body[i * 2] + body[i * 2 + 1]) / 2, half: (body[i * 2 + 1] - body[i * 2]) / 2 }));
  // half² = a·y² + b·y + c on an oval: the parabola closest to the rows.
  const y0 = rows[Math.floor(n / 2)].y;
  const s = [0, 0, 0, 0, 0];
  const t = [0, 0, 0];
  for (const r of rows) {
    const y = r.y - y0;
    for (let k = 0; k < 5; k++) s[k] += y ** k;
    for (let k = 0; k < 3; k++) t[k] += r.half ** 2 * y ** k;
  }
  const det = (m: number[][]) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const m = [[s[0], s[1], s[2]], [s[1], s[2], s[3]], [s[2], s[3], s[4]]];
  const d = det(m);
  if (!d) return null;
  const at = (k: number) => det(m.map((row, i) => row.map((v, j) => (j === k ? t[i] : v)))) / d;
  const [c, b, a] = [at(0), at(1), at(2)];
  if (a >= 0) return null;
  const peak = -b / (2 * a);
  const rx = Math.sqrt(Math.max(0, c - (b * b) / (4 * a)));
  const ry = rx / Math.sqrt(-a);
  const mids = rows.map((r) => r.mid).sort((p, q) => p - q);
  const cx = mids[n >> 1];
  // Nine rows out of ten on the oval (its tail leaves it for a few).
  const off = rows.filter((r) => {
    const half = rx * Math.sqrt(Math.max(0, 1 - ((r.y - y0 - peak) / ry) ** 2));
    return Math.abs(r.half - half) > rx * 0.05 + 1 || Math.abs(r.mid - cx) > rx * 0.04 + 1;
  }).length;
  return rx > 0 && off <= n * 0.1 ? { cx, cy: y0 + peak, rx, ry } : null;
}

/**
 * An oval bubble's shape made `k` times bigger around its centre, the margin
 * to its rim kept, within the page; with the polygon of its new rim.
 */
export function grownShape(
  shape: NonNullable<Bubble['shape']>,
  oval: { cx: number; cy: number; rx: number; ry: number },
  k: number,
  page: { width: number; height: number },
): { shape: NonNullable<Bubble['shape']>; outline: number[] } {
  const inset = shape.inset ?? 0;
  const rows = shape.x.length / 2;
  const { cx, cy } = oval;
  const x: number[] = [];
  for (let i = 0; i < rows; i++) {
    const l = shape.x[i * 2];
    const r = shape.x[i * 2 + 1];
    if (r < l) {
      x.push(0, -1);
      continue;
    }
    x.push(Math.round(Math.max(0, cx + (l - inset - cx) * k) + inset), Math.round(Math.min(page.width, cx + (r + inset - cx) * k) - inset));
  }
  const outline: number[] = [];
  for (let i = 0; i < 72; i++) {
    const t = (Math.PI * 2 * i) / 72;
    outline.push(
      Math.round(Math.min(page.width, Math.max(0, cx + Math.cos(t) * oval.rx * k)) * 10) / 10,
      Math.round(Math.min(page.height, Math.max(0, cy + Math.sin(t) * oval.ry * k)) * 10) / 10,
    );
  }
  const y0 = cy + (shape.y - cy) * k;
  return { shape: { ...shape, y: Math.round(y0), step: shape.step * k, x }, outline };
}

/**
 * Lines of `text` at `size` fitted to the shape of a bubble: each line as
 * wide as the bubble is at its height, the block centred on `cy` (moved to
 * stay inside), in the number of lines that fills it best. Null when it does
 * not fit. `airy` (0 to 1): more room left between the text and the rim
 * (below 0: less). `split`: long words may be cut by syllables.
 */
export function fitToShape(
  text: string,
  shape: NonNullable<Bubble['shape']>,
  size: number,
  measure: Measure,
  lang: string,
  noSpaces: boolean,
  cy: number,
  airy = 0,
  split = false,
  spacing = USUAL,
): { lines: string[]; left: number[]; right: number[]; top: number; lineH: number } | null {
  const lh = size * spacing.pitch;
  // Above and under the letters of a line, in its height.
  const spare = spacing.cap === undefined ? 0 : Math.max(0, (lh - size * spacing.cap * 1.1) / 2);
  const rows = shape.x.length / 2;
  // Some air between the lines and the rim, as a letterer leaves: the
  // text touched the spikes of shouted bubbles at the top and the bottom.
  // Less of it in a box, as wide at its first line as anywhere.
  const wide: number[] = [];
  for (let i = 0; i < rows; i++) wide.push(shape.x[i * 2 + 1] - shape.x[i * 2]);
  const widest = Math.max(...wide);
  const box = wide.filter((w) => w >= widest * 0.92).length >= rows * 0.75;
  const airY = lh * (0.4 + airy * 0.2) * (box ? 0.35 : 1);
  const airX = size * (0.25 + airy * 0.35);
  const first = shape.y + airY;
  const last = shape.y + (rows - 1) * shape.step - airY;
  const units = unitsOf(text, lang, noSpaces, split);
  const { within } = spacing;
  const room = (y0: number, y1: number): [number, number] | null => {
    let l = within ? within.at - within.wide / 2 : -Infinity;
    let r = within ? within.at + within.wide / 2 : Infinity;
    const i0 = Math.max(0, Math.floor((y0 - shape.y) / shape.step));
    const i1 = Math.min(rows - 1, Math.ceil((y1 - shape.y) / shape.step));
    for (let i = i0; i <= i1; i++) {
      l = Math.max(l, shape.x[i * 2] + airX);
      r = Math.min(r, shape.x[i * 2 + 1] - airX);
    }
    return r > l ? [l, r] : null;
  };
  let best: { lines: string[]; left: number[]; right: number[]; top: number; lineH: number } | null = null;
  let bestCost = Infinity;
  let fewest = 0;
  for (let n = 1; n <= units.text.length && n * lh - spare * 2 <= last - first + shape.step; n++) {
    const top = Math.min(Math.max(first - spare, cy - (n * lh) / 2), last + shape.step + spare - n * lh);
    const spans: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const s = room(top + i * lh + spare, top + (i + 1) * lh - spare);
      if (!s) break;
      spans.push(s);
    }
    if (spans.length < n) continue;
    const set = breakInto(units, measure, spans.map((s) => s[1] - s[0]));
    if (!set) continue;
    if (!fewest) fewest = n;
    // The fewer lines the better, all else being equal.
    const cost = set.cost + crowd(n, fewest, spacing);
    if (cost < bestCost) {
      bestCost = cost;
      best = { lines: set.lines, left: spans.map((s) => s[0]), right: spans.map((s) => s[1]), top, lineH: lh };
    }
    if (n >= Math.max(fewest + 2, (spacing.like ?? 0) + 1)) break;
  }
  return best;
}

const cache = new Map<string, BubbleLayout | null>();
/** Those already asked for, by the text itself: found without looking at what it is made of. */
let known = new WeakMap<Bubble, { as: string; layout: BubbleLayout | null }>();

/** Computes where and how big the translation of a bubble is drawn. */
export function layoutBubble(b: Bubble, page: { width: number; height: number }, opts: LayoutOptions): BubbleLayout | null {
  const as = `${page.width} ${page.height} ${opts.font} ${opts.letterCase} ${opts.target}`;
  const found = known.get(b);
  if (found?.as === as) return found.layout;
  // Its letters are on their way: shown once they are there, not in others meanwhile.
  if (!faceReady(b, opts.font)) return null;
  const layout = layOut(b, page, opts);
  known.set(b, { as, layout });
  return layout;
}

/** Time given at once to the texts laid out ahead, and the quiet needed before it: the finger on the screen comes first. */
const SLICE = 6;
const QUIET = 160;

/** Lays out the texts of these pages while nothing moves, in the order they will be read from page `from`. Returns what stops it. */
export function layAhead(pages: Page[], from: number, opts: LayoutOptions): () => void {
  const todo = [...pages.slice(from), ...pages.slice(0, from).reverse()].flatMap((page) => page.bubbles.map((b) => ({ b, page })));
  let next = 0;
  let moved = 0;
  const onScroll = () => void (moved = performance.now());
  const work = () => {
    const start = performance.now();
    if (start - moved < QUIET) return void (timer = setTimeout(work, QUIET));
    while (next < todo.length && performance.now() - start < SLICE) layoutBubble(todo[next].b, todo[next++].page, opts);
    if (next < todo.length) timer = setTimeout(work, 12);
  };
  let timer = setTimeout(work, 250);
  window.addEventListener('scroll', onScroll, { passive: true });
  return () => {
    clearTimeout(timer);
    window.removeEventListener('scroll', onScroll);
  };
}

function layOut(b: Bubble, page: { width: number; height: number }, opts: LayoutOptions): BubbleLayout | null {
  const text = b.translation.trim();
  if (!text || b.hidden || b.asDrawn) return null;
  // Only OCR measures the line box itself; AI boxes include the line spacing.
  const capsSource = b.confidence !== undefined && isAllCaps(b.original);
  const key = JSON.stringify([
    b.x, b.y, b.w, b.h, b.area, b.room, b.shape, text, b.fill, b.color, b.fontScale, b.fontSize, b.outline, b.outlineColor, b.outlineWidth, b.glow, b.slant,
    page.width, page.height, capsSource, b.rotation, b.align, b.vertical, b.seam, b.patchBox, b.patch?.length, b.patch?.slice(-24), b.roomy, b.caps, b.offset,
    b.lettering, opts.font, opts.letterCase, opts.target,
  ]);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const letters = setLetters(b, opts.font);
  const noSpaces = Boolean(targetLanguage(opts.target).noSpaces);
  // Same case as the source: scanlations lettered in capitals stay in capitals.
  // A short cry ("I…", "UM…") on a page lettered in capitals is in capitals
  // too (it came out "Je…", "Euh…" beside the capitals of the page).
  const upper = opts.letterCase === 'upper' || (opts.letterCase === 'original' && (b.caps || isAllCaps(b.original)));
  const display = upper && !noSpaces ? text.toLocaleUpperCase(opts.target) : text;
  const best = settings(b, letters, display).reduce<{ placed: Placed; score: number; full: boolean } | null>((sofar, way) => {
    if (sofar?.full) return sofar;
    const placed = place(b, page, display, opts.target, noSpaces, capsSource, letters, way);
    const close = placed.size / placed.wanted;
    const share = close >= 0.97 ? 1 : close;
    /** Lines more or less than it should have. */
    const off = way.spacing.like === undefined ? 0 : Math.abs(placed.lines.length - way.spacing.like);
    // A bubble drawn again bigger only when nothing else will do.
    const score = share * way.worth * (1 - Math.min(3, off) * 0.012) * (placed.bubbleOutline ? 0.92 : 1);
    return sofar && sofar.score >= score ? sofar : { placed, score, full: share === 1 && off === 0 && !placed.bubbleOutline };
  }, null)!.placed;
  const layout = finish(b, best, letters, targetLanguage(opts.target).rtl);
  if (cache.size > 4000) cache.clear();
  cache.set(key, layout);
  return layout;
}

/** A way to set a text: from one line to the next, letters narrower than the original's, and what it is worth beside the first one. */
interface Way {
  spacing: Spacing;
  narrow: number;
  worth: number;
}

const ACCENTED = /[\u00c0-\u00d6\u00d8-\u00de\u0100-\u017f]/;

/**
 * Like the original, as wide a block of lines as far apart; and, when the
 * translation is too long for that, wherever there is room, its lines closer,
 * then its letters a little narrower too, before they get smaller.
 */
function settings(b: Bubble, letters: Lettered, display: string): Way[] {
  const { cap, lead, rows, wide } = b.lettering ?? {};
  if (!cap) return [{ spacing: { pitch: lead ? between(lead, 1.4, 2) * letters.cap : LINE_HEIGHT }, narrow: 1, worth: 1 }];
  // "É" goes over the capitals, "g" under the line.
  const least = display !== display.toUpperCase() || ACCENTED.test(display) ? 1.4 : 1.25;
  const wanted = between(lead ?? 1.5, least, 2.2);
  const tight = Math.max(least, Math.min(wanted, 1.45));
  const width = widthIn(letters, MEASURED_AT);
  const long = (s: string) => Math.max(1, width(s.replace(/\s+/g, ' ').trim()));
  const longer = long(display) / long(isAllCaps(display) ? b.original.toUpperCase() : b.original);
  // Twice as long, about half again as many lines.
  const like = rows && Math.max(1, Math.round(rows * Math.sqrt(longer)));
  const way = (pitch: number, narrow: number, worth: number, within?: Spacing['within']): Way => ({ spacing: { pitch: pitch * letters.cap, cap: letters.cap, like, within }, narrow, worth });
  // (Written from top to bottom, or in signs of another kind: its width says nothing.)
  const block = like && like > 1 && wide && !b.vertical ? b.w * longer * (rows / like) : 0;
  const within = (k: number) => ({ at: b.x + b.w / 2, wide: block * k });
  return [...(block ? [way(wanted, 1, 1, within(1.06)), way(wanted, 1, 0.996, within(1.2))] : []), way(wanted, 1, block ? 0.99 : 1), ...(wanted > tight * 1.03 ? [way(tight, 1, 0.975)] : []), way(tight, 0.92, 0.94)];
}

const between = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** A text put in its place. */
interface Placed {
  size: number;
  /** The size of the original letters. */
  wanted: number;
  lines: string[];
  area: Box;
  padding: number;
  erase: Box;
  radius: number;
  lineX?: number[];
  bubbleOutline?: BubbleLayout['bubbleOutline'];
  spacing: Spacing;
  narrow: number;
}

/** The size of the original letters, when they were not measured. */
const sizeOf = (b: Bubble): number => Math.max(8, b.fontSize ?? 22);

/** The room of a text, and what hides its original letters; `original`: their size. */
function groundOf(b: Bubble, page: { width: number; height: number }, original: number): Pick<Placed, 'area' | 'erase' | 'radius'> {
  let area: Box;
  let erase: Box;
  let radius: number;
  if (b.area) {
    area = b.area;
    // Rounded corners must not uncover the corners of the original lettering.
    radius = Math.min(8, Math.min(b.w, b.h) * 0.1);
    const pad = Math.max(3, original * 0.15) + radius * 0.45;
    erase = clampBox({ x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 }, page.width, page.height);
  } else {
    const padX = Math.min(b.w * 0.12, original * 0.6) + 3;
    const padY = Math.min(b.h * 0.12, original * 0.4) + 3;
    // A text cut between two pages is laid out whole on each of them (each
    // shows its part): cut to the page, the two halves were laid out
    // differently, one of them in tiny letters.
    const box = { x: b.x - padX, y: b.y - padY, w: b.w + padX * 2, h: b.h + padY * 2 };
    area = b.seam ? { ...clampBox({ ...box, y: 0 }, page.width, Infinity), y: box.y, h: box.h } : clampBox(box, page.width, page.height);
    erase = area;
    radius = Math.min(padX, padY) * 1.5;
  }
  if (b.patch && b.patchBox) {
    // Lettering over artwork: the repaired artwork replaces the flat fill.
    erase = b.patchBox;
    radius = 0;
  }
  // Tilted lettering on the artwork: the box holds the tilted lines; the
  // translation is set in the lines' own frame, as long and as tall as they
  // are, then turned like them.
  if (!b.area && b.rotation && Math.abs(b.rotation) <= 35) {
    const t = (Math.abs(b.rotation) * Math.PI) / 180;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    const d = cos * cos - sin * sin;
    const w = Math.max(area.w * 0.5, (area.w * cos - area.h * sin) / d);
    const h = Math.max(original * 1.6, (area.h * cos - area.w * sin) / d);
    area = { x: area.x + area.w / 2 - w / 2, y: area.y + area.h / 2 - h / 2, w, h };
    // Without repaired artwork, the plain band follows the lines instead of
    // covering the whole upright box (and the drawing around it).
    if (!b.patch) {
      const pad = original * 0.35;
      erase = { x: area.x - pad, y: area.y - pad, w: area.w + pad * 2, h: area.h + pad * 2 };
      radius = original * 0.6;
    }
  }
  return { area, erase, radius };
}

/** The angle of the plain band that hides leaning letters. */
const turnOf = (b: Bubble): number | undefined => (!b.area && !b.patch && b.rotation && Math.abs(b.rotation) <= 35 ? b.rotation : undefined);

/** What hides the original letters of a text (page pixels): the drawing repaired under them, or a plain band, turned like them. */
export interface Erased extends Box {
  patch?: string;
  fill: string;
  turn?: number;
}

/** What hides the original letters of a text; null: they are left on the page. */
export function erasedOf(b: Bubble, page: { width: number; height: number }): Erased | null {
  if (!b.translation.trim() || b.hidden || b.asDrawn) return null;
  return { ...groundOf(b, page, sizeOf(b)).erase, patch: b.patchBox && b.patch, fill: b.fill ?? '#ffffff', turn: turnOf(b) };
}

function place(b: Bubble, page: { width: number; height: number }, display: string, lang: string, noSpaces: boolean, capsSource: boolean, letters: Lettered, { spacing, narrow }: Way): Placed {
  // (Its size is that of the letters of Comic Neue.)
  const original = sizeOf(b) * (b.lettering?.face ? 0.675 / letters.cap : 1);
  /** The letters of the original were measured: the translation is written in the same size. */
  const measured = b.lettering?.cap ? b.lettering.cap / letters.cap : undefined;
  const { erase, radius, ...ground } = groundOf(b, page, original);
  let { area } = ground;
  if (b.area && spacing.within && !b.rotation) {
    const w = Math.min(area.w, spacing.within.wide + Math.min(area.w, area.h) * 0.12);
    area = { ...area, x: between(spacing.within.at - w / 2, area.x, area.x + area.w - w), w };
  }
  // Vertical source text (manga) leaves a tall, narrow box: widen it a bit.
  if (!b.area && b.vertical && area.w < area.h * 0.6) {
    const w = Math.min(area.h * 0.6, page.width);
    area = clampBox({ x: area.x + area.w / 2 - w / 2, y: area.y, w, h: area.h }, page.width, page.height);
  }
  let padding = Math.max(1, Math.min(area.w, area.h) * 0.06);
  /** From which share of its size a text is as big as it should be. */
  const full = measured ? 0.95 : 0.93;
  const inner = { w: area.w - padding * 2, h: area.h - padding * 2 };

  const measureAt = (size: number): Measure => {
    const width = widthIn(letters, size);
    const wide = letters.stretch * narrow;
    // (The top of leaning letters goes further than their feet.)
    const lean = Math.abs(b.slant ?? 0) * size * 0.7 + letters.bold * size;
    const apart = letters.apart * size;
    const thin = width(' ') * THINNER;
    return (s) => (width(s) + spacesIn(s) * apart - thinIn(s) * thin) * wide + lean;
  };
  const scale = b.fontScale ?? 1;
  // Latin letters look smaller than CJK ones at the same pixel size.
  // Lettering on the artwork keeps its size: a short translation of a
  // small handwritten line grew to fill its box and looked shouted.
  // A bubble known by its shape only (no inner box found) is a bubble too:
  // held to the size of the original, its French came out a quarter smaller
  // than the English, in a bubble with room to spare.
  // (Letters measured one by one on the artwork, `room`: exactly their size.)
  const ratio = b.area || b.shape ? (capsSource ? SIZE_RATIO_CAPS : SIZE_RATIO) : b.room ? 1.14 : 1.05;
  const maxSize = measured ? measured * scale * 1.02 : Math.max(8, original * ratio * scale);
  /** The size of the original letters. */
  const wanted = (measured ?? original) * scale;
  const minSize = Math.max(6, Math.min(original * 0.4, 12));
  let size = minSize;
  let lines = wrapText(display, inner.w, measureAt(minSize), lang, noSpaces);
  let lo = minSize;
  let hi = maxSize;
  // Binary search for the biggest font size that fits the area.
  for (let i = 0; i < 14 && hi - lo > 0.25; i++) {
    const mid = (lo + hi) / 2;
    const m = measureAt(mid);
    // Prefer a smaller font over splitting a word in two.
    const l = wrapText(display, inner.w, m, lang, noSpaces, false);
    if (l && fits(l, mid, inner, m, spacing)) {
      lo = mid;
      size = mid;
      lines = l;
    } else hi = mid;
  }
  if (size === minSize) lines = wrapText(display, inner.w, measureAt(minSize), lang, noSpaces);
  lines = balanceLines(display, lines, inner.w, measureAt(size), lang, noSpaces);

  // Lettering on the artwork, whose translation needs more place than the
  // original took: it takes some of what is free around, down and up first,
  // as a letterer adds a line, then on the sides.
  if (!b.area && !b.shape && b.room && b.seam === undefined && size < maxSize * full) {
    const room = b.room;
    const t = (Math.abs(b.rotation ?? 0) * Math.PI) / 180;
    for (const [kw, kh] of [[1, 1.35], [1.12, 1.45], [1.25, 1.7], [1.4, 2.1], [1.6, 2.5]]) {
      let w = area.w * kw;
      let h = area.h * kh;
      if (!t) {
        w = Math.min(w, room.w);
        h = Math.min(h, room.h);
      }
      const cx = area.x + area.w / 2;
      const cy = area.y + area.h / 2;
      // What it takes on the page, tilted or not.
      const bw = w * Math.cos(t) + h * Math.sin(t);
      const bh = w * Math.sin(t) + h * Math.cos(t);
      if (t && (cx - bw / 2 < room.x || cx + bw / 2 > room.x + room.w || cy - bh / 2 < room.y || cy + bh / 2 > room.y + room.h)) break;
      const left = b.align === 'left' ? area.x : b.align === 'right' ? area.x + area.w - w : cx - w / 2;
      const grown = t
        ? { x: cx - w / 2, y: cy - h / 2, w, h }
        : { x: Math.min(Math.max(room.x, left), room.x + room.w - w), y: Math.min(Math.max(room.y, cy - h / 2), room.y + room.h - h), w, h };
      const pad2 = Math.max(1, Math.min(grown.w, grown.h) * 0.06);
      const in2 = { w: grown.w - pad2 * 2, h: grown.h - pad2 * 2 };
      let found: { size: number; lines: string[] } | null = null;
      let lo2 = size;
      let hi2 = maxSize;
      for (let i = 0; i < 12 && hi2 - lo2 > 0.25; i++) {
        // The biggest size first: with the room, it often fits at once.
        const mid = i === 0 ? hi2 : (lo2 + hi2) / 2;
        const m = measureAt(mid);
        const l = wrapText(display, in2.w, m, lang, noSpaces, false);
        if (l && fits(l, mid, in2, m, spacing)) {
          found = { size: mid, lines: l };
          lo2 = mid;
          if (i === 0) break;
        } else hi2 = mid;
      }
      if (!found || found.size < size * 1.04) continue;
      area = grown;
      padding = pad2;
      size = found.size;
      lines = balanceLines(display, found.lines, in2.w, measureAt(size), lang, noSpaces);
      if (size >= maxSize * full) break;
    }
  }

  // Lettering on the artwork, with a translation much longer than the
  // original: the room for it grows over the drawing around (the original
  // letters stay erased as before), up to half again, instead of the
  // French being written tiny in the place of a short English line.
  if (!b.area && !b.shape && !b.room && b.roomy && b.seam === undefined && size < maxSize * 0.8) {
    for (const k of [1.15, 1.3, 1.5]) {
      const grown = clampBox(
        { x: area.x + (area.w * (1 - k)) / 2, y: area.y + (area.h * (1 - k)) / 2, w: area.w * k, h: area.h * k },
        page.width,
        page.height,
      );
      const pad2 = Math.max(1, Math.min(grown.w, grown.h) * 0.06);
      const in2 = { w: grown.w - pad2 * 2, h: grown.h - pad2 * 2 };
      let s2 = 0;
      let l2: string[] | null = null;
      let lo2 = size;
      let hi2 = maxSize;
      for (let i = 0; i < 12 && hi2 - lo2 > 0.25; i++) {
        const mid = (lo2 + hi2) / 2;
        const m = measureAt(mid);
        const l = wrapText(display, in2.w, m, lang, noSpaces, false);
        if (l && fits(l, mid, in2, m, spacing)) {
          lo2 = mid;
          s2 = mid;
          l2 = l;
        } else hi2 = mid;
      }
      if (l2 && s2 > size * 1.08) {
        area = grown;
        padding = pad2;
        size = s2;
        lines = balanceLines(display, l2, in2.w, measureAt(s2), lang, noSpaces);
        if (s2 >= maxSize * 0.8) break;
      }
    }
  }

  // Which lines read best: a little smaller rather than a word of two
  // letters on each line ("S'IL / TE / PLAÎT").
  const looks = (l: string[], s: number, from: number) => shortLines(l) * 0.05 + l.length * 0.02 + (1 - s / from) * 0.5;
  const smaller = (from: number) => [0.95, 0.9, 0.86, 0.82].map((k) => from * k).filter((s) => s >= wanted * 0.75);
  if (!b.shape) {
    const box = { w: area.w - padding * 2, h: area.h - padding * 2 };
    const set = (s: number, split: boolean, h = box.h, w = box.w) => fitToBox(display, { w, h }, s, measureAt(s), lang, noSpaces, split, spacing);
    // Long words in a narrow place: cut by syllables rather than lettered tiny.
    const cut = size < wanted * 0.68 ? biggest(size * 1.2, Math.min(maxSize, wanted), (s) => set(s, true)) : null;
    if (cut) {
      size = cut.size;
      lines = cut.value;
    } else if (size <= minSize && !noSpaces) {
      // A short word that does not fit even in the smallest letters was cut
      // anywhere ("D'ACCO-" / "RD ?"): the text goes past its box, the word whole.
      const widest = Math.max(...unitsOf(display, lang, false).text.map(measureAt(minSize)));
      if (widest > box.w) {
        const s = Math.max(minSize, wanted * 0.72);
        const w = Math.min(page.width, (widest * s) / minSize + padding * 2 + 2);
        const whole = set(s, false, Infinity, w - padding * 2);
        if (whole) {
          const h = Math.max(area.h, tall(whole.length, spacing) * s + padding * 2);
          area = {
            x: Math.min(Math.max(0, area.x + area.w / 2 - w / 2), page.width - w),
            y: area.y + area.h / 2 - h / 2,
            w,
            h,
          };
          size = s;
          lines = whole;
        }
      }
    }
    // Lines of about the same length, that end where the sentence pauses.
    else if (!noSpaces) lines = set(size, false) ?? lines;
    // (On the drawing, in the place of its letters: only for a column of them.)
    if (shortLines(lines) >= (b.area ? 1 : 2)) {
      const from = size;
      let score = looks(lines, size, from);
      for (const s of smaller(from)) {
        const l = set(s, false);
        if (!l || looks(l, s, from) >= score) continue;
        score = looks(l, s, from);
        size = s;
        lines = l;
      }
    }
  }

  // In a bubble whose shape is known: the lines follow its rim, each as wide
  // as the bubble is at its height (narrower at the top and the bottom of a
  // round or spiky bubble), and never run over it.
  let lineX: number[] | undefined;
  let bubbleOutline: BubbleLayout['bubbleOutline'];
  // A bubble read whole across two pages has its shape too (in each page's
  // coordinates): laid out the same on both, each drawing its part.
  if (b.shape && !b.rotation && !b.vertical) {
    const cy = b.y + b.h / 2;
    let best: ReturnType<typeof fitToShape> = null;
    let bestSize = 0;
    let lo2 = minSize;
    let hi2 = maxSize;
    for (let i = 0; i < 14 && hi2 - lo2 > 0.25; i++) {
      const mid = (lo2 + hi2) / 2;
      const fit = fitToShape(display, b.shape, mid, measureAt(mid), lang, noSpaces, cy, 0, false, spacing);
      if (fit) {
        best = fit;
        bestSize = mid;
        lo2 = mid;
      } else hi2 = mid;
    }
    if (!best) {
      best = fitToShape(display, b.shape, minSize, measureAt(minSize), lang, noSpaces, cy, 0, false, spacing);
      bestSize = minSize;
    }
    const fitIn = (shape: NonNullable<Bubble['shape']>, airy = 0, split = false, at = cy) => (s: number) =>
      fitToShape(display, shape, s, measureAt(s), lang, noSpaces, at, airy, split, spacing);
    // A long word on a line the bubble is narrow at: the block a little higher
    // or lower may give it a wider one. Off its middle only for clearly bigger
    // letters.
    if (best && bestSize < Math.min(maxSize, wanted)) {
      let score = bestSize;
      for (const [dy, worth] of [[-0.35, 0.96], [0.35, 0.96], [-0.7, 0.89], [0.7, 0.89]] as const) {
        const fit = fitIn(b.shape, 0, false, cy + dy * original);
        const least = (score / worth) * 1.01;
        const moved = maxSize - least > 0.5 ? fit(least) : null;
        if (!moved) continue;
        ({ size: bestSize, value: best } = biggest(least, maxSize, fit) ?? { size: least, value: moved });
        score = bestSize * worth;
      }
    }
    // Small for its bubble: a little closer to the rim, then its long words
    // cut by syllables, as French letterers do in narrow bubbles.
    for (const [below, gain, airy, split] of [[measured ? 0.97 : 0.85, measured ? 1.01 : 1.04, -0.7, false], [0.68, 1.2, -0.4, true]] as const) {
      if (!best || bestSize >= wanted * below) continue;
      const more = biggest(bestSize * gain, Math.min(maxSize, wanted), fitIn(b.shape, airy, split));
      if (more) ({ size: bestSize, value: best } = more);
    }
    if (best && shortLines(best.lines) >= 1) {
      const from = bestSize;
      let score = looks(best.lines, bestSize, from);
      for (const s of smaller(from)) {
        const f = fitIn(b.shape)(s);
        if (!f || looks(f.lines, s, from) >= score) continue;
        score = looks(f.lines, s, from);
        best = f;
        bestSize = s;
      }
    }
    // The translation much smaller than the original lettering (French runs
    // longer than English): an oval bubble is drawn again a little bigger, up
    // to a quarter, with its outline, and the text takes the room gained.
    let outline: number[] | undefined;
    // Only when the French would be clearly smaller than the original
    // letters (a bubble drawn again for a few per cent hid its tail and
    // looked redrawn for nothing).
    const least = Math.min(maxSize * 0.8, wanted * 0.75);
    const oval = best && bestSize < least && b.seam === undefined && !b.offset && b.shape.whole && b.shape.inset !== undefined && growable(b.shape, b) ? ovalOf(b.shape) : null;
    if (best && oval) {
      for (const k of [1.08, 1.16, 1.25]) {
        const g = grownShape(b.shape, oval, k, page);
        let fit: ReturnType<typeof fitToShape> = null;
        let fitSize = 0;
        let lo3 = bestSize;
        let hi3 = maxSize;
        for (let i = 0; i < 12 && hi3 - lo3 > 0.25; i++) {
          const mid = (lo3 + hi3) / 2;
          const f = fitToShape(display, g.shape, mid, measureAt(mid), lang, noSpaces, cy, 0, false, spacing);
          if (f) {
            fit = f;
            fitSize = mid;
            lo3 = mid;
          } else hi3 = mid;
        }
        if (fit && fitSize > bestSize * 1.08) {
          best = fit;
          bestSize = fitSize;
          outline = g.outline;
          if (fitSize >= least) break;
        }
      }
    }
    // Room to spare: more of it left around the text.
    if (best && !outline && bestSize >= maxSize * 0.98) {
      const m = measureAt(bestSize);
      const airier = (k: number) => fitToShape(display, b.shape!, bestSize, m, lang, noSpaces, cy, k, false, spacing);
      const tight = Math.min(...best.lines.map((l, i) => best!.right[i] - best!.left[i] - m(l)));
      const wider = [1, 0.6, 0.3].map(airier).find((f) => f && f.lines.length <= best!.lines.length);
      // On one more line rather than from rim to rim.
      best = wider ?? (tight < bestSize * 0.4 ? airier(0.5) : null) ?? best;
    }
    if (outline) bubbleOutline = { points: outline, rim: b.shape.rim ?? '#1a1a1a', width: Math.max(1.5, page.width * 0.003) };
    if (best) {
      const left = Math.min(...best.left);
      const right = Math.max(...best.right);
      area = { x: left, y: best.top, w: right - left, h: best.lines.length * best.lineH };
      const mid = area.x + area.w / 2;
      lines = best.lines;
      size = bestSize;
      // The lines one under the other, on the axis the original lettering
      // had; one only moves aside where the rim leaves it no room (each on the
      // middle of its own row, they danced in a spiky bubble).
      const measure = measureAt(size);
      const middle = best.left.reduce((a, l, i) => a + (l + best!.right[i]) / 2, 0) / best.left.length;
      const play = (right - left) * 0.12;
      const axis = Math.min(middle + play, Math.max(middle - play, b.x + b.w / 2));
      lineX = lines.map((line, i) => {
        const half = measure(line) / 2;
        const lo = best!.left[i] + half;
        const hi = best!.right[i] - half;
        return (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, axis))) - mid;
      });
    }
  }
  // Lines that all start (or end) at the same place: at that of the original.
  if (!lineX && b.lettering && !b.rotation && b.align === 'left') area = { ...area, x: b.x - padding };
  if (!lineX && b.lettering && !b.rotation && b.align === 'right') area = { ...area, x: b.x + b.w + padding - area.w };
  // Moved by hand: lettered the same, elsewhere.
  if (b.offset) area = { ...area, x: area.x + b.offset.x, y: area.y + b.offset.y };
  return { size, wanted, lines, area, padding: lineX ? 0 : padding, erase, radius, lineX, bubbleOutline, spacing, narrow };
}

function finish(b: Bubble, p: Placed, letters: Lettered, rtl = false): BubbleLayout {
  const fill = b.fill ?? '#ffffff';
  const color = b.color ?? contrastColor(fill);
  const { fade, rim, shade } = b.lettering ?? {};
  // From heights of a capital to shares of the size of the font.
  const { cap } = letters;
  return {
    erase: p.erase,
    radius: p.radius,
    area: p.area,
    padding: p.padding,
    fill,
    color,
    rotation: b.rotation ?? 0,
    slant: (b.slant ?? 0) - letters.lean,
    outlineColor: b.outlineColor ?? outlineColor(color),
    outlineWidth: b.outlineWidth ?? 0.08,
    glow: b.outline ? b.glow : undefined,
    lineX: p.lineX,
    bubbleOutline: p.bubbleOutline,
    softErase: !b.area && !b.patch && !b.shape ? true : undefined,
    eraseRotation: turnOf(b),
    align: b.align ?? 'center',
    patch: b.patch && b.patchBox ? b.patch : undefined,
    outline: Boolean(b.outline),
    fontSize: Math.floor(p.size * 4) / 4,
    lines: p.lines,
    family: letters.family,
    weight: letters.weight,
    pitch: p.spacing.pitch,
    cap,
    stretch: letters.stretch * p.narrow,
    bold: letters.bold,
    apart: letters.apart,
    thin: (widthIn(letters, MEASURED_AT)(' ') / MEASURED_AT) * THINNER,
    fade,
    rim: rim && { color: rim.color, width: rim.width * cap },
    shade: shade && { x: shade.x * cap, y: shade.y * cap, color: shade.color },
    rtl: Boolean(rtl),
  };
}

export function clearLayoutCache(): void {
  cache.clear();
  widths.clear();
  measuredFont = '';
  known = new WeakMap();
}

function roundRect(c: CanvasRenderingContext2D, b: Box, r: number) {
  const radius = Math.max(0, Math.min(r, b.w / 2, b.h / 2));
  c.beginPath();
  c.moveTo(b.x + radius, b.y);
  c.arcTo(b.x + b.w, b.y, b.x + b.w, b.y + b.h, radius);
  c.arcTo(b.x + b.w, b.y + b.h, b.x, b.y + b.h, radius);
  c.arcTo(b.x, b.y + b.h, b.x, b.y, radius);
  c.arcTo(b.x, b.y, b.x + b.w, b.y, radius);
  c.closePath();
}

/** Colour of the stroke drawn around letters set over artwork. */
export function outlineColor(color: string): string {
  return contrastColor(color);
}

/** Where each line starts (or ends, or has its middle), from the middle of the text: at the foot of its letters. */
export function placesOf(l: BubbleLayout): { x: number; y: number }[] {
  const pitch = l.fontSize * l.pitch;
  const x = l.align === 'left' ? l.padding - l.area.w / 2 : l.align === 'right' ? l.area.w / 2 - l.padding : 0;
  const first = ((1 - l.lines.length) / 2) * pitch + (l.cap * l.fontSize) / 2;
  return l.lines.map((_, i) => ({ x: x + (l.lineX?.[i] ?? 0), y: first + i * pitch }));
}

/** Draws the words of a line, with what is added between them, and taken off before their "!". */
function wordsOf(c: CanvasRenderingContext2D, line: string, apart: number, thin: number, draw: (text: string, x: number) => void): void {
  const thinner = thinIn(line);
  if (thinner === 0 && (!apart || spacesIn(line) === 0)) return draw(line, 0);
  if (thinner === 0 && 'wordSpacing' in c) {
    c.wordSpacing = `${apart}px`;
    return draw(line, 0);
  }
  // One by one, from the left.
  const all = c as CanvasRenderingContext2D;
  const { textAlign, direction } = all;
  const wide = all.measureText(line).width + spacesIn(line) * apart - thinner * thin;
  const start = textAlign === 'center' ? -wide / 2 : textAlign === 'right' ? -wide : 0;
  const parts = piecesOf(line).flatMap((piece, i) => piece.split(/(?<=[ \u00a0])/).map((text, k) => ({ text, closer: i > 0 && k === 0 })));
  all.textAlign = 'left';
  let x = start;
  for (const { text, closer } of direction === 'rtl' ? parts.reverse() : parts) {
    if (closer) x -= thin;
    draw(text, x);
    x += all.measureText(text).width + spacesIn(text) * apart;
  }
  all.textAlign = textAlign;
}

/** Steps a glow fades in, and how strong each of them is. */
const GLOW = 6;
const GLOW_ALPHA = 0.32;

/** What a text is drawn with, one over the other: its shadow, its outlines, its letters (page pixels). */
export interface Coat {
  color: string;
  /** Of the line around the letters (0: none). */
  width: number;
  /** The letters themselves too. */
  filled: boolean;
  x: number;
  y: number;
  alpha?: number;
  /** In the colours the letters go from and to. */
  fade?: boolean;
}

export function coatsOf(l: BubbleLayout): Coat[] {
  const s = l.fontSize;
  const bold = l.bold * s;
  const outlined = l.outline && !l.glow ? Math.max(2, s * l.outlineWidth * 2.2) + bold : 0;
  const coat = (color: string, width: number, more?: Partial<Coat>): Coat => ({ color, width, filled: false, x: 0, y: 0, ...more });
  const out: Coat[] = [];
  if (l.shade) {
    // (It falls on the page, whichever way the text is turned.)
    const turn = (l.rotation * Math.PI) / 180;
    const [x, y] = [l.shade.x * s, l.shade.y * s];
    out.push(coat(l.shade.color, outlined || bold, { filled: true, x: x * Math.cos(turn) + y * Math.sin(turn), y: y * Math.cos(turn) - x * Math.sin(turn) }));
  }
  if (l.rim) out.push(coat(l.rim.color, l.rim.width * s * 2 + bold));
  if (l.outline && l.glow) for (let k = GLOW; k > 0; k--) out.push(coat(l.outlineColor, ((l.glow * s * 2) / GLOW) * k + bold, { alpha: GLOW_ALPHA }));
  if (outlined) out.push(coat(l.outlineColor, outlined));
  out.push(coat(l.color, bold, { filled: true, fade: Boolean(l.fade) }));
  return out;
}

/**
 * Paints translated bubbles on a canvas that already holds the original page.
 * `patches` holds the decoded repaired artwork of the layouts that have one.
 */
function drawOutline(c: CanvasRenderingContext2D, fill: string, outline: NonNullable<BubbleLayout['bubbleOutline']>): void {
  const p = outline.points;
  c.save();
  c.beginPath();
  c.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  c.lineJoin = 'round';
  c.lineWidth = outline.width;
  c.strokeStyle = outline.rim;
  c.stroke();
  c.restore();
}

export function drawLayouts(c: CanvasRenderingContext2D, layouts: BubbleLayout[], patches?: Map<string, CanvasImageSource>, between?: () => void): void {
  for (const l of layouts) {
    const patch = l.patch ? patches?.get(l.patch) : undefined;
    if (patch) c.drawImage(patch, l.erase.x, l.erase.y, l.erase.w, l.erase.h);
    // The bubble drawn bigger for a long translation, over the repaired
    // lettering too: left out of exported pages, their text ran out of the
    // bubble (the reader drew it).
    if (patch && l.bubbleOutline) drawOutline(c, l.fill, l.bubbleOutline);
    if (patch) continue;
    c.save();
    c.fillStyle = l.fill;
    if (l.eraseRotation) {
      const cx = l.erase.x + l.erase.w / 2;
      const cy = l.erase.y + l.erase.h / 2;
      c.translate(cx, cy);
      c.rotate((l.eraseRotation * Math.PI) / 180);
      c.translate(-cx, -cy);
    }
    if (l.eraseRotation || l.softErase) {
      c.shadowColor = l.fill;
      c.shadowBlur = l.fontSize * 0.6;
    }
    roundRect(c, l.erase, l.radius);
    c.fill();
    c.restore();
    if (l.bubbleOutline) drawOutline(c, l.fill, l.bubbleOutline);
  }
  between?.();
  for (const l of layouts) {
    if (l.lines.length === 0) continue;
    const s = l.fontSize;
    c.save();
    c.font = `${l.weight} ${s}px ${l.family}`;
    c.textBaseline = 'alphabetic';
    c.textAlign = l.align;
    c.direction = l.rtl ? 'rtl' : 'ltr';
    c.lineJoin = 'round';
    c.translate(l.area.x + l.area.w / 2, l.area.y + l.area.h / 2);
    if (l.rotation) c.rotate((l.rotation * Math.PI) / 180);
    const places = placesOf(l);
    let fade: CanvasGradient | undefined;
    if (l.fade) {
      fade = c.createLinearGradient(0, -s * l.cap, 0, 0);
      fade.addColorStop(0, l.fade[0]);
      fade.addColorStop(1, l.fade[1]);
    }
    const paint = (coat: Coat) => {
      for (const [i, line] of l.lines.entries()) {
        c.save();
        // Line by line: all of them leaning together, the first one went right and the last one left.
        c.transform(l.stretch, 0, -l.slant, 1, places[i].x + coat.x, places[i].y + coat.y);
        c.lineWidth = coat.width;
        c.strokeStyle = c.fillStyle = coat.fade ? fade! : coat.color;
        wordsOf(c, line, l.apart * s, l.thin * s, (text, x) => {
          if (coat.width > 0) c.strokeText(text, x, 0);
          if (coat.filled) c.fillText(text, x, 0);
        });
        c.restore();
      }
    };
    if (l.outline && l.glow) {
      // (By steps, as the reader draws it, those of a line showed over the next one.)
      c.save();
      c.shadowColor = l.outlineColor;
      c.shadowBlur = s * l.glow;
      for (let k = 0; k < 5; k++) paint({ color: l.outlineColor, width: l.bold * s, filled: true, x: 0, y: 0 });
      c.restore();
    }
    for (const coat of coatsOf(l)) if (!coat.alpha) paint(coat);
    c.restore();
  }
}
