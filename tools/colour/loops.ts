// The heavy loops of the painter (src/lib/tint.ts tells what they are for), four
// numbers at a time. They work in the memory of the network, on what it said of a
// page. A place is a square of two pixels by two; maps are f32, channels last, the
// width of a page a multiple of eight. The rules (`Rule`) are those of tint.ts.

/** As in src/lib/smallnets.ts, tinthues.ts and tintluck.ts. */
const SHADES: usize = 96;
const TRAITS: usize = 8;
const HUES: usize = 28;
const KINDS: usize = 16;
/** What is spread for each place: its hues, its traits, its grey, how sure it is, two zeros. */
const EACH: usize = 40 * 4;
const GREY_AT: usize = 36 * 4;
const SURE_AT: usize = 37 * 4;
/** (Of an area taken by itself: how many places it has.) */
const SIZE_AT: usize = 38 * 4;
const ALL_HUES: usize = HUES * 4;

const enum Rule { BODY, COLOURED, BLANK, LOSES, LEAST, SURE, CERTAIN, FLESH, BARE, LIVELY, TOGETHER, YIELDS, DEEP, LEFT, LOUD, FREE, BLACK, DOUBT, CLOSE, WARM, SOONER }

// @ts-ignore: decorator
@inline function rule(rules: usize, r: Rule): f32 {
  return load<f32>(rules + (<usize>r << 2));
}

/** How far `v` is on the way from `none` to `all`: from 0 to 1. */
// @ts-ignore: decorator
@inline function within(v: f32, none: f32, all: f32): f32 {
  return min<f32>(1, max<f32>(0, (v - none) / (all - none)));
}

// @ts-ignore: decorator
@inline function total(v: v128): f32 {
  return f32x4.extract_lane(v, 0) + f32x4.extract_lane(v, 1) + f32x4.extract_lane(v, 2) + f32x4.extract_lane(v, 3);
}

// @ts-ignore: decorator
@inline function most(v: v128): f32 {
  return max(max(f32x4.extract_lane(v, 0), f32x4.extract_lane(v, 1)), max(f32x4.extract_lane(v, 2), f32x4.extract_lane(v, 3)));
}

/** e to the `x`. */
// @ts-ignore: decorator
@inline function exp4(x: v128): v128 {
  const t = f32x4.mul(f32x4.max(x, f32x4.splat(-87)), f32x4.splat(1.44269504));
  const n = f32x4.nearest(t);
  const f = f32x4.mul(f32x4.sub(t, n), f32x4.splat(0.693147181));
  const one = f32x4.splat(1);
  let v = f32x4.add(f32x4.mul(f, f32x4.splat(1.0 / 120.0)), f32x4.splat(1.0 / 24.0));
  v = f32x4.add(f32x4.mul(v, f), f32x4.splat(1.0 / 6.0));
  v = f32x4.add(f32x4.mul(v, f), f32x4.splat(0.5));
  v = f32x4.add(f32x4.mul(v, f), one);
  v = f32x4.add(f32x4.mul(v, f), one);
  return f32x4.mul(v, i32x4.shl(i32x4.add(i32x4.trunc_sat_f32x4_s(n), i32x4.splat(127)), 23));
}

/** The logarithm of `x`, above 0. */
// @ts-ignore: decorator
@inline function log4(x: v128): v128 {
  const e = i32x4.shr_s(i32x4.sub(x, i32x4.splat(0x3f3504f3)), 23);
  const f = f32x4.sub(i32x4.sub(x, i32x4.shl(e, 23)), f32x4.splat(1));
  const s = f32x4.div(f, f32x4.add(f, f32x4.splat(2)));
  const z = f32x4.mul(s, s);
  let v = f32x4.add(f32x4.mul(z, f32x4.splat(1.0 / 7.0)), f32x4.splat(1.0 / 5.0));
  v = f32x4.add(f32x4.mul(v, z), f32x4.splat(1.0 / 3.0));
  v = f32x4.add(f32x4.mul(v, z), f32x4.splat(1));
  return f32x4.add(f32x4.mul(f32x4.convert_i32x4_s(e), f32x4.splat(0.693147181)), f32x4.mul(f32x4.mul(s, f32x4.splat(2)), v));
}

/** The greys of a page, 0…255 → 0…1; `half`: one for four pixels. */
export function greys(grey: usize, w: i32, h: i32, half: i32, out: usize): void {
  if (!half) {
    const all = f32x4.splat(255);
    for (let p: usize = 0, n = <usize>w * h; p < n; p += 4)
      v128.store(out + (p << 2), f32x4.div(f32x4.convert_i32x4_u(i32x4.extend_low_i16x8_u(i16x8.extend_low_i8x16_u(v128.load32_zero(grey + p)))), all));
    return;
  }
  const all = f32x4.splat(1020);
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 8) {
      const p = grey + <usize>y * w + x;
      const v = i16x8.add(i16x8.extadd_pairwise_i8x16_u(v128.load64_zero(p)), i16x8.extadd_pairwise_i8x16_u(v128.load64_zero(p + w)));
      v128.store(out, f32x4.div(f32x4.convert_i32x4_u(i32x4.extend_low_i16x8_u(v)), all));
      out += 16;
    }
}

/** How much a line stops what is spread. */
const STOPS: f32 = 16;
/** Greys that differ by less than this do not. */
const TONE: f32 = 0.05;

/** The lightest grey (`light`), or the darkest, within `r` places: along the rows, then the columns. `other`: a map to work in, then `line`: a row and more. */
function widen(from: usize, to: usize, w: i32, h: i32, r: i32, light: bool, other: usize, line: usize): void {
  const row = <usize>w << 2;
  const wide = <usize>r << 3;
  for (let y: usize = 0; y < <usize>h; y++) {
    const p = from + y * row, d = other + y * row;
    memory.copy(line + (wide >> 1), p, row);
    const first = v128.load32_splat(p), last = v128.load32_splat(p + row - 4);
    for (let i: usize = 0; i < <usize>r; i++) f32.store(line + (i << 2), f32x4.extract_lane(first, 0));
    v128.store(line + (wide >> 1) + row, last);
    v128.store(line + (wide >> 1) + row, last, 16);
    for (let x: usize = 0; x < row; x += 16) {
      let v = v128.load(line + x);
      if (light) for (let i: usize = 4; i <= wide; i += 4) v = f32x4.pmax(v, v128.load(line + x + i));
      else for (let i: usize = 4; i <= wide; i += 4) v = f32x4.pmin(v, v128.load(line + x + i));
      v128.store(d + x, v);
    }
  }
  for (let y = 0; y < h; y++) {
    // (The rows above the first one are that one again, as are those under the last one.)
    const a = other + <usize>max(0, y - r) * row, z = other + <usize>min(h - 1, y + r) * row, d = to + <usize>y * row;
    for (let x: usize = 0; x < row; x += 16) {
      let v = v128.load(a + x);
      if (light) for (let q = a + row; q <= z; q += row) v = f32x4.pmax(v, v128.load(q + x));
      else for (let q = a + row; q <= z; q += row) v = f32x4.pmin(v, v128.load(q + x));
      v128.store(d + x, v);
    }
  }
}

