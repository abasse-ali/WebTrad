/**
 * A picture of a series that has colours — its cover, the first pages of a
 * volume — tells what those of its black and white pages truly are: the network
 * looks at it in greys, as at any page, and each thing found there is
 * remembered with the colour its artist gave it (tintluck.ts).
 */
import { TRAITS } from './smallnets';
import type { Cut } from './tint';
import { apart, HUES, lean, toLab } from './tinthues';
import { EACH_KNOWN, learned, TRUE, trueOnes, type Known } from './tintluck';
import { kindsOf } from './tintthings';

/** A kind of things smaller than this share of the picture is not remembered. */
const SMALL = 0.004;
/** Nor one that is not mostly of one hue. */
const MOSTLY = 0.45;
/** What is darker than this shows no colour. */
const DARK = 0.25;

/** What is known of a series once this picture (RGBA, `w` pixels in a row), cut in its greys, was looked at. */
export function study({ things, hues, cells, across, places }: Cut, rgba: Uint8ClampedArray, w: number, known: Known): Known {
  const { up, grey } = places();
  const own = new Float32Array(3);
  // Of which hue each thing is, place by place (some of them are enough), and where it stands among the hues.
  const much = new Float32Array(things.count * HUES);
  const stands = new Float64Array(things.count * HUES * 3);
  let all = 0;
  for (let y = 1; y * across < cells; y += 3)
    for (let x = 1; x < across; x += 3) {
      const p = y * across + x;
      const t = up[p];
      if (t < 0 || grey[p] < DARK) continue;
      // The colour of the light on it, whatever its grey: what a page in greys is multiplied by (tint.ts).
      const sum = [0, 0, 0];
      for (const i of [y * 2 * w + x * 2, y * 2 * w + x * 2 + 1, (y * 2 + 1) * w + x * 2, (y * 2 + 1) * w + x * 2 + 1]) for (let c = 0; c < 3; c++) sum[c] += rgba[i * 4 + c] / 1020;
      const most = Math.max(...sum, 0.1);
      toLab(sum[0] / most, sum[1] / most, sum[2] / most, own, 0);
      const at = lean(own, 0);
      let hue = 0;
      for (let f = 1; f < hues.count; f++) if (apart(at, hues.at[f]) < apart(at, hues.at[hue])) hue = f;
      much[t * HUES + hue]++;
      for (let c = 0; c < 3; c++) stands[(t * HUES + hue) * 3 + c] += at[c];
      all++;
    }
  // The kinds of things there are, what has no colour counting less; then the hue most of each is of.
  const weight = Array.from({ length: things.count }, (_, t) => hues.pale.reduce((v, pale, f) => v + much[t * HUES + f] * (1 - 0.8 * pale), 0));
  const kinds = kindsOf(things.traits, weight);
  const sorts = kinds.length / TRAITS;
  const count = new Float32Array(sorts * HUES);
  const sums = new Float64Array(sorts * HUES * 3);
  for (let t = 0; t < things.count; t++) {
    if (weight[t] === 0) continue;
    let [best, top] = [0, -Infinity];
    for (let c = 0; c < sorts; c++) {
      let v = 0;
      for (let k = 0; k < TRAITS; k++) v += things.traits[t * TRAITS + k] * kinds[c * TRAITS + k];
      if (v > top) [best, top] = [c, v];
    }
    for (let f = 0; f < HUES; f++) count[best * HUES + f] += much[t * HUES + f];
    for (let i = 0; i < HUES * 3; i++) sums[best * HUES * 3 + i] += stands[t * HUES * 3 + i];
  }
  const found = Array.from({ length: sorts }, (_, c): [number, number, number] | undefined => {
    const mine = count.subarray(c * HUES, (c + 1) * HUES);
    const has = mine.reduce((x, y) => x + y, 0);
    const hue = mine.indexOf(Math.max(...mine));
    if (has < all * SMALL || mine[hue] < has * MOSTLY) return undefined;
    const at = (c * HUES + hue) * 3;
    return [sums[at] / mine[hue], sums[at + 1] / mine[hue], sums[at + 2] / mine[hue]];
  });
  // (What its artist chose takes the place of what was drawn by lot.)
  const now = learned(trueOnes(known), kinds, found);
  for (let e = 0; e < now.length; e += EACH_KNOWN) if (now[e + EACH_KNOWN - 1] < TRUE) now[e + EACH_KNOWN - 1] += TRUE;
  return now;
}
