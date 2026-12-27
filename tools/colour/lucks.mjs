/**
 * Which lucks give fine colours to some pages (LUCKS, src/lib/colour.ts): the best ones are then looked at one by one.
 *
 *   node lucks.mjs <tint.bin> <first luck> <how many> <page.raw> <width> <height> …
 *
 * A page: its greys, one byte a pixel, 832 pixels wide or so (what the app looks at), both sides multiples of 32.
 * For each luck, the best first: its score; how likely the network finds the colours that were chosen; how many hues are
 * seen on a page (those that take 4 % of what has a colour); the share of the largest one. Then sixteen of them: likely,
 * where no hue rules a page, much unlike one another, in an order where each is far from the one before.
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(name, context, next) {
    return next(name.startsWith('.') && !/\.\w+$/.test(name) ? `${name}.ts` : name, context);
  },
});
const { SAID, SHADES, TintNet } = await import('../../src/lib/smallnets.ts');
const { Cut } = await import('../../src/lib/tint.ts');
const { apart, lean, toLab } = await import('../../src/lib/tinthues.ts');

const [, , file, first, many, ...files] = process.argv;
const bytes = readFileSync(file);
const net = new TintNet(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const { shades } = net;

/** What the colours of a page are worth: `page`, cut into its things; `said`, what the network says of it, how likely each shade is from there on. */
function look({ grey, w, h, said, page }, luck) {
  const { hues } = page;
  const { up } = page.places();
  const { layer } = page.paint({ luck, known: new Float32Array(0) });
  const lab = new Float32Array(3);
  const areas = new Float32Array(hues.count);
  const small = new Float32Array((w >> 5) * (h >> 5) * 2);
  let likely = 0;
  let places = 0;
  for (let y = 8; y < h; y += 12)
    for (let x = 8; x < w; x += 12) {
      const p = y * w + x;
      const place = (y >> 1) * (w / 2) + (x >> 1);
      if (grey[p] < 90 || up[place] < 0) continue;
      toLab(layer[p * 4] / 255, layer[p * 4 + 1] / 255, layer[p * 4 + 2] / 255, lab, 0);
      const square = ((y >> 5) * (w >> 5) + (x >> 5)) * 2;
      small[square] += lab[1];
      small[square + 1] += lab[2];
      let [all, near] = [1e-6, 0];
      for (let k = 0; k < SHADES; k++) {
        const v = said[place * SAID + k];
        const [L, a, b] = [lab[0] - shades[k * 3], lab[1] - shades[k * 3 + 1], lab[2] - shades[k * 3 + 2]];
        all += v;
        near += v * Math.exp(-(L * L * 0.3 + a * a + b * b) / 0.0032);
      }
      likely += Math.log(0.02 + near / all);
      places++;
      if (Math.hypot(lab[1], lab[2]) < 0.025) continue;
      const stands = lean(lab, 0);
      const far = hues.at.map((at) => apart(at, stands));
      areas[far.indexOf(Math.min(...far))]++;
    }
  // (Hues much alike are one.)
  const kinds = [];
  for (const [f, v] of areas.entries()) {
    if (!v) continue;
    const same = kinds.find((k) => apart(hues.at[k.f], hues.at[f]) < 0.07);
    if (same) same.v += v;
    else kinds.push({ f, v });
  }
  const all = areas.reduce((a, b) => a + b, 1);
  return [likely / places, kinds.filter((k) => k.v > all * 0.04).length, Math.max(0, ...kinds.map((k) => k.v)) / all, small];
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
/** For each page, what each luck makes of it: a page is cut once, then painted as many times as there are lucks. */
const pages = [];
for (let i = 0; i + 2 < files.length; i += 3) {
  const [w, h] = [+files[i + 1], +files[i + 2]];
  const grey = new Uint8Array(readFileSync(files[i]));
  const told = net.run(grey, w, h);
  const page = new Cut(grey, w, h, told, shades);
  pages.push(Array.from({ length: +many }, (_, k) => look({ grey, w, h, said: told.said, page }, +first + k)));
}
const seen = Array.from({ length: +many }, (_, i) => {
  const luck = +first + i;
  const looks = pages.map((lucks) => lucks[i]);
  const [likely, count, largest] = [0, 1, 2].map((k) => mean(looks.map((v) => v[k])));
  return { luck, score: likely + 0.08 * count - 1.2 * Math.max(0, largest - 0.35), likely, count, largest, small: looks.map((v) => v[3]) };
});
for (const { luck, score, likely, count, largest } of seen.sort((a, b) => b.score - a.score)) console.log(luck, score.toFixed(3), likely.toFixed(3), count.toFixed(1), largest.toFixed(2));

/** How far two lucks are from each other. */
function between(a, b) {
  let sum = 0;
  for (const [i, page] of a.small.entries()) for (const [k, v] of page.entries()) sum += (v - b.small[i][k]) ** 2;
  return Math.sqrt(sum);
}
/** The value that this part of the lucks do not reach. */
const under = (part, of) => seen.map(of).sort((a, b) => a - b)[Math.floor(seen.length * part)];
const [likely, count, largest] = [under(0.2, (v) => v.likely), under(0.2, (v) => v.count), under(0.5, (v) => v.largest)];
const left = seen.filter((v) => v.likely >= likely && v.count >= count && v.largest <= largest);
// Each time, the one most unlike those that are taken. (Each knows how far the nearest of them is.)
const taken = [];
for (let next = left[0]; taken.length < Math.min(16, left.length); next = left.reduce((a, b) => (b.near > a.near ? b : a))) {
  taken.push(next);
  for (const v of left) v.near = Math.min(v.near ?? Infinity, between(v, next));
}
// Exchanged two by two, as long as neighbours get further apart.
const close = () => taken.reduce((sum, v, i) => sum + between(v, taken[(i + 1) % taken.length]) ** -4, 0);
for (let [now, moved] = [close(), true]; moved; ) {
  moved = false;
  for (let i = 0; i < taken.length; i++)
    for (let j = i + 1; j < taken.length; j++) {
      const swap = () => ([taken[i], taken[j]] = [taken[j], taken[i]]);
      swap();
      const then = close();
      if (then < now * 0.999999) [now, moved] = [then, true];
      else swap();
    }
}
console.log('LUCKS', taken.map((v) => v.luck).join(', '));