/**
 * How free the way is from a place to the next ones (`across`, `down`): a line, or
 * a black area, closes it. `ink`: how much of a line, or of black, there is there:
 * what is darker than the page without its lines (the lightest grey within `r`
 * places, then the darkest of those). `room`: two maps and two rows.
 */
export function ways(g: usize, w: i32, h: i32, r: i32, ink: usize, across: usize, down: usize, room: usize): void {
  const row = <usize>w << 2, all = row * h;
  const tone = room, other = tone + all, line = other + all;
  widen(g, tone, w, h, r, true, other, line);
  widen(tone, tone, w, h, r, false, other, line);
  const zero = f32x4.splat(0), one = f32x4.splat(1), two = f32x4.splat(2), near = f32x4.splat(TONE), dark = f32x4.splat(0.3), stops = f32x4.splat(-STOPS);
  for (let p: usize = 0; p < all; p += 16) {
    const v = v128.load(g + p);
    v128.store(ink + p, f32x4.min(one, f32x4.add(f32x4.max(zero, f32x4.sub(f32x4.sub(v128.load(tone + p), v), near)), f32x4.mul(f32x4.max(zero, f32x4.sub(dark, v)), two))));
  }
  for (let y = 0; y < h; y++) {
    const at = <usize>y * row;
    for (let p = at; p < at + row; p += 16) {
      const i = v128.load(ink + p), t = v128.load(tone + p);
      // (Past the last place of a row, what is read is not kept.)
      v128.store(across + p, exp4(f32x4.mul(stops, f32x4.add(f32x4.max(i, v128.load(ink + p + 4)), f32x4.max(zero, f32x4.sub(f32x4.abs(f32x4.sub(t, v128.load(tone + p + 4))), near))))));
      if (y < h - 1) v128.store(down + p, exp4(f32x4.mul(stops, f32x4.add(f32x4.max(i, v128.load(ink + p + row)), f32x4.max(zero, f32x4.sub(f32x4.abs(f32x4.sub(t, v128.load(tone + p + row))), near))))));
      else v128.store(down + p, zero);
    }
    f32.store(across + at + row - 4, 0);
  }
}

/** Two numbers of a map: `u` ← (`u` + `a` · the one before) · `k`. */
// @ts-ignore: decorator
@inline function after(u: usize, before: usize, px: usize, a: v128, k: v128): void {
  for (let m: usize = 0; m < px; m += 16) v128.store(u + m, f32x4.mul(f32x4.add(v128.load(u + m), f32x4.mul(a, v128.load(before + m))), k));
}
/** `u` ← `u` + `k` · the next one. */
// @ts-ignore: decorator
@inline function back(u: usize, next: usize, px: usize, k: v128): void {
  for (let m: usize = 0; m < px; m += 16) v128.store(u + m, f32x4.add(v128.load(u + m), f32x4.mul(k, v128.load(next + m))));
}

/** Four rows of a map of four numbers a place, smoothed together. */
function fourRows(u: usize, w: i32, across: usize, l: v128, c: usize): void {
  const row = <usize>w << 4, line = <usize>w << 2, one = f32x4.splat(1);
  let a = f32x4.splat(0), before = a, p0 = a, p1 = a, p2 = a, p3 = a;
  for (let x: usize = 0; x < <usize>w; x++) {
    const q = across + (x << 2), i = u + (x << 4);
    let b = v128.load32_zero(q);
    b = v128.load32_lane(q + line, b, 1);
    b = v128.load32_lane(q + 2 * line, b, 2);
    b = f32x4.mul(l, v128.load32_lane(q + 3 * line, b, 3));
    const k = f32x4.div(one, f32x4.sub(f32x4.add(f32x4.add(one, a), b), f32x4.mul(a, before)));
    before = f32x4.mul(b, k);
    v128.store(c + (x << 4), before);
    p0 = f32x4.mul(f32x4.add(v128.load(i), f32x4.mul(v128.shuffle<f32>(a, a, 0, 0, 0, 0), p0)), v128.shuffle<f32>(k, k, 0, 0, 0, 0));
    p1 = f32x4.mul(f32x4.add(v128.load(i + row), f32x4.mul(v128.shuffle<f32>(a, a, 1, 1, 1, 1), p1)), v128.shuffle<f32>(k, k, 1, 1, 1, 1));
    p2 = f32x4.mul(f32x4.add(v128.load(i + 2 * row), f32x4.mul(v128.shuffle<f32>(a, a, 2, 2, 2, 2), p2)), v128.shuffle<f32>(k, k, 2, 2, 2, 2));
    p3 = f32x4.mul(f32x4.add(v128.load(i + 3 * row), f32x4.mul(v128.shuffle<f32>(a, a, 3, 3, 3, 3), p3)), v128.shuffle<f32>(k, k, 3, 3, 3, 3));
    v128.store(i, p0); v128.store(i + row, p1); v128.store(i + 2 * row, p2); v128.store(i + 3 * row, p3);
    a = b;
  }
  for (let x = w - 2; x >= 0; x--) {
    const i = u + (<usize>x << 4), k = v128.load(c + (<usize>x << 4));
    p0 = f32x4.add(v128.load(i), f32x4.mul(v128.shuffle<f32>(k, k, 0, 0, 0, 0), p0));
    p1 = f32x4.add(v128.load(i + row), f32x4.mul(v128.shuffle<f32>(k, k, 1, 1, 1, 1), p1));
    p2 = f32x4.add(v128.load(i + 2 * row), f32x4.mul(v128.shuffle<f32>(k, k, 2, 2, 2, 2), p2));
    p3 = f32x4.add(v128.load(i + 3 * row), f32x4.mul(v128.shuffle<f32>(k, k, 3, 3, 3, 3), p3));
    v128.store(i, p0); v128.store(i + row, p1); v128.store(i + 2 * row, p2); v128.store(i + 3 * row, p3);
  }
}

