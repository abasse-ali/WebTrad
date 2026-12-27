/**
 * The colours of a page in black and white, from what the network says of it
 * (smallnets.ts, TintNet). It tells how likely each shade is, place by place,
 * twice as coarsely as the page it is given, and hesitates here and there. A
 * colourist fills what the lines close with one colour: the likelihoods are
 * spread as far as the lines let them go, a hue is drawn by lot among the likely
 * ones of each place (tinthues.ts, tintluck.ts), then the colours are carried up
 * to the very lines. (The heavy loops: tools/colour/loops.ts, by tintloops.ts.)
 *
 * What comes out is a layer to multiply the page by: the black lines stay
 * black, the paper of the bubbles stays white, and the drawing is untouched.
 */
import { SHADES, TRAITS, type Told } from './smallnets';
import { HUES, huesOf, RGB_TABLES, type Hues } from './tinthues';
import { Desk, EACH, KINDS } from './tintloops';
import { learned, lotsOf, parted, truesOf, type Known } from './tintluck';

export type { Known } from './tintluck';

/** How far what a place knows goes where no line stops it (places, squared): one hue for what the lines close. */
const WHOLE = 5000;
/** What the lines close speaks for itself from the first to the last of these sizes (places), and wholly between the two others: a face in a field is no field. */
const ALONE = [40, 120, 1500, 4000];
/** A place is never surer than this that something is not of a hue. */
const DOUBT = 0.01;
/** What a place says of itself counts for the rest of this: a thing is told by all it is seen of on the page. */
const TOGETHER = 0.85;
/** How far a colour goes once chosen. */
const SOFT = 24;
/** What has a colour with this likelihood, whichever it is, has one: the many it could have do not lose, one by one, against white. More is asked of what its artist left blank than of what they made grey. */
const COLOURED = 0.4;
const BLANK = 0.7;
/** What white and greys lose then. */
const LOSES = 6;
/** A hue this much less likely than the likeliest one is not drawn. */
const LEAST = 0.4;
/** How much likelihood weighs against luck (1: hues are drawn as often as they are likely). */
const SURE = 1.25;
/** What is this likely to be of one hue is of it, whatever the luck: a sky, a tree. */
const CERTAIN = 0.6;
/** A hand left white is worse than a white sleeve that is not: the colours of skins count as this much likelier (a logarithm). */
const BODY = 0.75;
/** What is a skin with this likelihood is one. */
const FLESH = 0.3;
/** What is a skin with this likelihood may be one: a cream or a pale pink is then its colour. Elsewhere they are nearly white, and leave their place to others. */
const WARM = 0.24;
/** It has a colour with this much less likelihood than the rest: a hand left white looks unfinished. */
const SOONER = 0.1;
/** The colour of a skin is for skins: a wall, a shirt loses this for it. */
const BARE = 1;
/** A hue is as bright as what could be there is on the whole, times this: a wall that could be cream or grey is no bright green, a jacket that could be red or blue is one of them for good. */
const LIVELY = 1.25;
/** A deep colour is made lighter, for the drawing to be read under it: what is under this is brought up, `LEFT` of the way being left. */
const DEEP = 0.8;
const LEFT = 0.75;
/** No colour is louder than about this. */
const LOUD = 0.24;
/** A cream or a yellow looks khaki in the shade: how much it turns to brown there, as a colourist would have it. */
const TURNS = 2.5;

/** Two places next to each other this free of any line are one. */
const FREE = 0.7;
/** In what the lines close, a place takes the hue most of it has when that one is there this likely beside its own: a wall is of one colour. */
const YIELDS = 0.25;
/** A place this little sure of its colour is as good as black: it takes that of what is around it. */
const BLACK = 0.03;

/** How alike what a place shows and a kind of things are, to share its luck. */
const CLOSE = 0.06;
/** The likelihood (its logarithm) of a hue there is none of on a page, then of what is no hue at all. */
const NEVER = -40;
const NOTHING = -1000;

/** The rules, in the order tools/colour/loops.ts knows them by. */
const RULES = [BODY, COLOURED, BLANK, LOSES, Math.log(LEAST), SURE, CERTAIN, FLESH, BARE, LIVELY, TOGETHER, Math.log(YIELDS), DEEP, LEFT, LOUD, FREE, BLACK, DOUBT, CLOSE, WARM, SOONER];

/** The colours a page is made with: the luck of its series, and what is known of it. */
export interface Drawn {
  luck: number;
  known: Known;
  /** The picture (RGBA) when it has colours: it is not painted, but looked at to know those of its series (tintstudy.ts). */
  own?: Uint8ClampedArray;
}

const within = (v: number, none: number, all: number) => Math.min(1, Math.max(0, (v - none) / (all - none)));

