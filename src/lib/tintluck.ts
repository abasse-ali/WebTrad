/**
 * The colours nothing on a page tells: those of a jacket, of a sky. They are
 * drawn by lot among the likely ones, once for a series: what is alike has the
 * same luck on all its pages, and keeps the colour it was given.
 */
import { apart, WIDE, type Hues } from './tinthues';
import { TRAITS } from './smallnets';

/** Numbers drawn at random, always the same ones for a `seed`: from 0 to 1. */
function dice(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Waves the luck is made of, and how alike two garments are for theirs to be the same. */
const WAVES = 48;
const ALIKE = 0.6;

/** The luck of each of `hues` hues for what has such traits, that of a series: much the same for what is much alike. */
function luckOf(seed: number, hues: number): (traits: Float32Array, at: number, out: Float32Array, to: number) => void {
  const many = TRAITS;
  const next = dice(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const ways = Float32Array.from({ length: WAVES * many }, () => normal() / ALIKE);
  const from = Float32Array.from({ length: WAVES }, () => next() * 2 * Math.PI);
  const high = Float32Array.from({ length: hues * WAVES }, () => normal() * Math.sqrt(2 / WAVES));
  const wave = new Float32Array(WAVES);
  return (traits, at, out, to) => {
    for (let r = 0; r < WAVES; r++) {
      let v = from[r];
      for (let m = 0; m < many; m++) v += ways[r * many + m] * traits[at + m];
      wave[r] = Math.cos(v);
    }
    for (let f = 0; f < hues; f++) {
      let z = 0;
      for (let r = 0; r < WAVES; r++) z += high[f * WAVES + r] * wave[r];
      // The share of such numbers below this one, then the luck that has the same share below it.
      const below = 1 / (1 + Math.exp(-0.07056 * z ** 3 - 1.5976 * z));
      out[to + f] = -Math.log(-Math.log(Math.min(1 - 1e-6, Math.max(1e-6, below))));
    }
  };
}

/**
 * What is known of the colours of a series: for each thing, its traits, where
 * its hue stands, on how many pages it was seen (more than `TRUE`: a picture in
 * colour showed what its artist made it, see tintstudy.ts). A jacket keeps its
 * colour, even where the network would rather have it otherwise.
 */
export type Known = Float32Array;
export const EACH_KNOWN = TRAITS + 4;
export const TRUE = 1000;
/** Things kept for a series at most. */
const MANY = 64;
/** How alike two things are to be maybe the same, then surely the same. */
const MAYBE = 0.75;
const SURELY = 0.92;
/** What having had a hue is worth, beside likelihood; what being truly of it is. */
const STAYS = 1.8;
const TRULY = 4;

/** Which thing known is the most like this one, and how much. */
function nearest(known: Known, traits: Float32Array, at: number): [number, number] {
  let best = -1;
  let most = -2;
  for (let e = 0; e < known.length; e += EACH_KNOWN) {
    let v = 0;
    for (let k = 0; k < TRAITS; k++) v += known[e + k] * traits[at + k];
    if (v > most) [best, most] = [e, v];
  }
  return [best, most];
}

/** What is known of a series, with the things of one more page: their traits, their hues (none: not drawn by lot). */
export function learned(known: Known, kinds: Float32Array, hues: ([number, number, number] | undefined)[]): Known {
  const all = [...known];
  for (const [c, hue] of hues.entries()) {
    if (!hue) continue;
    const [e, much] = nearest(known, kinds, c * TRAITS);
    if (much > SURELY) {
      // The same: seen a little otherwise, the colour it had is kept.
      const n = Math.min(8, all[e + EACH_KNOWN - 1]);
      let long = 0;
      for (let k = 0; k < TRAITS; k++) long += (all[e + k] = all[e + k] * n + kinds[c * TRAITS + k]) ** 2;
      for (let k = 0; k < TRAITS; k++) all[e + k] /= Math.sqrt(long);
      all[e + EACH_KNOWN - 1]++;
    } else all.push(...kinds.subarray(c * TRAITS, (c + 1) * TRAITS), ...hue, 1);
  }
  // (Too many: those seen the least are forgotten, the oldest first.)
  while (all.length > MANY * EACH_KNOWN) {
    let least = 0;
    for (let e = 0; e < all.length; e += EACH_KNOWN) if (all[e + EACH_KNOWN - 1] < all[least + EACH_KNOWN - 1]) least = e;
    all.splice(least, EACH_KNOWN);
  }
  return Float32Array.from(all);
}

/** For each kind of things, a number for each hue. */
export type Table = Float32Array;

/** What pictures in colour told of a series, without what was drawn by lot for it. */
export const trueOnes = (known: Known): Known => known.filter((_, i) => known[i - (i % EACH_KNOWN) + EACH_KNOWN - 1] >= TRUE);

/** The hues some things of a series are known to be truly of. */
export function truesOf(known: Known, { count, at }: Hues): Set<number> {
  const all = new Set<number>();
  for (let e = 0; e < known.length; e += EACH_KNOWN)
    if (known[e + EACH_KNOWN - 1] >= TRUE) for (let f = 0; f < count; f++) if (apart(at[f], known.subarray(e + TRAITS, e + TRAITS + 3)) < 2 * WIDE) all.add(f);
  return all;
}

/** The lots of a page, for each of its kinds of things: the luck of each hue, what having had it already is worth; then how much the kind is known. */
export interface Lots {
  luck: Table;
  truth: Table;
  held: Float32Array;
}

export function lotsOf(kinds: Float32Array, { count, at: stands }: Pick<Hues, 'count' | 'at'>, seed: number, known: Known): Lots {
  const sorts = kinds.length / TRAITS;
  const luck = new Float32Array(sorts * count);
  const truth = new Float32Array(sorts * count);
  const draw = luckOf(seed, count);
  const held = new Float32Array(sorts);
  for (let c = 0; c < sorts; c++) {
    draw(kinds, c * TRAITS, luck, c * count);
    const [e, alike] = nearest(known, kinds, c * TRAITS);
    if (alike < MAYBE) continue;
    const much = (held[c] = Math.min(1, (alike - MAYBE) / (SURELY - MAYBE)));
    const really = known[e + EACH_KNOWN - 1] >= TRUE;
    const far = stands.map((at) => apart(at, known.subarray(e + TRAITS, e + TRAITS + 3)));
    const least = Math.min(...far);
    for (let f = 0; f < count; f++) {
      const near = much * Math.exp((least ** 2 - far[f] ** 2) / (2 * WIDE * WIDE));
      const i = c * count + f;
      truth[i] = (really ? TRULY : STAYS) * near;
      // (No luck for what is surely the same.)
      if (really) luck[i] *= 1 - much;
    }
  }
  return { luck, truth, held };
}

/** Hues nearer than this are much the same. */
const NEAR = 0.06;

/**
 * Things unlike each other are given unlike hues, as a colourist does: a
 * uniform is not that of the cupboards behind it. Those known already choose
 * first, then the biggest ones; what a hue taken loses is taken from its luck.
 * `size`: how much of the page each kind is; `crowd`: what a hue loses for the
 * next things once given to some that take a third of the page, then how alike
 * two of them are to share it as if they were one, and how unlike to lose all
 * that; `choose`: the hue one would have.
 */
export function parted(kinds: Float32Array, size: Float32Array, { count, at, pale }: Pick<Hues, 'count' | 'at' | 'pale'>, { luck, held }: Lots, [crowd, one, two]: number[], choose: (kind: number) => number): void {
  const all = size.reduce((x, y) => x + y, 0);
  const given: [number, number][] = [];
  for (const c of [...size.keys()].sort((x, y) => held[y] - held[x] || size[y] - size[x])) {
    for (const [d, hue] of given) {
      let alike = 0;
      for (let k = 0; k < TRAITS; k++) alike += kinds[c * TRAITS + k] * kinds[d * TRAITS + k];
      const much = crowd * (1 - held[c]) * Math.min(1, Math.max(0, (one - alike) / (one - two))) * Math.min(1, (3 * size[d]) / all);
      if (much > 0) for (let f = 0; f < count; f++) luck[c * count + f] -= much * (1 - pale[f]) * Math.exp(-((apart(at[f], at[hue]) / NEAR) ** 2) / 2);
    }
    const hue = choose(c);
    if (hue >= 0) given.push([c, hue]);
  }
}
