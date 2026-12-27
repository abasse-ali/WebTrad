/**
 * What hue each thing of a page has: how likely each one is for it, what it is
 * alike elsewhere on the page, in its series, and luck for what nothing tells.
 */
import { TRAITS } from './smallnets';
import { HUES, type Hues } from './tinthues';
import { lotsOf, parted, type Known, type Lots } from './tintluck';
import { swatchesOf, type Palette, type Swatches } from './tintpalettes';

/** The things of a page, a row of numbers for each. */
export interface Things {
  count: number;
  /** How many places it has. */
  size: Float32Array;
  /** The logarithm of how likely each hue is (`HUES`). */
  like: Float32Array;
  /** What it is like (`TRAITS`, length one). */
  traits: Float32Array;
  /** How light it is drawn. */
  tone: Float32Array;
}

/** Kinds of things a page is sorted in. */
export const KINDS = 16;

/** What is drawn this light, and white with this likelihood, tells what the paper of a page is like; what may be as white, and is as like it as this, is paper too — a bubble, a margin — and stays white in all palettes. */
const BLANK = [0.95, 0.55];
const PAPER = 0.96;
/** What a thing says of itself counts for the rest of this: it is told by all it is seen of on the page. */
const TOGETHER = 0.85;
/** What has a colour with this likelihood, whichever it is, has one: the many it could have do not lose, one by one, against white. More is asked of what its artist left blank than of what they made grey. */
const COLOURED = 0.4;
/** What white and greys lose then. */
const LOSES = 6;
/** A hue this much less likely than the likeliest one is not drawn. */
const LEAST = Math.log(0.25);
/** How much likelihood weighs against luck (1: hues are drawn as often as they are likely): natural colours are those that are likely, a palette may surprise. */
const SURE = 1.6;
const LIKELY = 0.8;
/** How much of a page each hue usually takes, among what has a colour: that much less likely it is to be drawn (as much as `EVEN` says, `MIXED` in a palette), or nearly all would be brown or pale blue. */
const USUAL = [0.232, 0.0039, 0.0002, 0.0055, 0.0094, 0.0032, 0.0089, 0.0035, 0.0174, 0.0118, 0.0089, 0.0015, 0.1117, 0.0306, 0.0068, 0, 0.1015, 0.0019, 0.0073, 0.0065, 0.0101, 0.0985, 0.067, 0.1665, 0.0296, 0.0261, 0.0296];
const EVEN = 0.3;
const MIXED = 0.8;
const RARE = 0.01;
/** How hard it is for a hue to be that of two kinds of things (`parted`); in a palette, where each has few of them. */
const CROWD = [8, 0.85, 0.6];
const CROWDED = [16, 0.92, 0.75];
/** A colour of the palette this much less likely than the thing's own is not for it. */
const FAR = 0.25;
/** What is this likely to be of one hue is of it, whatever the luck: a sky, a tree. */
const CERTAIN = 0.6;
/** A hand left white is worse than a white sleeve that is not: the colours of skins count as this much likelier (a logarithm). */
const BODY = 0.75;
/** What is a skin with the first of these likelihoods is one; under the second, it is none. */
const FLESH = [0.32, 0.22];
/** What could hardly be of a colour no skin has may be one as well: from the first of these shares of its likelihood on, it is not; under the second, it is none. */
const OTHER = [0.1, 0.22];
/** Under this, a likelihood says nothing: every hue has that much. */
const FAINT = 0.012;
/** What is a skin with this likelihood may be one: a cream or a pale pink is then its colour. Elsewhere they are nearly white, and leave their place to others. */
const WARM = 0.2;
/** It has a colour with this much less likelihood than the rest: a hand left white looks unfinished. */
const SOONER = 0.1;
/** A skin drawn this light is a fair one: a tan, a cream, a pale pink are as many votes for it, or a face would be dark in one panel and pale in the next. Under the first of these, it may be of any of them. */
const CLEAR = [0.75, 0.87];
/** What hardly is a skin, under the first of these likelihoods, is not made one so: blond hair, a guitar stay cream. */
const FACE = [0.24, 0.34];
/** The colour of a skin is for skins: a wall, a shirt loses this for it. */
const BARE = 1;
/** How alike what a place shows and a kind of things are, to share its luck. */
const CLOSE = 0.06;
/** The likelihood (its logarithm) of a hue there is none of on a page. */
const NEVER = -40;

const within = (v: number, none: number, all: number) => Math.min(1, Math.max(0, (v - none) / (all - none)));