/** A row of a map of `px` bytes a place. */
function oneRow(u: usize, px: usize, w: i32, across: usize, l: f32, c: usize): void {
  let a: f32 = 0, before: f32 = 0;
  let i = u;
  for (let x: usize = 0; x < <usize>w; x++, i += px) {
    const b = l * load<f32>(across + (x << 2));
    const k: f32 = 1 / (1 + a + b - a * before);
    before = b * k;
    store<f32>(c + (x << 2), before);
    if (x == 0) for (let m: usize = 0; m < px; m += 16) v128.store(i + m, f32x4.mul(v128.load(i + m), f32x4.splat(k)));
    else after(i, i - px, px, f32x4.splat(a), f32x4.splat(k));
    a = b;
  }
  i -= 2 * px;
  for (let x = w - 2; x >= 0; x--, i -= px) back(i, i + px, px, v128.load32_splat(c + (<usize>x << 2)));
}

/**
 * What the lines close: each map of `n` numbers a place (a multiple of four)
 * is spread as far as they let it go, `far` places (squared) where there are none.
 * (Fast global smoothing: each row, each column, solved exactly; less and less far
 * each time.) `room`: a map, four rows.
 */
export function spread(u: usize, n: i32, w: i32, h: i32, across: usize, down: usize, far: f32, times: i32, room: usize): void {
  const px = <usize>n << 2, row = <usize>w * px, line = <usize>w << 2;
  const c = room, side = room + line * h;
  const one = f32x4.splat(1), zero = f32x4.splat(0);
  for (let t = 1; t <= times; t++) {
    const l: f32 = (1.5 * <f32>(1 << (2 * (times - t))) * far) / <f32>((1 << (2 * times)) - 1);
    const ls = f32x4.splat(l);
    for (let y = 0; y < h; y++) {
      const i = u + <usize>y * row, d = down + <usize>y * line, at = c + <usize>y * line;
      if (n == 4 && y + 4 <= (h & ~3)) {
        if ((y & 3) == 0) fourRows(i, w, across + <usize>y * line, ls, side);
      } else if (n != 4 || y >= (h & ~3)) oneRow(i, px, w, across + <usize>y * line, l, side);
      for (let x: usize = 0; x < line; x += 16) {
        const b = f32x4.mul(ls, v128.load(d + x));
        const a = y ? f32x4.mul(ls, v128.load(d + x - line)) : zero;
        const before = y ? v128.load(at + x - line) : zero;
        const k = f32x4.div(one, f32x4.sub(f32x4.add(f32x4.add(one, a), b), f32x4.mul(a, before)));
        v128.store(at + x, f32x4.mul(b, k));
        const j = i + x * n;
        if (y) {
          after(j, j - row, px, v128.shuffle<f32>(a, a, 0, 0, 0, 0), v128.shuffle<f32>(k, k, 0, 0, 0, 0));
          after(j + px, j + px - row, px, v128.shuffle<f32>(a, a, 1, 1, 1, 1), v128.shuffle<f32>(k, k, 1, 1, 1, 1));
          after(j + 2 * px, j + 2 * px - row, px, v128.shuffle<f32>(a, a, 2, 2, 2, 2), v128.shuffle<f32>(k, k, 2, 2, 2, 2));
          after(j + 3 * px, j + 3 * px - row, px, v128.shuffle<f32>(a, a, 3, 3, 3, 3), v128.shuffle<f32>(k, k, 3, 3, 3, 3));
        } else {
          for (let m: usize = 0; m < px; m += 16) {
            v128.store(j + m, f32x4.mul(v128.load(j + m), v128.shuffle<f32>(k, k, 0, 0, 0, 0)));
            v128.store(j + px + m, f32x4.mul(v128.load(j + px + m), v128.shuffle<f32>(k, k, 1, 1, 1, 1)));
            v128.store(j + 2 * px + m, f32x4.mul(v128.load(j + 2 * px + m), v128.shuffle<f32>(k, k, 2, 2, 2, 2)));
            v128.store(j + 3 * px + m, f32x4.mul(v128.load(j + 3 * px + m), v128.shuffle<f32>(k, k, 3, 3, 3, 3)));
          }
        }
      }
    }
    for (let y = h - 2; y >= 0; y--) {
      const i = u + <usize>y * row, at = c + <usize>y * line;
      for (let x: usize = 0; x < line; x += 16) {
        const k = v128.load(at + x);
        const j = i + x * n;
        back(j, j + row, px, v128.shuffle<f32>(k, k, 0, 0, 0, 0));
        back(j + px, j + px + row, px, v128.shuffle<f32>(k, k, 1, 1, 1, 1));
        back(j + 2 * px, j + 2 * px + row, px, v128.shuffle<f32>(k, k, 2, 2, 2, 2));
        back(j + 3 * px, j + 3 * px + row, px, v128.shuffle<f32>(k, k, 3, 3, 3, 3));
      }
    }
  }
}

/** What is black, or on a line, says little of the colours around: how sure each place is. */
export function sureOf(g: usize, ink: usize, cells: i32, black: f32, sure: usize): void {
  const none = f32x4.splat(black);
  for (let p: usize = 0, n = <usize>cells << 2; p < n; p += 16) {
    const v = f32x4.mul(f32x4.min(f32x4.splat(1), f32x4.max(f32x4.splat(0.02), f32x4.mul(f32x4.sub(v128.load(g + p), f32x4.splat(0.2)), f32x4.splat(1.6)))), exp4(f32x4.mul(f32x4.splat(-6), v128.load(ink + p))));
    v128.store(sure + p, v128.and(v, f32x4.ge(v, none)));
  }
}

// @ts-ignore: decorator
@inline function more(to: usize, hue: usize, v: f32): void {
  const at = to + (<usize>load<u8>(hue) << 2);
  store<f32>(at, load<f32>(at) + v);
}

/**
 * How likely each shade is, then each hue, from what the network said (`said`,
 * where the likelihood of the shades, up to a factor, takes the place of what it
 * said of them). For each place, `whole`: the logarithm of each hue, its traits
 * (length one), its grey, all of them as much as it is sure, then how much that is.
 * `one`, `other`: the two hues each shade is the most of; `much`: how much it is of
 * the first one. `share`: how much of the page each hue takes.
 */