/** What the loops know the hues by, where they work: how near white each is, how much that of a skin, how bright, how light, how near white on a skin; then their mean shades. */
function putHues(desk: Desk, { count, pale, skin, mean }: Hues): { hues: number; means: number } {
  const hues = desk.all(5 * HUES);
  const means = desk.all(4 * HUES, 1);
  const [each, all] = [desk.floats(hues, 5 * HUES), desk.floats(means, 4 * HUES)];
  for (let f = 0; f < count; f++) {
    const [L, a, b] = mean.subarray(f * 3, f * 3 + 3);
    for (const [i, v] of [within(pale[f], 0.05, 0.6), skin[f], Math.hypot(a, b), L, within(pale[f], 0.3, 0.7)].entries()) each[i * HUES + f] = v;
    all.set([L, a, b], f * 4);
  }
  return { hues, means };
}

/** The shades each hue is made of, one hue after the other: where those of each start, which they are, how much each is of it. */
function putShades(desk: Desk, { count, of, much }: Hues): { starts: number; list: number; amount: number } {
  const its = Array.from({ length: HUES }, (_, f): [number, number][] => (f < count ? [...of.keys()].filter((i) => of[i] === f && much[i] > 0).map((i) => [i >> 1, much[i]]) : []));
  const starts = [0];
  for (const all of its) starts.push(starts[starts.length - 1] + all.length);
  return { starts: desk.putCounts(starts), list: desk.putCounts(its.flat().map(([k]) => k)), amount: desk.put(its.flat().map(([, v]) => v)) };
}

