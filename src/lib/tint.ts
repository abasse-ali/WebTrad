/**
 * The colours of a page in black and white, from what the network says of it
 * (smallnets.ts, TintNet). It tells how likely each shade is, place by place,
 * twice as coarsely as the page it is given, and whether places near each other
 * are of one thing. A colourist fills a thing with one colour, whatever is drawn
 * on it: the page is cut into its things, a hue is drawn by lot among the likely
 * ones of each (tintthings.ts, tintluck.ts), then the colours are carried up to
 * the very lines. (The heavy loops: tools/colour/loops.ts, by tintloops.ts.)
 *
 * What comes out is a layer to multiply the page by: the black lines stay
 * black, the paper of the bubbles stays white, and the drawing is untouched.
 */
import { LINKS, SHADES, TRAITS, type Told } from './smallnets';
import { HUES, huesOf, RGB_TABLES, type Hues } from './tinthues';
import { Desk, EACH } from './tintloops';
import { learned, truesOf, type Known } from './tintluck';
import { paletteOf } from './tintpalettes';
import { huesFor, waysOf, type Things } from './tintthings';

export type { Known } from './tintluck';

/** A place is never surer than this that something is not of a hue. */
const DOUBT = 0.01;
/** Two places next to each other this free of any line, and this surely linked, are of one piece. */
const FREE = 0.7;
const TIED = 0.5;
/** Two pieces are of one thing when their links say so more than this, on the whole; they are put together in so many turns, the surest ones first. */
const NEEDS = 0.9;
const TURNS = 9;
/** What they are like has its say: that much for each step apart, more than so far is a no. */
const HEED = 5;
const REACH = 0.5;
/** What has fewer places than this is nothing by itself. */
const FEW = 8;
/** Room for so many pairs of pieces, for each place of the page: they are never more. */
const PAIRS = 1.2;
/** A place this little sure of its colour is as good as black: it takes that of what is around it. */
const BLACK = 0.03;
/** How far a colour goes once chosen. */
const SOFT = 24;
/** How much the shade of a thing is that of the whole of it. */
const STEADY = 0.5;
/** A deep colour is made lighter, for the drawing to be read under it: what is under this is brought up, `LEFT` of the way being left. */
const DEEP = 0.8;
const LEFT = 0.75;
/** No colour is louder than about this, in a palette that is not a loud one. */
const LOUD = 0.19;
/** A cream or a yellow looks khaki in the shade: how much it turns to brown there, as a colourist would have it. */
const BROWN = 2.5;

/** The colours a page is made with: the luck of its series, and what is known of it. */
export interface Drawn {
  luck: number;
  known: Known;
  /** The name of its palette (tintpalettes.ts). */
  palette?: string;
  /** The picture (RGBA) when it has colours: it is not painted, but looked at to know those of its series (tintstudy.ts). */
  own?: Uint8ClampedArray;
  /** The page is not painted, but shown in small in each of these palettes. */
  tried?: string[];
}

/** The shades each hue is made of, one hue after the other: where those of each start, which they are, how much each is of it; their mean. */
function putShades(desk: Desk, { count, of, much, mean }: Hues): { starts: number; list: number; amount: number; means: number } {
  const its = Array.from({ length: HUES }, (_, f): [number, number][] => (f < count ? [...of.keys()].filter((i) => of[i] === f && much[i] > 0).map((i) => [i >> 1, much[i]]) : []));
  const starts = [0];
  for (const all of its) starts.push(starts[starts.length - 1] + all.length);
  const means = desk.put(Float32Array.from({ length: HUES * 4 }, (_, i) => (i >> 2 < count && i % 4 < 3 ? mean[(i >> 2) * 3 + (i % 4)] : 1)));
  return { starts: desk.putCounts(starts), list: desk.putCounts(its.flat().map(([k]) => k)), amount: desk.put(its.flat().map(([, v]) => v)), means };
}