export function weigh(said: usize, cells: i32, g: usize, sure: usize, one: usize, other: usize, much: usize, doubt: f32, whole: usize, share: usize): void {
  const zero = f32x4.splat(0), faint = f32x4.splat(7), least = f32x4.splat(doubt), never = log4(least);
  for (let p: usize = 0; p < <usize>cells; p++) {
    const o = whole + p * EACH;
    const i = said + p * ((SHADES + TRAITS) << 2);
    const s = load<f32>(sure + (p << 2));
    memory.fill(o, 0, EACH);
    if (s == 0) {
      store<f32>(o + SURE_AT, 1e-6);
      continue;
    }
    let top = v128.load(i);
    for (let k: usize = 16; k < SHADES * 4; k += 16) top = f32x4.pmax(top, v128.load(i + k));
    top = f32x4.splat(most(top));
    let sum = zero;
    for (let k: usize = 0; k < SHADES; k += 4) {
      const at = i + (k << 2);
      const v = f32x4.sub(top, v128.load(at));
      const near = f32x4.lt(v, faint);
      if (!v128.any_true(near)) {
        v128.store(at, zero);
        continue;
      }
      const q = v128.and(exp4(f32x4.neg(v)), near);
      v128.store(at, q);
      sum = f32x4.add(sum, q);
      const a = f32x4.mul(q, v128.load(much + (k << 2))), b = f32x4.sub(q, a);
      more(o, one + k, f32x4.extract_lane(a, 0)); more(o, other + k, f32x4.extract_lane(b, 0));
      more(o, one + k + 1, f32x4.extract_lane(a, 1)); more(o, other + k + 1, f32x4.extract_lane(b, 1));
      more(o, one + k + 2, f32x4.extract_lane(a, 2)); more(o, other + k + 2, f32x4.extract_lane(b, 2));
      more(o, one + k + 3, f32x4.extract_lane(a, 3)); more(o, other + k + 3, f32x4.extract_lane(b, 3));
    }
    const all = f32x4.splat(1 / total(sum)), its = f32x4.splat(s);
    for (let f: usize = 0; f < ALL_HUES; f += 16) {
      const v = f32x4.mul(v128.load(o + f), all);
      v128.store(share + f, f32x4.add(v128.load(share + f), f32x4.mul(v, its)));
      v128.store(o + f, f32x4.mul(v128.any_true(f32x4.gt(v, least)) ? log4(f32x4.pmax(v, least)) : never, its));
    }
    const a = v128.load(i + SHADES * 4), b = v128.load(i + SHADES * 4, 16);
    const long = f32x4.splat(s / sqrt<f32>(total(f32x4.add(f32x4.mul(a, a), f32x4.mul(b, b))) + 1e-12));
    v128.store(o + ALL_HUES, f32x4.mul(a, long));
    v128.store(o + ALL_HUES, f32x4.mul(b, long), 16);
    store<f32>(o + GREY_AT, load<f32>(g + (p << 2)) * s);
    store<f32>(o + SURE_AT, s);
  }
}

/**
 * What is said of each area the lines close, taken by itself (before it is spread).
 * `size`: how many places each has (zeros); then, for those of `few` to `lots`, its
 * number in `kept`, from 1, where that is added up; 0 for the others.
 */
export function hear(whole: usize, cells: i32, area: usize, count: i32, few: i32, lots: i32, size: usize, kept: usize): void {
  const end = <usize>cells << 2;
  for (let p: usize = 0; p < end; p += 4) {
    const a = load<i32>(area + p);
    if (a >= 0) store<i32>(size + (<usize>a << 2), load<i32>(size + (<usize>a << 2)) + 1);
  }
  let n = 0;
  for (let a: usize = 0; a < <usize>count; a++) {
    const its = load<i32>(size + (a << 2)), mine = its >= few && its <= lots;
    if (mine) {
      const to = kept + <usize>n * EACH;
      memory.fill(to, 0, EACH);
      store<f32>(to + SIZE_AT, <f32>its);
    }
    store<i32>(size + (a << 2), mine ? ++n : 0);
  }
  for (let p: usize = 0; p < end; p += 4) {
    const a = load<i32>(area + p), its = a < 0 ? 0 : load<i32>(size + (<usize>a << 2));
    if (!its) continue;
    const to = kept + <usize>(its - 1) * EACH, from = whole + (p >> 2) * EACH;
    for (let m: usize = 0; m <= SURE_AT; m += 16) v128.store(to + m, f32x4.add(v128.load(to + m), v128.load(from + m)));
  }
}

/**
 * Once it is spread, a small area speaks for itself: what is around it, much
 * bigger, was heard through its thin lines (a face in a field turned green). From
 * `few` to `some` places more and more, from `many` to `lots` less and less.
 */
export function answer(whole: usize, cells: i32, area: usize, few: i32, some: i32, many: i32, lots: i32, mine: usize, kept: usize): void {
  for (let p: usize = 0, end = <usize>cells << 2; p < end; p += 4) {
    const a = load<i32>(area + p), its = a < 0 ? 0 : load<i32>(mine + (<usize>a << 2));
    if (!its) continue;
    const from = kept + <usize>(its - 1) * EACH, to = whole + (p >> 2) * EACH;
    const size = load<f32>(from + SIZE_AT);
    const much = within(size, <f32>few, <f32>some) * within(size, <f32>lots, <f32>many);
    const own = f32x4.splat(much / load<f32>(from + SURE_AT)), other = f32x4.splat((1 - much) / load<f32>(to + SURE_AT));
    for (let m: usize = 0; m <= SURE_AT; m += 16) v128.store(to + m, f32x4.add(f32x4.mul(own, v128.load(from + m)), f32x4.mul(other, v128.load(to + m))));
  }
}

/** Every ninth place that is not black: where it is (`looked`); of those that are not paper (`pale`: how near each hue is to white, 0 for those there are none of), the traits and how far from white they are. Tells how many there are: of the first ones, then (`many`) of the others. */
export function look(g: usize, ink: usize, w: i32, h: i32, whole: usize, pale: usize, looked: usize, traits: usize, weight: usize, many: usize): i32 {
  let n = 0, m: usize = 0;
  for (let y = 1; y < h; y += 3) for (let x = 1; x < w; x += 3) {
    const p = <usize>(y * w + x);
    if (load<f32>(g + (p << 2)) < 0.25 || load<f32>(ink + (p << 2)) > 0.1) continue;
    store<i32>(looked + (<usize>(n++) << 2), <i32>p);
    const o = whole + p * EACH;
    const one = f32x4.splat(1 / load<f32>(o + SURE_AT));
    let sum = f32x4.splat(0);
    for (let f: usize = 0; f < ALL_HUES; f += 16) sum = f32x4.add(sum, f32x4.mul(v128.load(pale + f), exp4(f32x4.mul(v128.load(o + f), one))));
    const white = total(sum);
    if (white > 0.95) continue;
    const a = v128.load(o + ALL_HUES), b = v128.load(o + ALL_HUES, 16);
    const long = f32x4.splat(1 / sqrt<f32>(total(f32x4.add(f32x4.mul(a, a), f32x4.mul(b, b))) + 1e-12));
    v128.store(traits + (m << 5), f32x4.mul(a, long));
    v128.store(traits + (m << 5), f32x4.mul(b, long), 16);
    store<f32>(weight + (m++ << 2), 1 - white);
  }
  store<i32>(many, <i32>m);
  return n;
}

