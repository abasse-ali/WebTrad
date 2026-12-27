/**
 * A picture of a series that has colours — its cover, the first pages of a
 * volume — tells what those of its black and white pages truly are: the network
 * looks at it in greys, as at any page, and each thing found there is
 * remembered with the colour its artist gave it (tintluck.ts).
 */
import { TRAITS, SHADES, type Told } from './smallnets';
import { apart, huesOf, lean, toLab } from './tinthues';
import { Desk, KINDS } from './tintloops';
import { EACH_KNOWN, learned, TRUE, trueOnes, type Known } from './tintluck';

/** How far what makes a thing itself is spread between the lines (see tint.ts, WHOLE). */
const WHOLE = 1000;
/** A thing smaller than this share of the picture is not remembered. */
const SMALL = 0.004;
/** Nor one that is not mostly of one hue. */
const MOSTLY = 0.45;

/** What is known of a series once this picture (RGBA) was looked at. */
export function study(rgba: Uint8ClampedArray, w: number, told: Told, shades: Float32Array, known: Known): Known {
  const { w: cw, h: ch, said } = told;
  const cells = cw * ch;
  const desk = new Desk(told);
  const { loops } = desk;
  const [grey, black, across, down, sure] = Array.from({ length: 5 }, () => desk.take(cells));
  const g = desk.floats(grey, cells);
  // The colours of the light on each place, whatever its grey: what a page in greys is multiplied by (tint.ts).
  const own = new Float32Array(cells * 3);
  for (let y = 0, p = 0; y < ch; y++)
    for (let x = 0; x < cw; x++, p++) {
      const sum = [0, 0, 0];
      for (const i of [y * 2 * w + x * 2, y * 2 * w + x * 2 + 1, (y * 2 + 1) * w + x * 2, (y * 2 + 1) * w + x * 2 + 1]) for (let c = 0; c < 3; c++) sum[c] += rgba[i * 4 + c] / 1020;
      g[p] = sum[0] * 0.299 + sum[1] * 0.587 + sum[2] * 0.114;
      const most = Math.max(...sum, g[p], 0.1);
      const [r, v, b] = sum.map((c) => c / most);
      toLab(r, v, b, own, p * 3);
    }
  const aside = desk.take(2 * cells + 4 * cw + 1024);
  loops.ways(grey, cw, ch, 3, black, across, down, aside);
  loops.sureOf(grey, black, cells, 0, sure);
  const [ink, much] = [desk.floats(black, cells), desk.floats(sure, cells)];
  const each = SHADES + TRAITS;
  const at = desk.take(cells * TRAITS);
  const traits = desk.floats(at, cells * TRAITS);
  for (let p = 0; p < cells; p++) for (let k = 0; k < TRAITS; k++) traits[p * TRAITS + k] = said[p * each + SHADES + k] * much[p];
  // (How much of them there is does not matter: only which way they lean does.)
  loops.spread(at, TRAITS, cw, ch, across, down, WHOLE, 3, aside);
  const hues = huesOf(shades);
  const seen: number[] = [];
  const weight: number[] = [];
  const of: number[] = [];
  const stands: [number, number, number][] = [];
  for (let y = 1; y < ch; y += 3)
    for (let x = 1; x < cw; x += 3) {
      const p = y * cw + x;
      if (g[p] < 0.25 || ink[p] > 0.1) continue;
      const own1 = lean(own, p);
      let hue = 0;
      for (let f = 1; f < hues.count; f++) if (apart(own1, hues.at[f]) < apart(own1, hues.at[hue])) hue = f;
      let long = 1e-12;
      for (let k = 0; k < TRAITS; k++) long += traits[p * TRAITS + k] ** 2;
      for (let k = 0; k < TRAITS; k++) seen.push(traits[p * TRAITS + k] / Math.sqrt(long));
      weight.push(1 - 0.8 * hues.pale[hue]);
      of.push(hue);
      stands.push(own1);
    }
  const things = desk.take(KINDS * TRAITS);
  const sorts = loops.kindsOf(desk.put(seen), desk.put(weight), of.length, things, aside);
  const kinds = desk.floats(things, sorts * TRAITS).slice();
  // For each thing, how much of it is of each hue.
  const kind = of.map((_, i) => {
    const like = (c: number) => {
      let v = 0;
      for (let k = 0; k < TRAITS; k++) v += seen[i * TRAITS + k] * kinds[c * TRAITS + k];
      return v;
    };
    let best = 0;
    for (let c = 1; c < sorts; c++) if (like(c) > like(best)) best = c;
    return best;
  });
  const found = Array.from({ length: sorts }, (_, c): [number, number, number] | undefined => {
    const mine = of.flatMap((_, i) => (kind[i] === c ? [i] : []));
    const count = new Float32Array(hues.count);
    for (const i of mine) count[of[i]]++;
    const hue = count.indexOf(Math.max(...count));
    if (mine.length < of.length * SMALL || count[hue] < mine.length * MOSTLY) return undefined;
    const at: [number, number, number] = [0, 0, 0];
    for (const i of mine) if (of[i] === hue) for (let k = 0; k < 3; k++) at[k] += stands[i][k] / count[hue];
    return at;
  });
  // (What its artist chose takes the place of what was drawn by lot.)
  const now = learned(trueOnes(known), kinds, found);
  for (let e = 0; e < now.length; e += EACH_KNOWN) if (now[e + EACH_KNOWN - 1] < TRUE) now[e + EACH_KNOWN - 1] += TRUE;
  return now;
}