/** A page cut into its things, from what the network said of it (which is worked on in place): it can then be painted in one way or another. */
export class Cut {
  readonly things: Things;
  readonly hues: Hues;
  /** How many places it has, and how many in a row. */
  readonly cells: number;
  readonly across: number;
  private readonly w: number;
  private readonly h: number;
  private readonly shades: Float32Array;
  /** How much of the page each hue may be. */
  private readonly shares: Float32Array;
  private readonly desk: Desk;
  /** Where all that is, and where there is room from. */
  private readonly at: Record<'page' | 'g' | 'ink' | 'right' | 'down' | 'sure' | 'up' | 'aside', number>;
  private readonly from: number;

  /** `grey`: the page, `w`×`h` pixels. */
  constructor(grey: Uint8Array, w: number, h: number, told: Told, shades: Float32Array) {
    const { w: cw, h: ch } = told;
    const cells = (this.cells = cw * ch);
    this.across = cw;
    this.w = w;
    this.h = h;
    this.shades = shades;
    const desk = (this.desk = new Desk(told));
    const { loops, said } = desk;
    /** What each loop needs for itself. */
    const aside = desk.take(2 * w * h + 4 * w + 1024);

    // The page as coarse as what was said of it.
    const page = desk.putBytes(grey);
    const [g, ink, right, down, sure] = Array.from({ length: 5 }, () => desk.take(cells));
    loops.greys(page, w, h, 1, g);
    loops.ways(g, cw, ch, 3, ink, right, down, aside);
    // What is black, or on a line, says little of the colours around.
    loops.sureOf(g, ink, cells, BLACK, sure);

    // Its pieces, then its things.
    loops.links(said, cells);
    const up = desk.take(cells);
    this.at = { page, g, ink, right, down, sure, up, aside };
    this.from = desk.mark();
    const pieces = loops.pieces(said, cw, ch, right, down, sure, FREE, TIED, up);
    const pairs = 2 ** Math.ceil(Math.log2(Math.max(2048, cells * PAIRS)));
    const [table, list] = [desk.take(pairs * 4), desk.take(pairs * 4)];
    loops.between(said, cw, ch, up, desk.putCounts(LINKS.flat()), table, pairs - 1);
    const gist = desk.take(pieces * 8);
    loops.gists(said, cells, up, sure, pieces, gist);
    const count = loops.bind(table, pairs - 1, list, pieces, NEEDS, TURNS, FEW, desk.take(pieces), desk.take(pieces * 2), desk.take(pieces), up, cells, gist, desk.take(pieces * 8), HEED, REACH);

    // How likely each shade is, then each hue for each thing.
    desk.back(this.from);
    const hues = (this.hues = huesOf(shades));
    const [one, other] = [0, 1].map((i) => desk.putBytes(Uint8Array.from({ length: SHADES }, (_, k) => hues.of[k * 2 + i])));
    const much = desk.put(Float32Array.from({ length: SHADES }, (_, k) => hues.much[k * 2]));
    const whole = desk.all(count * EACH);
    const share = desk.all(HUES);
    loops.weigh(said, cells, up, g, sure, one, other, much, DOUBT, whole, share, aside);
    this.shares = desk.floats(share, hues.count).slice();
    const rows = desk.floats(whole, count * EACH);
    this.things = { count, size: new Float32Array(count), like: new Float32Array(count * HUES), traits: new Float32Array(count * TRAITS), tone: new Float32Array(count) };
    const { size, like, traits, tone } = this.things;
    for (let t = 0; t < count; t++) {
      const row = rows.subarray(t * EACH, (t + 1) * EACH);
      const [light, sum, places] = row.subarray(HUES + TRAITS);
      size[t] = places;
      tone[t] = light / sum;
      for (let f = 0; f < HUES; f++) like[t * HUES + f] = row[f] / sum;
      let long = 1e-12;
      for (let k = 0; k < TRAITS; k++) long += row[HUES + k] ** 2;
      for (let k = 0; k < TRAITS; k++) traits[t * TRAITS + k] = row[HUES + k] / Math.sqrt(long);
    }
  }

  /** For each place, which thing it is of (−1: a line), its grey. */
  readonly places = (): { up: Int32Array; grey: Float32Array } => ({ up: this.desk.counts(this.at.up, this.cells), grey: this.desk.floats(this.at.g, this.cells) });