/** How alike some traits and each kind of things are (`by`: for each trait, that of each kind): four vectors, at `out`. Tells which one is the most. */
// @ts-ignore: decorator
@inline function alike(traits: usize, by: usize, out: usize): i32 {
  let a = f32x4.splat(0), b = a, c = a, d = a;
  for (let k: usize = 0; k < TRAITS; k++) {
    const v = v128.load32_splat(traits + (k << 2)), q = by + (k << 6);
    a = f32x4.add(a, f32x4.mul(v, v128.load(q)));
    b = f32x4.add(b, f32x4.mul(v, v128.load(q, 16)));
    c = f32x4.add(c, f32x4.mul(v, v128.load(q, 32)));
    d = f32x4.add(d, f32x4.mul(v, v128.load(q, 48)));
  }
  v128.store(out, a); v128.store(out, b, 16); v128.store(out, c, 32); v128.store(out, d, 48);
  const top = f32x4.splat(most(f32x4.max(f32x4.max(a, b), f32x4.max(c, d))));
  const at = i32x4.bitmask(f32x4.eq(a, top)) | (i32x4.bitmask(f32x4.eq(b, top)) << 4) | (i32x4.bitmask(f32x4.eq(c, top)) << 8) | (i32x4.bitmask(f32x4.eq(d, top)) << 12);
  return ctz(at);
}

/** The traits of the kinds, trait by trait; those there are not are like nothing. */
export function turned(kinds: usize, count: i32, by: usize): void {
  for (let k: usize = 0; k < TRAITS; k++) for (let c: usize = 0; c < KINDS; c++)
    store<f32>(by + (k << 6) + (c << 2), <i32>c < count ? load<f32>(kinds + (c << 5) + (k << 2)) : 0);
}

/** The kinds of things a page shows: the traits of each one (length one), from those of `n` of its places, `weight` telling how much each counts. Tells how many there are. `room`: n + 400 numbers. */
export function kindsOf(traits: usize, weight: usize, n: i32, kinds: usize, room: usize): i32 {
  const sum = room, by = sum + KINDS * 32, like = by + 512, near = like + 64;
  const end = <usize>n << 2;
  for (let i: usize = 0; i < end; i += 4) store<f32>(near + i, -1);
  let count = 0;
  // The first ones: each the most unlike those before.
  for (; count < <i32>KINDS; count++) {
    let best = -1;
    let top: f32 = 1e-3;
    for (let i: usize = 0; i < end; i += 4) {
      const v = load<f32>(weight + i) * (count ? 1 - load<f32>(near + i) : 1);
      if (v > top) { best = <i32>i; top = v; }
    }
    if (best < 0) break;
    const a = v128.load(traits + (<usize>best << 3)), b = v128.load(traits + (<usize>best << 3), 16);
    v128.store(kinds + (<usize>count << 5), a);
    v128.store(kinds + (<usize>count << 5), b, 16);
    for (let i: usize = 0; i < end; i += 4) {
      const v = total(f32x4.add(f32x4.mul(a, v128.load(traits + (i << 3))), f32x4.mul(b, v128.load(traits + (i << 3), 16))));
      if (v > load<f32>(near + i)) store<f32>(near + i, v);
    }
  }
  if (!count) return 0;
  for (let turn = 0; turn < 8; turn++) {
    turned(kinds, count, by);
    memory.fill(sum, 0, KINDS * 32);
    for (let i: usize = 0; i < end; i += 4) {
      const t = traits + (i << 3);
      // (Were it like none, it would go with one there is not.)
      const s = sum + (<usize>min(count - 1, alike(t, by, like)) << 5);
      const v = v128.load32_splat(weight + i);
      v128.store(s, f32x4.add(v128.load(s), f32x4.mul(v, v128.load(t))));
      v128.store(s, f32x4.add(v128.load(s, 16), f32x4.mul(v, v128.load(t, 16))), 16);
    }
    for (let c: usize = 0; c < <usize>count; c++) {
      const a = v128.load(sum + (c << 5)), b = v128.load(sum + (c << 5), 16);
      const long = total(f32x4.add(f32x4.mul(a, a), f32x4.mul(b, b)));
      if (long <= 0) continue;
      const v = f32x4.splat(1 / sqrt<f32>(long));
      v128.store(kinds + (c << 5), f32x4.mul(a, v));
      v128.store(kinds + (c << 5), f32x4.mul(b, v), 16);
    }
  }
  turned(kinds, count, by);
  return count;
}

/** For each kind, how likely each hue is and how light it is, all its places together; `places`: how many they are. `by`: see `turned`. */
export function gather(n: i32, looked: usize, whole: usize, by: usize, sorts: i32, together: usize, tones: usize, places: usize): void {
  const like = by + 512;
  for (let i: usize = 0; i < <usize>n; i++) {
    const o = whole + <usize>load<i32>(looked + (i << 2)) * EACH;
    const c = <usize>min(sorts - 1, alike(o + ALL_HUES, by, like));
    const s: f32 = 1 / load<f32>(o + SURE_AT), one = f32x4.splat(s);
    store<f32>(places + (c << 2), load<f32>(places + (c << 2)) + 1);
    store<f32>(tones + (c << 2), load<f32>(tones + (c << 2)) + load<f32>(o + GREY_AT) * s);
    const t = together + c * ALL_HUES;
    for (let f: usize = 0; f < ALL_HUES; f += 16) v128.store(t + f, f32x4.add(v128.load(t + f), f32x4.mul(v128.load(o + f), one)));
  }
}

/**
 * The hue of something, from how likely each one is (`like`, the logarithms;
 * worked on in place) and the luck each one has there. First whether it has a
 * colour at all, then which one. `hues`: for each, how near white it is, how much
 * that of a skin, how bright, how light, how near white it is on a skin. Writes
 * the hue, whether there was a choice, then how bright and how light what could
 * be there is on the whole.
 */