/** What makes hues what they are, to choose one of them. */
export interface Ways {
  count: number;
  /** How near white each is; how near white on a skin. */
  pale: Float32Array;
  paper: Float32Array;
  /** How much it is that of a skin, and that of nothing else (a tan is that of hair, or of wood, as well), how bright, how light. */
  skin: Float32Array;
  rosy: Float32Array;
  /** How much a skin may look like it: a cream, a pale pink do. How much it is that of a fair one. */
  fair: Float32Array;
  clear: Float32Array;
  bright: Float32Array;
  light: Float32Array;
}

const rosyOf = ([L, a, b]: Float32Array): number => {
  const way = Math.atan2(b, a);
  return within(L, 0.68, 0.72) * within(way, 0.5, 0.6) * within(way, 1.05, 0.95) * within(Math.hypot(a, b) / L, 0.175, 0.15) * within(Math.hypot(a, b) / L, 0.03, 0.05);
};

const fairOf = ([L, a, b]: Float32Array): number => {
  const c = Math.hypot(a, b) / L;
  const way = Math.atan2(b, a);
  return within(L, 0.7, 0.73) * within(way, -0.4, -0.2) * within(way, 1.65, 1.5) * within(c, 0.175, 0.15) * within(c, 0.015, 0.03);
};

export function waysOf({ count, pale, skin, mean }: Hues): Ways {
  const each = (at: (f: number) => number) => Float32Array.from({ length: count }, (_, f) => at(f));
  return { count, pale: each((f) => within(pale[f], 0.05, 0.6)), paper: each((f) => within(pale[f], 0.3, 0.7)), skin, rosy: each((f) => rosyOf(mean.subarray(f * 3, f * 3 + 3))), fair: each((f) => fairOf(mean.subarray(f * 3, f * 3 + 3))), clear: each((f) => rosyOf(mean.subarray(f * 3, f * 3 + 3)) * within(mean[f * 3], 0.76, 0.82)), bright: each((f) => Math.hypot(mean[f * 3 + 1], mean[f * 3 + 2])), light: each((f) => mean[f * 3]) };
}

/** The hue of something; `bright`, `light`: how bright and how light it may be; `free`: how much luck had a say; `swatch`: that of the palette it has instead (−1: none). */
export interface Drew {
  hue: number;
  bright: number;
  light: number;
  free: number;
  swatch: number;
}

/** First whether something has a colour at all, then which one: `like`, the logarithm of how likely each hue is; `luck`, that of each one there; `tone`, how light it is drawn, then how light what is like it is. */
export function draw(like: Float32Array, luck: Float32Array, [tone, tones]: [number, number], { count, pale, paper, skin, rosy, fair, clear, bright, light }: Ways, { vivid, blank }: Palette, swatches: Swatches): Drew {
  let top = -Infinity;
  for (let f = 0; f < count; f++) top = Math.max(top, like[f]);
  let [sum, rose, tan] = [0, 0, 0];
  for (let f = 0; f < count; f++) {
    const v = Math.exp(like[f] - top);
    sum += v;
    rose += v * rosy[f];
    tan += v * skin[f] * (1 - rosy[f]);
  }
  const flesh = (rose + Math.min(tan, 2 * rose)) / sum;
  const warm = within(flesh, WARM / 2, WARM);
  let [like_, other] = [1e-6, 0];
  for (let f = 0; f < count; f++) {
    const v = Math.max(0, Math.exp(like[f] - top) / sum - FAINT);
    like_ += v * fair[f];
    other += v * (1 - fair[f]) * (1 - pale[f] * (light[f] > 0.85 ? 1 : 0));
  }
  const skinlike = within(other / (like_ + other), OTHER[1], OTHER[0]);
  const bare = within(flesh, FLESH[0], FLESH[1]) * (1 - skinlike);
  const face = (1 - bare) * within(flesh, FACE[0], FACE[1]) * within(tones, CLEAR[0], CLEAR[1]);
  if (face > 0) {
    let votes = 0;
    for (let f = 0; f < count; f++) votes += fair[f] * Math.exp(like[f] - top);
    for (let f = 0; f < count; f++) if (clear[f] > 0) like[f] = top + Math.log(Math.exp(like[f] - top) * (1 - face * clear[f]) + votes * face * clear[f]);
  }
  let [white, clean, shine, lit] = [0, 0, 0, 0];
  top = -Infinity;
  for (let f = 0; f < count; f++) top = Math.max(top, (like[f] += BODY * warm * skin[f]));
  sum = 0;
  for (let f = 0; f < count; f++) {
    const v = Math.exp(like[f] - top);
    sum += v;
    white += v * pale[f];
    clean += v * paper[f];
    shine += v * bright[f];
    lit += v * light[f];
  }
  const asked = COLOURED + (blank - COLOURED) * within(tone, 0.8, 0.95) - SOONER * warm;
  const loses = LOSES * within((white * (1 - warm) + clean * warm) / sum, 1.1 - asked, 0.9 - asked);
  let likeliest = -Infinity;
  for (let f = 0; f < count; f++) likeliest = Math.max(likeliest, (like[f] -= loses * (pale[f] + warm * (paper[f] - pale[f]))));
  const free = bare * within(1 / sum, CERTAIN, CERTAIN - 0.3);
  // (What stays white or grey, what is a skin, a sky: not of the palette.)
  const swapped = swatches.count > 0 && free > 0.4;
  const [sure, even] = swapped ? [1, MIXED] : [SURE, EVEN];
  let [hue, best, others] = [0, -Infinity, 0];
  for (let f = 0; f < count; f++) {
    if (like[f] <= likeliest + LEAST) continue;
    others++;
    const v = sure * like[f] + free * ((swatches.count ? 0 : luck[f]) - BARE * bare * skin[f] - (1 - pale[f]) * even * Math.log(Math.max(RARE, USUAL[f])));
    if (v > best) [best, hue] = [v, f];
  }
  let swatch = -1;
  if (swapped && pale[hue] < 0.7) {
    best = -Infinity;
    let own = 0;
    for (let f = 0; f < count; f++) own = Math.max(own, (1 - pale[f]) * Math.exp(like[f] - likeliest));
    for (let j = 0; j < swatches.count; j++) {
      let [much, usual] = [1e-4, RARE];
      for (let f = 0; f < count; f++) {
        const near = swatches.near[j * HUES + f];
        much += near * Math.exp(like[f] - likeliest);
        usual += near * USUAL[f];
      }
      if (much < own * FAR) continue;
      const v = LIKELY * Math.log(much) - MIXED * Math.log(usual) + luck[j];
      if (v > best) [best, swatch] = [v, j];
    }
  }
  return { hue, bright: (vivid * shine) / sum, light: lit / sum, free: others > 1 ? free : 0, swatch };
}