  /** The colour of each place (OKLab, to divide by the fourth number), where it is, then what is known of the series. */
  private coloured({ luck, known, palette: name }: Drawn): { lab: number; known: Known } {
    const { desk, hues, things, cells, shares } = this;
    const { g, right, down, sure, up, aside } = this.at;
    const { loops, said } = desk;
    desk.back(this.from);
    // (White is always the first hue; one there is next to nothing of is left out, unless something of this series has it.)
    const total = shares.reduce((x, y) => x + y, 0);
    const possible = truesOf(known, hues);
    const kept = Array.from(shares, (v, f) => f === 0 || v > total * 0.001 || possible.has(f));
    const palette = paletteOf(name);
    const { drew, swatches, kinds, hue } = huesFor(things, hues, waysOf(hues), kept, palette, luck, known);

    // The hue of each thing, or the very colour the palette has for it; then the shade of each place.
    const chosen = desk.take(things.count * 4);
    const [its, which] = [desk.floats(chosen, things.count * 4), desk.counts(chosen, things.count * 4)];
    const whole = desk.all(things.count * 4);
    drew.forEach((d, t) => {
      its.set([0, d.bright, d.light, 0], t * 4);
      which[t * 4] = d.swatch < 0 ? d.hue : -1;
      if (d.swatch >= 0) desk.floats(whole + t * 16, 4).set([...swatches.lab.subarray(d.swatch * 3, d.swatch * 3 + 3), 1]);
    });
    const lab = desk.take(cells * 4);
    const { starts, list, amount, means } = putShades(desk, hues);
    const four = desk.put(Float32Array.from({ length: SHADES * 4 }, (_, i) => (i % 4 < 3 ? this.shades[(i >> 2) * 3 + (i % 4)] : 1)));
    loops.shade(cells, up, things.count, chosen, said, sure, four, starts, list, amount, means, STEADY, DEEP, LEFT, LOUD * Math.max(1.25, palette.vivid), whole, lab);
    loops.lay(cells, sure, g, BROWN, ...palette.shade, lab);
    loops.spread(lab, 4, this.across, cells / this.across, right, down, SOFT, 3, aside);
    return { lab, known: learned(known, kinds, hue) };
  }

  /** The layer of colour of the page (RGBA), then what is known of its series. */
  paint(drawn: Drawn): { layer: Uint8ClampedArray<ArrayBuffer>; known: Known } {
    const { desk, w, h } = this;
    const { loops } = desk;
    const { lab, known } = this.coloured(drawn);
    // The colours at the size of the page: up to its lines, on each side of them.
    const fine = Array.from({ length: 4 }, () => desk.take(w * h));
    loops.greys(this.at.page, w, h, 0, fine[0]);
    loops.ways(fine[0], w, h, 4, fine[1], fine[2], fine[3], this.at.aside);
    const v = desk.take(w * h * 4);
    loops.finer(lab, this.at.ink, w, h, fine[1], v);
    loops.spread(v, 4, w, h, fine[2], fine[3], 6, 2, this.at.aside);
    return { layer: this.rgb(v, w * h), known };
  }

  /** The page itself in these colours (RGBA), as coarse as what was said of it. */
  small(drawn: Drawn): Uint8ClampedArray<ArrayBuffer> {
    const page = this.rgb(this.coloured(drawn).lab, this.cells);
    const grey = this.desk.floats(this.at.g, this.cells);
    for (let p = 0, i = 0; p < this.cells; p++, i += 4) for (let c = 0; c < 3; c++) page[i + c] *= grey[p];
    return page;
  }

  private rgb(lab: number, n: number): Uint8ClampedArray<ArrayBuffer> {
    const { desk } = this;
    const layer = desk.take(n);
    desk.loops.toRgb(lab, n, desk.putBytes(RGB_TABLES), layer);
    return new Uint8ClampedArray(desk.bytes(layer, n * 4));
  }
}

/** The layer of colour of a page `w`×`h` (RGBA), from what the network said of it (which is worked on in place), then what is known of its series. */
export const paint = (grey: Uint8Array, w: number, h: number, told: Told, shades: Float32Array, drawn: Drawn): { layer: Uint8ClampedArray<ArrayBuffer>; known: Known } =>
  new Cut(grey, w, h, told, shades).paint(drawn);