export function draw(like: usize, luck: usize, tone: f32, hues: usize, rules: usize, out: usize): void {
  const pale = hues, skin = pale + ALL_HUES, bright = skin + ALL_HUES, light = bright + ALL_HUES, paper = light + ALL_HUES;
  const nothing = f32x4.splat(-Infinity), zero = f32x4.splat(0);
  let top = nothing;
  const body = f32x4.splat(rule(rules, Rule.BODY));
  for (let f: usize = 0; f < ALL_HUES; f += 16) {
    const v = f32x4.add(v128.load(like + f), f32x4.mul(body, v128.load(skin + f)));
    v128.store(like + f, v);
    top = f32x4.max(top, v);
  }
  top = f32x4.splat(most(top));
  let sum = zero, white = zero, clean = zero, flesh = zero, shine = zero, lit = zero;
  for (let f: usize = 0; f < ALL_HUES; f += 16) {
    const v = exp4(f32x4.sub(v128.load(like + f), top));
    sum = f32x4.add(sum, v);
    white = f32x4.add(white, f32x4.mul(v, v128.load(pale + f)));
    clean = f32x4.add(clean, f32x4.mul(v, v128.load(paper + f)));
    flesh = f32x4.add(flesh, f32x4.mul(v, v128.load(skin + f)));
    shine = f32x4.add(shine, f32x4.mul(v, v128.load(bright + f)));
    lit = f32x4.add(lit, f32x4.mul(v, v128.load(light + f)));
  }
  const one: f32 = 1 / total(sum);
  const some = rule(rules, Rule.WARM), warm = within(total(flesh) * one, some * 0.5, some), skins = f32x4.splat(warm);
  const asked = rule(rules, Rule.COLOURED) + (rule(rules, Rule.BLANK) - rule(rules, Rule.COLOURED)) * within(tone, 0.8, 0.95) - rule(rules, Rule.SOONER) * warm;
  const loses = f32x4.splat(rule(rules, Rule.LOSES) * within((total(white) * (1 - warm) + total(clean) * warm) * one, 1.1 - asked, 0.9 - asked));
  top = nothing;
  for (let f: usize = 0; f < ALL_HUES; f += 16) {
    const p = v128.load(pale + f), much = f32x4.add(p, f32x4.mul(skins, f32x4.sub(v128.load(paper + f), p)));
    const v = f32x4.sub(v128.load(like + f), f32x4.mul(loses, much));
    v128.store(like + f, v);
    top = f32x4.max(top, v);
  }
  const flesh1 = rule(rules, Rule.FLESH), certain = rule(rules, Rule.CERTAIN);
  const bare = within(total(flesh) * one, flesh1, flesh1 - 0.2);
  const free = f32x4.splat(bare * within(one, certain, certain - 0.3));
  const less = f32x4.splat(rule(rules, Rule.BARE) * bare), weight = f32x4.splat(rule(rules, Rule.SURE));
  const least = f32x4.splat(most(top) + rule(rules, Rule.LEAST));
  let others = 0;
  top = nothing;
  for (let f: usize = 0; f < ALL_HUES; f += 16) {
    const v = v128.load(like + f);
    const likely = f32x4.gt(v, least);
    others += popcnt(i32x4.bitmask(likely));
    const so = v128.bitselect(f32x4.add(f32x4.mul(weight, v), f32x4.mul(free, f32x4.sub(v128.load(luck + f), f32x4.mul(less, v128.load(skin + f))))), nothing, likely);
    v128.store(like + f, so);
    top = f32x4.max(top, so);
  }
  top = f32x4.splat(most(top));
  let hue: usize = 0;
  for (let f: usize = 0; f < ALL_HUES; f += 16) {
    const at = i32x4.bitmask(f32x4.eq(v128.load(like + f), top));
    if (at) { hue = (f >> 2) + ctz(at); break; }
  }
  store<i32>(out, <i32>hue);
  store<i32>(out, others > 1 ? 1 : 0, 4);
  store<f32>(out, rule(rules, Rule.LIVELY) * total(shine) * one, 8);
  store<f32>(out, total(lit) * one, 12);
}

/**
 * Where no line parts them, places next to each other have the same hue: one in
 * sixteen is worked out. For each place, which one that is (`as`); then those
 * that are, one after the other, and how many each stands for. Tells how many.
 */
export function parts(w: i32, h: i32, across: usize, down: usize, sure: usize, free: f32, as: usize, worked: usize, stands: usize): i32 {
  const line = <usize>w << 2;
  let n = 0;
  memory.fill(stands, 0, line * h);
  for (let y = 0, p: usize = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) {
    if (load<f32>(sure + p) == 0) continue;
    let from: usize = 0;
    let has = false;
    if (x & 3 && load<f32>(across + p - 4) > free) { from = p - 4; has = true; }
    else if (y & 3 && load<f32>(down + p - line) > free) { from = p - line; has = true; }
    let its = <i32>(p >> 2);
    if (has && load<f32>(sure + from) != 0) its = load<i32>(as + from);
    else store<i32>(worked + (<usize>(n++) << 2), its);
    store<i32>(as + p, its);
    store<i32>(stands + (<usize>its << 2), load<i32>(stands + (<usize>its << 2)) + 1);
  }
  return n;
}

/**
 * The hue of each of those places, as likelihood and the luck of what it is have
 * it. `tables`: for each kind, the luck of each hue, what having had it is worth,
 * how likely it is for all its places together. `none`: added to the hues there
 * are none of on the page. Writes how likely each hue is (`likes`), then what was
 * chosen (`chosen`: see `draw`; the second number: its kind, −1 where there was
 * no choice). `by`: see `turned`; `room`: 100 numbers.
 */
export function choose(n: i32, worked: usize, whole: usize, by: usize, sorts: i32, tables: usize, hues: usize, none: usize, rules: usize, likes: usize, chosen: usize, room: usize): void {
  const near = by + 512;
  const luck = room, truth = luck + ALL_HUES, its = truth + ALL_HUES;
  const table = KINDS * ALL_HUES;
  const zero = f32x4.splat(0);
  for (let i: usize = 0; i < <usize>n; i++) {
    const o = whole + <usize>load<i32>(worked + (i << 2)) * EACH;
    const v: f32 = 1 / load<f32>(o + SURE_AT);
    memory.fill(room, 0, 3 * ALL_HUES);
    let kind = -1;
    let alone: f32 = 1;
    if (sorts) {
      const a = v128.load(o + ALL_HUES), b = v128.load(o + ALL_HUES, 16);
      const long = f32x4.splat(1 / (rule(rules, Rule.CLOSE) * sqrt<f32>(total(f32x4.add(f32x4.mul(a, a), f32x4.mul(b, b))) + 1e-12)));
      kind = min(sorts - 1, alike(o + ALL_HUES, by, near));
      const top = v128.load32_splat(near + (<usize>kind << 2));
      let sum: f32 = 0;
      for (let c: usize = 0; c < <usize>sorts; c += 4) v128.store(near + (c << 2), exp4(f32x4.mul(f32x4.sub(v128.load(near + (c << 2)), top), long)));
      for (let c: usize = 0; c < <usize>sorts; c++) {
        const much = load<f32>(near + (c << 2));
        if (much < 0.02) continue;
        sum += much;
        const m = f32x4.splat(much), t = tables + c * ALL_HUES;
        for (let f: usize = 0; f < ALL_HUES; f += 16) {
          v128.store(luck + f, f32x4.add(v128.load(luck + f), f32x4.mul(m, v128.load(t + f))));
          v128.store(truth + f, f32x4.add(v128.load(truth + f), f32x4.mul(m, v128.load(t + table + f))));
          v128.store(its + f, f32x4.add(v128.load(its + f), f32x4.mul(m, v128.load(t + 2 * table + f))));
        }
      }
      const one = f32x4.splat(1 / sum);
      for (let f: usize = 0; f < 3 * ALL_HUES; f += 16) v128.store(room + f, f32x4.mul(v128.load(room + f), one));
      // (What is surely paper needs no help.)
      const white = f32x4.extract_lane(exp4(f32x4.splat(load<f32>(o) * v)), 0);
      alone = 1 - rule(rules, Rule.TOGETHER) * (1 - white);
    }
    const mine = likes + i * ALL_HUES, like = its;
    const a = f32x4.splat(v * alone), b = f32x4.splat(1 - alone);
    for (let f: usize = 0; f < ALL_HUES; f += 16) {
      const l = f32x4.add(f32x4.add(f32x4.add(f32x4.mul(v128.load(o + f), a), f32x4.mul(v128.load(its + f), b)), v128.load(truth + f)), v128.load(none + f));
      v128.store(mine + f, l);
      v128.store(like + f, l);
    }
    draw(like, luck, load<f32>(o + GREY_AT) * v, hues, rules, chosen + (i << 4));
    if (load<i32>(chosen + (i << 4), 4)) store<i32>(chosen + (i << 4), kind, 4);
    else store<i32>(chosen + (i << 4), -1, 4);
  }
}