/** The kinds of things there are, from the traits of some (length one) and how much each counts: those of each one, length one. */
export function kindsOf(traits: Float32Array, weight: ArrayLike<number>, most = KINDS): Float32Array {
  const n = traits.length / TRAITS;
  const alike = (i: number, of: Float32Array, c: number) => {
    let v = 0;
    for (let k = 0; k < TRAITS; k++) v += traits[i * TRAITS + k] * of[c * TRAITS + k];
    return v;
  };
  const kinds = new Float32Array(most * TRAITS);
  const near = new Float32Array(n).fill(-1);
  let count = 0;
  // The first ones: each the most unlike those before.
  for (; count < most; count++) {
    let best = -1;
    let top = 1e-3;
    for (let i = 0; i < n; i++) {
      const v = weight[i] * (count ? 1 - near[i] : 1);
      if (v > top) [best, top] = [i, v];
    }
    if (best < 0) break;
    kinds.set(traits.subarray(best * TRAITS, (best + 1) * TRAITS), count * TRAITS);
    for (let i = 0; i < n; i++) near[i] = Math.max(near[i], alike(i, kinds, count));
  }
  for (let turn = 0; turn < 8; turn++) {
    const sum = new Float32Array(count * TRAITS);
    for (let i = 0; i < n; i++) {
      if (weight[i] <= 0) continue;
      let [best, top] = [0, -Infinity];
      for (let c = 0; c < count; c++) {
        const v = alike(i, kinds, c);
        if (v > top) [best, top] = [c, v];
      }
      for (let k = 0; k < TRAITS; k++) sum[best * TRAITS + k] += weight[i] * traits[i * TRAITS + k];
    }
    for (let c = 0; c < count; c++) {
      const long = Math.hypot(...sum.subarray(c * TRAITS, (c + 1) * TRAITS));
      if (long > 0) for (let k = 0; k < TRAITS; k++) kinds[c * TRAITS + k] = sum[c * TRAITS + k] / long;
    }
  }
  return kinds.slice(0, count * TRAITS);
}