/** The layer of colour of a page `w`×`h` (RGBA), from what the network said of it (which is worked on in place), then what is known of its series. */
export function paint(grey: Uint8Array, w: number, h: number, told: Told, shades: Float32Array, { luck, known }: Drawn): { layer: Uint8ClampedArray<ArrayBuffer>; known: Known } {
  const { w: cw, h: ch } = told;
  const cells = cw * ch;
  const desk = new Desk(told);
  const { loops, said } = desk;
  const all = huesOf(shades);
  const { count, pale } = all;
  const rules = desk.put(RULES);
  const { hues, means } = putHues(desk, all);
  /** What each loop needs for itself. */
  const aside = desk.take(2 * w * h + 4 * w + 1024);

  // The page as coarse as what was said of it.
  const page = desk.putBytes(grey);
  const [g, ink, across, down, sure] = Array.from({ length: 5 }, () => desk.take(cells));
  loops.greys(page, w, h, 1, g);
  loops.ways(g, cw, ch, 3, ink, across, down, aside);
  // What is black, or on a line, says little of the colours around.
  loops.sureOf(g, ink, cells, BLACK, sure);

  // How likely each shade is, then each hue.
  const [one, other] = [0, 1].map((i) => desk.putBytes(Uint8Array.from({ length: SHADES }, (_, k) => all.of[k * 2 + i])));
  const much = desk.put(Float32Array.from({ length: SHADES }, (_, k) => all.much[k * 2]));
  const whole = desk.take(cells * EACH);
  const share = desk.all(HUES);
  loops.weigh(said, cells, g, sure, one, other, much, DOUBT, whole, share);
  // (White is always the first hue; one there is next to nothing of is left out, unless something of this series has it.)
  const shares = desk.floats(share, count);
  const total = shares.reduce((x, y) => x + y, 0);
  const possible = truesOf(known, all);
  const kept = Array.from(shares, (v, f) => f === 0 || v > total * 0.001 || possible.has(f));
  const none = desk.put(Array.from({ length: HUES }, (_, f) => (f >= count ? NOTHING : kept[f] ? 0 : NEVER)));

  // What the lines close taken as a whole: a place that hesitates weighs nothing beside one that is sure.
  const area = desk.take(cells);
  const areas = loops.areas(cw, ch, across, down, sure, FREE, area);
  const [first, some, most, last] = ALONE;
  const alone = desk.all(areas);
  const heard = desk.take(Math.ceil(cells / first) * EACH);
  loops.hear(whole, cells, area, areas, first, last, alone, heard);
  loops.spread(whole, EACH, cw, ch, across, down, WHOLE, 3, aside);
  loops.answer(whole, cells, area, first, some, most, last, alone, heard);

  // The kinds of things there are on the page (not its paper).
  const ninth = Math.ceil(cw / 3) * Math.ceil(ch / 3);
  const looked = desk.take(ninth);
  const seen = desk.take(ninth * TRAITS);
  const weight = desk.take(ninth);
  const many = desk.all(1);
  const looks = loops.look(g, ink, cw, ch, whole, desk.put(Array.from({ length: HUES }, (_, f) => (kept[f] ? pale[f] : 0))), looked, seen, weight, many);
  const kindsAt = desk.take(KINDS * TRAITS);
  const sorts = loops.kindsOf(seen, weight, desk.count(many), kindsAt, aside);
  const kinds = desk.floats(kindsAt, sorts * TRAITS).slice();
  const by = desk.take((TRAITS + 2) * KINDS);
  loops.turned(kindsAt, sorts, by);
  // How likely each hue is for each kind, all its places together.
  const tables = desk.all(3 * KINDS * HUES);
  const [luckAt, truthAt, togetherAt] = [0, 1, 2].map((t) => tables + t * KINDS * HUES * 4);
  const places = desk.all(KINDS);
  const tones = desk.all(KINDS);
  if (sorts) loops.gather(looks, looked, whole, by, sorts, togetherAt, tones, places);
  const together = desk.floats(togetherAt, KINDS * HUES);
  const [had, tone] = [desk.floats(places, sorts), desk.floats(tones, sorts)].map((v) => v.slice());
  for (let c = 0; c < sorts; c++) for (let f = 0; f < HUES; f++) together[c * HUES + f] = kept[f] ? together[c * HUES + f] / Math.max(1, had[c]) : NEVER;
  // The luck of each; things unlike each other are given unlike hues. (What is mostly paper takes none from the others.)
  const lots = lotsOf(kinds, all, luck, known);
  const like = desk.take(HUES);
  const its = desk.take(HUES);
  const chose = desk.take(4);
  parted(kinds, had.map((v, c) => v * (1 - Math.exp(together[c * HUES]))), all, lots, (c) => {
    desk.floats(like, HUES).set(Array.from({ length: HUES }, (_, f) => (f < count ? together[c * HUES + f] + lots.truth[c * count + f] : NOTHING)));
    desk.floats(its, count).set(lots.luck.subarray(c * count, (c + 1) * count));
    loops.draw(like, its, tone[c] / Math.max(1, had[c]), hues, rules, chose);
    return desk.count(chose);
  });
  for (let c = 0; c < sorts; c++) {
    desk.floats(luckAt + c * HUES * 4, count).set(lots.luck.subarray(c * count, (c + 1) * count));
    desk.floats(truthAt + c * HUES * 4, count).set(lots.truth.subarray(c * count, (c + 1) * count));
  }

  // The hue of each place, as likelihood and the luck of what it is have it. (Where no line parts them, places next to each other have the same.)
  const as = desk.take(cells);
  const worked = desk.take(cells);
  const stands = desk.take(cells);
  const n = loops.parts(cw, ch, across, down, sure, FREE, as, worked, stands);
  const likes = desk.take(n * HUES);
  const chosen = desk.take(n * 4);
  loops.choose(n, worked, whole, by, sorts, tables, hues, none, rules, likes, chosen, aside);
  // What the lines close is of the hue most of it has; then its shade.
  const given = desk.all(KINDS * HUES);
  const lab = desk.take(cells * 4);
  const { starts, list, amount } = putShades(desk, all);
  const four = desk.put(Float32Array.from({ length: SHADES * 4 }, (_, i) => (i % 4 < 3 ? shades[(i >> 2) * 3 + (i % 4)] : 1)));
  loops.shade(n, worked, stands, area, areas, desk.all(areas * HUES), likes, chosen, said, four, starts, list, amount, means, rules, given, lab);
  loops.lay(cells, as, sure, g, TURNS, lab);
  loops.spread(lab, 4, cw, ch, across, down, SOFT, 3, aside);
  // What is seen on some of the page at least is worth remembering.
  const hue = Array.from({ length: sorts }, (_, c) => {
    const mine = desk.floats(given + c * HUES * 4, count);
    return mine.reduce((x, y) => x + y, 0) > cells * 0.0004 ? all.at[mine.indexOf(Math.max(...mine))] : undefined;
  });

  // The colours at the size of the page: up to its lines, on each side of them.
  const fine = Array.from({ length: 4 }, () => desk.take(w * h));
  loops.greys(page, w, h, 0, fine[0]);
  loops.ways(fine[0], w, h, 4, fine[1], fine[2], fine[3], aside);
  const v = desk.take(w * h * 4);
  loops.finer(lab, ink, w, h, fine[1], v);
  loops.spread(v, 4, w, h, fine[2], fine[3], 6, 2, aside);
  const layer = desk.take(w * h);
  loops.toRgb(v, w * h, desk.putBytes(RGB_TABLES), layer);
  return { layer: new Uint8ClampedArray(desk.bytes(layer, w * h * 4)), known: learned(known, kinds, hue) };
}