/** The first place of the area one is in. */
// @ts-ignore: decorator
@inline function first(up: usize, p: usize): usize {
  let q = <usize>load<i32>(up + (p << 2));
  while (q != p) {
    const next = <usize>load<i32>(up + (q << 2));
    store<i32>(up + (p << 2), <i32>next);
    p = next;
    q = <usize>load<i32>(up + (p << 2));
  }
  return p;
}

/** What the lines close: for each place the number of the area it is in. Tells how many there are. */
export function areas(w: i32, h: i32, across: usize, down: usize, sure: usize, free: f32, up: usize): i32 {
  const line = <usize>w;
  for (let y = 0, p: usize = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
    const at = p << 2;
    store<i32>(up + at, <i32>p);
    if (load<f32>(sure + at) == 0) continue;
    if (x > 0 && load<f32>(sure + at - 4) != 0 && load<f32>(across + at - 4) > free) store<i32>(up + at, <i32>first(up, p - 1));
    if (y > 0 && load<f32>(sure + at - (line << 2)) != 0 && load<f32>(down + at - (line << 2)) > free) {
      const a = first(up, p), b = first(up, p - line);
      store<i32>(up + (max(a, b) << 2), <i32>min(a, b));
    }
  }
  // (Each area starts at the first of its places; what is black is in none.)
  let count = 0;
  for (let p: usize = 0, n = line * h; p < n; p++) {
    const at = up + (p << 2), its = <usize>load<i32>(at);
    if (its != p) store<i32>(at, load<i32>(up + (its << 2)));
    else store<i32>(at, load<f32>(sure + (p << 2)) != 0 ? count++ : -1);
  }
  return count;
}

/**
 * What the lines close is of the hue most of it has, but where that one is
 * unlikely; then the shade of each place: the mean of those of that hue, its
 * likeliest ones. `votes`: a number for each hue of each area (zeros); `shades`:
 * L, a, b, 1 for each; `first`: for each hue, where its shades start in `list`,
 * then where the last one's end; `amount`: how much each is of it;
 * `mean`: the mean shade of each hue, L, a, b, 1. `given`: for each kind, how many
 * of its places were given each hue by lot. `lab`: L, a, b, 1 for each place worked out.
 */
export function shade(
  n: i32, worked: usize, stands: usize, area: usize, count: i32, votes: usize, likes: usize, chosen: usize, said: usize,
  shades: usize, starts: usize, list: usize, amount: usize, mean: usize, rules: usize, given: usize, lab: usize,
): void {
  for (let i: usize = 0; i < <usize>n; i++) {
    const p = <usize>load<i32>(worked + (i << 2));
    const at = votes + <usize>load<i32>(area + (p << 2)) * ALL_HUES + (<usize>load<i32>(chosen + (i << 4)) << 2);
    store<i32>(at, load<i32>(at) + load<i32>(stands + (p << 2)));
  }
  // (The hue each area has the most of, in the place of its first number.)
  for (let a: usize = 0; a < <usize>count; a++) {
    const v = votes + a * ALL_HUES;
    let best: usize = 0;
    for (let f: usize = 4; f < ALL_HUES; f += 4) if (load<i32>(v + f) > load<i32>(v + best)) best = f;
    store<i32>(v, <i32>(best >> 2));
  }
  const yields = rule(rules, Rule.YIELDS), high = rule(rules, Rule.DEEP), left = rule(rules, Rule.LEFT), loudest = rule(rules, Rule.LOUD);
  for (let i: usize = 0; i < <usize>n; i++) {
    const p = <usize>load<i32>(worked + (i << 2));
    const mine = likes + i * ALL_HUES, its = chosen + (i << 4);
    let hue = <usize>load<i32>(its);
    const common = <usize>load<i32>(votes + <usize>load<i32>(area + (p << 2)) * ALL_HUES);
    if (load<f32>(mine + (common << 2)) > load<f32>(mine + (hue << 2)) + yields) hue = common;
    const kind = load<i32>(its, 4);
    if (kind >= 0) {
      const g = given + <usize>kind * ALL_HUES + (hue << 2);
      store<f32>(g, load<f32>(g) + 1);
    }
    // (A hue the network never thought of has its mean shade.)
    let sum = f32x4.mul(v128.load(mean + (hue << 4)), f32x4.splat(1e-5));
    const said1 = said + p * ((SHADES + TRAITS) << 2);
    for (let e = <usize>load<i32>(starts + (hue << 2)), end = <usize>load<i32>(starts + (hue << 2), 4); e < end; e++) {
      const k = <usize>load<i32>(list + (e << 2));
      const q = load<f32>(said1 + (k << 2)) * load<f32>(amount + (e << 2));
      // (The likeliest ones count the most.)
      sum = f32x4.add(sum, f32x4.mul(f32x4.splat(q * q), v128.load(shades + (k << 4))));
    }
    const mass = f32x4.extract_lane(sum, 3), a = f32x4.extract_lane(sum, 1), b = f32x4.extract_lane(sum, 2);
    const loud = sqrt<f32>(a * a + b * b) / mass;
    const firm = min<f32>(1, load<f32>(its, 8) / max<f32>(1e-9, loud));
    const deep = (f32x4.extract_lane(sum, 0) * firm) / mass + load<f32>(its, 12) * (1 - firm);
    const over = (firm * loud) / loudest;
    const quiet = firm / (mass * sqrt<f32>(1 + over * over));
    const to = lab + (p << 4);
    store<f32>(to, deep < high ? high - (high - deep) * left : deep);
    store<f32>(to, a * quiet, 4);
    store<f32>(to, b * quiet, 8);
    store<f32>(to, 1, 12);
  }
}