/** The hue of each thing of a page, and what kinds of things it has, with the hue most of each has when luck gave it one. */
export function huesFor({ count: things, size, like, traits, tone }: Things, all: Hues, ways: Ways, kept: boolean[], palette: Palette, luck: number, known: Known): { drew: Drew[]; swatches: Swatches; kinds: Float32Array; hue: ([number, number, number] | undefined)[] } {
  const { count, pale } = all;
  const places = size.reduce((a, b) => a + b, 0);
  const white = Float32Array.from(size, (_, t) => {
    let v = 0;
    for (let f = 0; f < count; f++) if (kept[f]) v += pale[f] * Math.exp(like[t * HUES + f]);
    return Math.min(1, v);
  });
  // Its paper, which is of no kind.
  const sheet = new Float32Array(TRAITS);
  for (let t = 0; t < things; t++) if (tone[t] > BLANK[0] && white[t] > BLANK[1]) for (let k = 0; k < TRAITS; k++) sheet[k] += size[t] * traits[t * TRAITS + k];
  const long = Math.hypot(...sheet) || 1;
  const paper = Array.from(size, (_, t) => {
    let v = 0;
    for (let k = 0; k < TRAITS; k++) v += (traits[t * TRAITS + k] * sheet[k]) / long;
    return white[t] > 0.95 || (white[t] > BLANK[1] && v > PAPER);
  });
  const kinds = kindsOf(traits, size.map((n, t) => (paper[t] ? 0 : n * (1 - white[t]))));
  const sorts = kinds.length / TRAITS;
  /** How much each thing is of each kind. */
  const much = new Float32Array(things * sorts);
  const its = new Int32Array(things);
  for (let t = 0; t < things; t++) {
    const at = t * sorts;
    let top = -Infinity;
    for (let c = 0; c < sorts; c++) {
      let v = 0;
      for (let k = 0; k < TRAITS; k++) v += traits[t * TRAITS + k] * kinds[c * TRAITS + k];
      much[at + c] = v;
      if (v > top) [top, its[t]] = [v, c];
    }
    let sum = 0;
    for (let c = 0; c < sorts; c++) sum += much[at + c] = Math.exp((much[at + c] - top) / CLOSE);
    for (let c = 0; c < sorts; c++) much[at + c] /= sum;
  }
  // How likely each hue is for each kind, all its things together.
  const together = new Float32Array(sorts * HUES);
  const had = new Float32Array(sorts);
  const tones = new Float32Array(sorts);
  for (let t = 0; t < things; t++) {
    if (paper[t]) continue;
    const c = its[t];
    had[c] += size[t];
    tones[c] += size[t] * tone[t];
    for (let f = 0; f < count; f++) together[c * HUES + f] += size[t] * like[t * HUES + f];
  }
  for (let c = 0; c < sorts; c++) {
    tones[c] /= Math.max(1, had[c]);
    for (let f = 0; f < count; f++) together[c * HUES + f] = kept[f] ? together[c * HUES + f] / Math.max(1, had[c]) : NEVER;
  }
  // The luck of each; things unlike each other are given unlike hues. (What is mostly paper takes none from the others.)
  const swatches = swatchesOf(palette, all);
  const of = swatches.count ? { count: swatches.count, at: swatches.at, pale: new Float32Array(swatches.count) } : all;
  const lots: Lots = lotsOf(kinds, of, luck, known);
  const own = swatches.count ? lotsOf(kinds, all, luck, known).truth : lots.truth;
  parted(kinds, had.map((v, c) => v * (1 - Math.exp(together[c * HUES]))), of, lots, swatches.count ? CROWDED : CROWD, (c) => {
    const one = draw(Float32Array.from({ length: count }, (_, f) => together[c * HUES + f] + own[c * count + f]), lots.luck.subarray(c * of.count, (c + 1) * of.count), [tones[c], tones[c]], ways, palette, swatches);
    return swatches.count ? one.swatch : one.hue;
  });
  // The hue of each thing, as likelihood and the luck of what it is have it.
  const given = new Float32Array(sorts * of.count);
  const mine = new Float32Array(count);
  const lucky = new Float32Array(of.count);
  const drew = Array.from({ length: things }, (_, t) => {
    // (What is surely paper needs no help.)
    const alone = 1 - TOGETHER * (1 - Math.exp(like[t * HUES]));
    lucky.fill(0);
    let light = tone[t] * alone;
    for (let f = 0; f < count; f++) mine[f] = kept[f] ? like[t * HUES + f] * alone : NEVER;
    for (let c = 0; c < sorts; c++) {
      const m = much[t * sorts + c];
      if (m < 0.02) continue;
      light += m * (1 - alone) * tones[c];
      for (let f = 0; f < count; f++) mine[f] += m * (together[c * HUES + f] * (1 - alone) + own[c * count + f]);
      for (let j = 0; j < of.count; j++) lucky[j] += m * (lots.luck[c * of.count + j] + (swatches.count ? lots.truth[c * of.count + j] : 0));
    }
    const one = draw(mine, lucky, [tone[t], light], ways, palette, swatches);
    if (paper[t]) return { ...one, hue: 0, free: 0, swatch: -1 };
    const hue = swatches.count ? one.swatch : one.hue;
    if (one.free && sorts && hue >= 0) given[its[t] * of.count + hue] += size[t];
    return one;
  });
  // What is seen on some of the page at least is worth remembering.
  const hue = Array.from({ length: sorts }, (_, c) => {
    const mine = given.subarray(c * of.count, (c + 1) * of.count);
    return mine.reduce((x, y) => x + y, 0) > places * 0.006 ? of.at[mine.indexOf(Math.max(...mine))] : undefined;
  });
  return { drew, swatches, kinds, hue };
}