/**
 * Each place has the shade of the one worked out for it, as much as it is sure. A
 * cream or a yellow looks khaki in the shade: the darker the page (`g`), the more
 * it turns to orange (`turns`), and the more of a colour it is.
 */
export function lay(cells: i32, as: usize, sure: usize, g: usize, turns: f32, lab: usize): void {
  // (From the last one: each has its own only once no other needs it.)
  for (let p = cells - 1; p >= 0; p--) {
    const at = <usize>p << 2, s = load<f32>(sure + at), to = lab + (at << 2);
    if (s == 0) {
      v128.store(to, f32x4(1e-6, 0, 0, 1e-6));
      continue;
    }
    const v = v128.load(lab + (<usize>load<i32>(as + at) << 4));
    const a = f32x4.extract_lane(v, 1), b = f32x4.extract_lane(v, 2), yellow = b - 1.2 * abs(a);
    const turn: f32 = yellow > 0 ? min<f32>(0.6, (turns * (1 - load<f32>(g + at)) * yellow) / b) : 0;
    const more: f32 = 1 + turn;
    v128.store(to, f32x4.mul(f32x4(f32x4.extract_lane(v, 0), (a + turn * b) * more, (b - turn * a) * more, 1), f32x4.splat(s)));
  }
}

/** The colours of the places (`lab`, worked on) on the pixels of the page, as much as each is free of ink: `ink` that of the pixels, `less` that of the places. */
export function finer(lab: usize, less: usize, w: i32, h: i32, ink: usize, out: usize): void {
  const cw = <usize>w >> 1, cells = cw * (<usize>h >> 1);
  for (let p: usize = 0; p < cells; p++) {
    const v = v128.load(lab + (p << 4));
    v128.store(lab + (p << 4), f32x4.div(v, v128.shuffle<f32>(v, v, 3, 3, 3, 3)));
  }
  const least = f32x4.splat(1e-4), nine = f32x4.splat(-9);
  for (let y: usize = 0; y < <usize>h; y++) for (let x: usize = 0; x < <usize>w; x += 4) {
    const p = y * w + x, c = (y >> 1) * cw + (x >> 1);
    const l = v128.load64_zero(less + (c << 2));
    const clear = f32x4.max(least, exp4(f32x4.mul(nine, f32x4.add(v128.load(ink + (p << 2)), v128.shuffle<f32>(l, l, 0, 0, 1, 1)))));
    const a = v128.load(lab + (c << 4)), b = v128.load(lab + (c << 4), 16), o = out + (p << 4);
    v128.store(o, f32x4.mul(a, v128.shuffle<f32>(clear, clear, 0, 0, 0, 0)));
    v128.store(o, f32x4.mul(a, v128.shuffle<f32>(clear, clear, 1, 1, 1, 1)), 16);
    v128.store(o, f32x4.mul(b, v128.shuffle<f32>(clear, clear, 2, 2, 2, 2)), 32);
    v128.store(o, f32x4.mul(b, v128.shuffle<f32>(clear, clear, 3, 3, 3, 3)), 48);
  }
}

// @ts-ignore: decorator
@inline function cube(v: v128): v128 {
  return f32x4.mul(f32x4.mul(v, v), v);
}
// @ts-ignore: decorator
@inline function times3(m: usize, a: v128, b: v128, c: v128): v128 {
  return f32x4.add(f32x4.add(f32x4.mul(v128.load32_splat(m), a), f32x4.mul(v128.load32_splat(m, 4), b)), f32x4.mul(v128.load32_splat(m, 8), c));
}
// @ts-ignore: decorator
@inline function pixel(tables: usize, r: i32, g: i32, b: i32): u32 {
  return <u32>load<u8>(tables + <usize>r) | (<u32>load<u8>(tables + <usize>g) << 8) | (<u32>load<u8>(tables + <usize>b) << 16) | 0xff000000;
}

/** L, a, b, how much (`v`) → RGBA. `tables`: OKLab → cones, cones → light (nine numbers each), then the byte of each light, 0…4096. */
export function toRgb(v: usize, n: i32, tables: usize, out: usize): void {
  const bytes = tables + 72, light = tables + 36;
  const most4 = f32x4.splat(4096), zero = f32x4.splat(0), half = f32x4.splat(0.5);
  for (let p: usize = 0; p < <usize>n; p += 4) {
    const i = v + (p << 4);
    const p0 = v128.load(i), p1 = v128.load(i, 16), p2 = v128.load(i, 32), p3 = v128.load(i, 48);
    const x = v128.shuffle<f32>(p0, p1, 0, 4, 1, 5), y = v128.shuffle<f32>(p2, p3, 0, 4, 1, 5), z = v128.shuffle<f32>(p0, p1, 2, 6, 3, 7), t = v128.shuffle<f32>(p2, p3, 2, 6, 3, 7);
    const one = f32x4.div(f32x4.splat(1), v128.shuffle<f32>(z, t, 2, 3, 6, 7));
    const L = f32x4.mul(v128.shuffle<f32>(x, y, 0, 1, 4, 5), one), a = f32x4.mul(v128.shuffle<f32>(x, y, 2, 3, 6, 7), one), b = f32x4.mul(v128.shuffle<f32>(z, t, 0, 1, 4, 5), one);
    const l = cube(times3(tables, L, a, b)), m = cube(times3(tables + 12, L, a, b)), s = cube(times3(tables + 24, L, a, b));
    const r = i32x4.trunc_sat_f32x4_s(f32x4.add(f32x4.max(zero, f32x4.min(most4, f32x4.mul(times3(light, l, m, s), most4))), half));
    const g = i32x4.trunc_sat_f32x4_s(f32x4.add(f32x4.max(zero, f32x4.min(most4, f32x4.mul(times3(light + 12, l, m, s), most4))), half));
    const e = i32x4.trunc_sat_f32x4_s(f32x4.add(f32x4.max(zero, f32x4.min(most4, f32x4.mul(times3(light + 24, l, m, s), most4))), half));
    const o = out + (p << 2);
    store<u32>(o, pixel(bytes, i32x4.extract_lane(r, 0), i32x4.extract_lane(g, 0), i32x4.extract_lane(e, 0)));
    store<u32>(o, pixel(bytes, i32x4.extract_lane(r, 1), i32x4.extract_lane(g, 1), i32x4.extract_lane(e, 1)), 4);
    store<u32>(o, pixel(bytes, i32x4.extract_lane(r, 2), i32x4.extract_lane(g, 2), i32x4.extract_lane(e, 2)), 8);
    store<u32>(o, pixel(bytes, i32x4.extract_lane(r, 3), i32x4.extract_lane(g, 3), i32x4.extract_lane(e, 3)), 12);
  }
}
