// The heavy loops of the painter (src/lib/tint.ts tells what they are for), four
// numbers at a time. They work in the memory of the network, on what it said of a
// page. A place is a square of two pixels by two; maps are f32, channels last, the
// width of a page a multiple of eight. The rules (`Rule`) are those of tint.ts.

/** As in src/lib/smallnets.ts and tinthues.ts. */
const SHADES: usize = 96;
const TRAITS: usize = 8;
const LINKS: usize = 8;
const HUES: usize = 28;
/** What the network says of each place: its shades, its traits, its links. */
const SAID: usize = (SHADES + TRAITS + LINKS) << 2;
const LINKS_AT: usize = (SHADES + TRAITS) << 2;
/** What is known of each thing: its hues, its traits, its grey, how sure all that is, how many places it has, a zero. */
const EACH: usize = 40 * 4;
const GREY_AT: usize = 36 * 4;
const SURE_AT: usize = 37 * 4;
const SIZE_AT: usize = 38 * 4;
const ALL_HUES: usize = HUES * 4;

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

/** The first piece of the ones it was put together with. */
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

/** What the network said of the links, as numbers from −1 (two things) to 1 (one). */
export function links(said: usize, cells: i32): void {
  const one = f32x4.splat(1), two = f32x4.splat(2);
  for (let i = said + LINKS_AT, end = i + <usize>cells * SAID; i < end; i += SAID) {
    v128.store(i, f32x4.sub(f32x4.div(two, f32x4.add(one, exp4(f32x4.neg(v128.load(i))))), one));
    v128.store(i, f32x4.sub(f32x4.div(two, f32x4.add(one, exp4(f32x4.neg(v128.load(i, 16))))), one), 16);
  }
}

/**
 * The pieces a page is made of: places next to each other that no line parts
 * (`across`, `down` above `free`) and that are surely of one thing (their link above
 * `tie`). For each place the number of its piece in `up`, −1 for what is black.
 * Tells how many there are.
 */
export function pieces(said: usize, w: i32, h: i32, across: usize, down: usize, sure: usize, free: f32, tie: f32, up: usize): i32 {
  const line = <usize>w << 2, row = <usize>w * SAID;
  let i = said + LINKS_AT;
  for (let y = 0, p: usize = 0; y < h; y++) for (let x = 0; x < w; x++, p++, i += SAID) {
    const at = p << 2;
    store<i32>(up + at, <i32>p);
    if (load<f32>(sure + at) == 0) continue;
    if (x > 0 && load<f32>(sure + at - 4) != 0 && load<f32>(across + at - 4) > free && load<f32>(i - SAID) > tie) store<i32>(up + at, <i32>first(up, p - 1));
    if (y > 0 && load<f32>(sure + at - line) != 0 && load<f32>(down + at - line) > free && load<f32>(i - row, 4) > tie) {
      const a = first(up, p), b = first(up, p - <usize>w);
      store<i32>(up + (max(a, b) << 2), <i32>min(a, b));
    }
  }
  // (Each piece starts at the first of its places.)
  let count = 0;
  for (let p: usize = 0, n = <usize>w * h; p < n; p++) {
    const at = up + (p << 2), its = <usize>load<i32>(at);
    if (its != p) store<i32>(at, load<i32>(up + (its << 2)));
    else store<i32>(at, load<f32>(sure + (p << 2)) != 0 ? count++ : -1);
  }
  return count;
}

/** Where what is known of two pieces stands in a table: which they are, the sum of what their links say, how many of them do. 0: no room left. */
// @ts-ignore: decorator
@inline function slot(table: usize, mask: i32, a: i32, b: i32): usize {
  let i = (a * 73856093) ^ (b * 19349663);
  i ^= i >>> 13;
  for (let tries = 0; tries < 64; tries++, i++) {
    const at = table + (<usize>(i & mask) << 4);
    if (load<f32>(at, 12) == 0) {
      store<i32>(at, a);
      store<i32>(at, b, 4);
      return at;
    }
    if (load<i32>(at) == a && load<i32>(at, 4) == b) return at;
  }
  return 0;
}

// @ts-ignore: decorator
@inline function add(table: usize, mask: i32, a: i32, b: i32, sum: f32, many: f32): void {
  const at = slot(table, mask, min(a, b), max(a, b));
  if (!at) return;
  store<f32>(at, load<f32>(at, 8) + sum, 8);
  store<f32>(at, load<f32>(at, 12) + many, 12);
}

/** The entries of a table one after the other. Tells how many there are. */
function listed(table: usize, mask: i32, list: usize): i32 {
  let n = 0;
  for (let at = table, end = table + (<usize>(mask + 1) << 4); at < end; at += 16)
    if (load<f32>(at, 12) != 0) v128.store(list + (<usize>(n++) << 4), v128.load(at));
  return n;
}

/** What the links of places in two pieces say of these, each link at `ways`: rows, columns (table: `mask` + 1 entries of 16 bytes). */
export function between(said: usize, w: i32, h: i32, up: usize, ways: usize, table: usize, mask: i32): void {
  memory.fill(table, 0, <usize>(mask + 1) << 4);
  let i = said + LINKS_AT;
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++, i += SAID) {
    const a = load<i32>(up + (<usize>p << 2));
    if (a < 0) continue;
    for (let k: usize = 0; k < LINKS; k++) {
      const dy = load<i32>(ways + (k << 3)), dx = load<i32>(ways + (k << 3), 4);
      if (y + dy >= h || x + dx >= w || x + dx < 0) continue;
      const b = load<i32>(up + (<usize>(p + dy * w + dx) << 2));
      if (b >= 0 && b != a) add(table, mask, a, b, load<f32>(i + (k << 2)), 1);
    }
  }
}

/** What links say, on the whole, from −1 to 1; the surer they are the more it counts: none of what things are like is worth a clear no. */
// @ts-ignore: decorator
@inline function surely(links: f32): f32 {
  const m = max<f32>(-0.98, min<f32>(0.98, links));
  return 0.5 * f32x4.extract_lane(log4(f32x4.splat((1 + m) / (1 - m))), 0);
}

/** What each of `count` pieces is like: the traits of its places (each of length one), as much as each is `sure`, one after the other in `gist` (eight numbers for each). */
export function gists(said: usize, cells: i32, up: usize, sure: usize, count: i32, gist: usize): void {
  memory.fill(gist, 0, <usize>count << 5);
  let i = said + SHADES * 4;
  for (let p: usize = 0; p < <usize>cells; p++, i += SAID) {
    const its = load<i32>(up + (p << 2));
    if (its < 0) continue;
    const a = v128.load(i), b = v128.load(i, 16), to = gist + (<usize>its << 5);
    const k = f32x4.splat(load<f32>(sure + (p << 2)) / sqrt<f32>(total(f32x4.add(f32x4.mul(a, a), f32x4.mul(b, b))) + 1e-12));
    v128.store(to, f32x4.add(v128.load(to), f32x4.mul(a, k)));
    v128.store(to, f32x4.add(v128.load(to, 16), f32x4.mul(b, k)), 16);
  }
}

/**
 * The pieces that are of one thing are put together, the surest ones first, in so
 * many `turns`: each with the one it is the most of a kind with, as long as what their
 * links say on the whole is above `needs`; a piece of less than `few` places then
 * goes with the one it is the nearest to. `one`: for each piece, which it goes
 * with; `best`: two numbers for each; `list`: as much room as the table;
 * `size`: how many places each has. In `up` each place then has the number of its
 * thing. Tells how many there are.
 */
export function bind(table: usize, mask: i32, list: usize, count: i32, needs: f32, turns: i32, few: i32, one: usize, best: usize, size: usize, up: usize, cells: i32, gist: usize, unit: usize, heed: f32, reach: f32): i32 {
  const all = <usize>count << 2, end = <usize>cells << 2;
  for (let r: usize = 0; r < <usize>count; r++) store<i32>(one + (r << 2), <i32>r);
  memory.fill(size, 0, all);
  for (let p: usize = 0; p < end; p += 4) {
    const a = load<i32>(up + p);
    if (a >= 0) store<i32>(size + (<usize>a << 2), load<i32>(size + (<usize>a << 2)) + 1);
  }
  let n = listed(table, mask, list);
  // (Less and less is asked each time: those most surely of one thing are so before the others are looked at.)
  const most: f32 = 1 + heed * reach;
  for (let turn = 1, asked: f32 = 1; turn <= turns; turn++) {
    asked = most - (<f32>min(turn, turns - 1) * (most - needs)) / <f32>(turns - 1);
    for (let r: usize = 0; r < all; r += 4) {
      store<f32>(best + (r << 1), asked);
      store<i32>(best + (r << 1), -1, 4);
    }
    for (let r: usize = 0; r < <usize>count; r++) {
      if (<usize>load<i32>(one + (r << 2)) != r) continue;
      const g = gist + (r << 5), a = v128.load(g), b = v128.load(g, 16), k = f32x4.splat(1 / sqrt<f32>(total(f32x4.add(f32x4.mul(a, a), f32x4.mul(b, b))) + 1e-12));
      v128.store(unit + (r << 5), f32x4.mul(a, k));
      v128.store(unit + (r << 5), f32x4.mul(b, k), 16);
    }
    for (let e = 0; e < n; e++) {
      const at = list + (<usize>e << 4), a = load<i32>(at), b = load<i32>(at, 4), u = unit + (<usize>a << 5), v = unit + (<usize>b << 5);
      const x = f32x4.sub(v128.load(u), v128.load(v)), y = f32x4.sub(v128.load(u, 16), v128.load(v, 16));
      const much: f32 = surely(load<f32>(at, 8) / load<f32>(at, 12)) + heed * (reach - sqrt<f32>(total(f32x4.add(f32x4.mul(x, x), f32x4.mul(y, y)))));
      const i = best + (<usize>a << 3), j = best + (<usize>b << 3);
      if (much > load<f32>(i)) { store<f32>(i, much); store<i32>(i, b, 4); }
      if (much > load<f32>(j)) { store<f32>(j, much); store<i32>(j, a, 4); }
    }
    let found = 0;
    for (let r: usize = 0; r < <usize>count; r++) {
      const to = load<i32>(best + (r << 3), 4);
      if (to < 0) continue;
      const a = first(one, r), b = first(one, <usize>to);
      if (a == b) continue;
      const low = min(a, b), high = max(a, b);
      store<i32>(one + (high << 2), <i32>low);
      store<i32>(size + (low << 2), load<i32>(size + (low << 2)) + load<i32>(size + (high << 2)));
      const x = gist + (low << 5), y = gist + (high << 5);
      v128.store(x, f32x4.add(v128.load(x), v128.load(y)));
      v128.store(x, f32x4.add(v128.load(x, 16), v128.load(y, 16)), 16);
      found++;
    }
    if (!found) continue;
    while (mask > 1023 && n * 4 < mask) mask >>= 1;
    memory.fill(table, 0, <usize>(mask + 1) << 4);
    for (let e = 0; e < n; e++) {
      const at = list + (<usize>e << 4), a = <i32>first(one, <usize>load<i32>(at)), b = <i32>first(one, <usize>load<i32>(at, 4));
      if (a != b) add(table, mask, a, b, load<f32>(at, 8), load<f32>(at, 12));
    }
    n = listed(table, mask, list);
  }
  // Those too small to be anything by themselves.
  for (let r: usize = 0; r < all; r += 4) {
    store<f32>(best + (r << 1), -2);
    store<i32>(best + (r << 1), -1, 4);
  }
  for (let e = 0; e < n; e++) {
    const at = list + (<usize>e << 4), much = load<f32>(at, 8) / load<f32>(at, 12), a = load<i32>(at), b = load<i32>(at, 4);
    const i = best + (<usize>a << 3), j = best + (<usize>b << 3);
    if (much > load<f32>(i)) { store<f32>(i, much); store<i32>(i, b, 4); }
    if (much > load<f32>(j)) { store<f32>(j, much); store<i32>(j, a, 4); }
  }
  for (let r: usize = 0; r < <usize>count; r++) {
    const to = load<i32>(best + (r << 3), 4);
    if (to < 0 || load<i32>(size + (r << 2)) >= few) continue;
    const a = first(one, r), b = first(one, <usize>to);
    if (a != b) store<i32>(one + (max(a, b) << 2), <i32>min(a, b));
  }
  // Their numbers, one after the other.
  let many = 0;
  for (let r: usize = 0; r < <usize>count; r++) {
    const its = first(one, r);
    store<i32>(best + (r << 2), its == r ? many++ : load<i32>(best + (its << 2)));
  }
  for (let p: usize = 0; p < end; p += 4) {
    const a = load<i32>(up + p);
    if (a >= 0) store<i32>(up + p, load<i32>(best + (<usize>a << 2)));
  }
  return many;
}

// @ts-ignore: decorator
@inline function more(to: usize, hue: usize, v: f32): void {
  const at = to + (<usize>load<u8>(hue) << 2);
  store<f32>(at, load<f32>(at) + v);
}

/**
 * How likely each shade is, then each hue, from what the network said (`said`,
 * where the likelihood of the shades, up to a factor, takes the place of what it
 * said of them). For each thing (`up`: the one each place is of), `things` (zeros):
 * the logarithm of each hue, its traits (length one), its grey, all of them as much
 * as each place is sure, then how much that is, how many places.
 * `one`, `other`: the two hues each shade is the most of; `much`: how much it is of
 * the first one. `share`: how much of the page each hue takes.
 */
export function weigh(said: usize, cells: i32, up: usize, g: usize, sure: usize, one: usize, other: usize, much: usize, doubt: f32, things: usize, share: usize, room: usize): void {
  const zero = f32x4.splat(0), faint = f32x4.splat(7), least = f32x4.splat(doubt), never = log4(least);
  for (let p: usize = 0; p < <usize>cells; p++) {
    const its = load<i32>(up + (p << 2));
    if (its < 0) continue;
    const o = room, to = things + <usize>its * EACH;
    const i = said + p * SAID;
    const s = load<f32>(sure + (p << 2));
    memory.fill(o, 0, ALL_HUES);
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
    const all = f32x4.splat(1 / total(sum)), its1 = f32x4.splat(s);
    for (let f: usize = 0; f < ALL_HUES; f += 16) {
      const v = f32x4.mul(v128.load(o + f), all);
      v128.store(share + f, f32x4.add(v128.load(share + f), f32x4.mul(v, its1)));
      v128.store(to + f, f32x4.add(v128.load(to + f), f32x4.mul(v128.any_true(f32x4.gt(v, least)) ? log4(f32x4.pmax(v, least)) : never, its1)));
    }
    const a = v128.load(i + SHADES * 4), b = v128.load(i + SHADES * 4, 16);
    const long = f32x4.splat(s / sqrt<f32>(total(f32x4.add(f32x4.mul(a, a), f32x4.mul(b, b))) + 1e-12));
    v128.store(to + ALL_HUES, f32x4.add(v128.load(to + ALL_HUES), f32x4.mul(a, long)));
    v128.store(to + ALL_HUES, f32x4.add(v128.load(to + ALL_HUES, 16), f32x4.mul(b, long)), 16);
    store<f32>(to + GREY_AT, load<f32>(to + GREY_AT) + load<f32>(g + (p << 2)) * s);
    store<f32>(to + SURE_AT, load<f32>(to + SURE_AT) + s);
    store<f32>(to + SIZE_AT, load<f32>(to + SIZE_AT) + 1);
  }
}

/**
 * The shade of each place: the mean of those of the hue of its thing, its
 * likeliest ones, then as much of that of the whole thing as `steady`.
 * `chosen`, four numbers for each thing: its hue, how bright and how light it may
 * be, a zero; `shades`: L, a, b, 1 for each; `first`: for each hue, where its shades
 * start in `list`, then where the last one's end; `amount`: how much each is of it;
 * `mean`: the mean shade of each hue, L, a, b, 1; `whole`: four numbers for each
 * thing, zeros, or its shade when it has one whatever the network said (its hue is
 * then −1). `lab`: L, a, b, 1 for each place.
 */
export function shade(
  cells: i32, up: usize, count: i32, chosen: usize, said: usize, sure: usize, shades: usize, starts: usize, list: usize, amount: usize, mean: usize,
  steady: f32, high: f32, left: f32, loudest: f32, whole: usize, lab: usize,
): void {
  for (let p: usize = 0; p < <usize>cells; p++) {
    const its = load<i32>(up + (p << 2));
    if (its < 0 || load<i32>(chosen + (<usize>its << 4)) < 0) continue;
    const hue = <usize>load<i32>(chosen + (<usize>its << 4)), said1 = said + p * SAID;
    // (A hue the network never thought of has its mean shade.)
    let sum = f32x4.mul(v128.load(mean + (hue << 4)), f32x4.splat(1e-5));
    for (let e = <usize>load<i32>(starts + (hue << 2)), end = <usize>load<i32>(starts + (hue << 2), 4); e < end; e++) {
      const k = <usize>load<i32>(list + (e << 2));
      const q = load<f32>(said1 + (k << 2)) * load<f32>(amount + (e << 2));
      // (The likeliest ones count the most.)
      sum = f32x4.add(sum, f32x4.mul(f32x4.splat(q * q), v128.load(shades + (k << 4))));
    }
    const v = f32x4.div(sum, v128.shuffle<f32>(sum, sum, 3, 3, 3, 3)), to = whole + (<usize>its << 4);
    v128.store(lab + (p << 4), v);
    v128.store(to, f32x4.add(v128.load(to), f32x4.mul(v, v128.load32_splat(sure + (p << 2)))));
  }
  const own = f32x4.splat(1 - steady), all = f32x4.splat(steady);
  for (let p: usize = 0; p < <usize>cells; p++) {
    const its = load<i32>(up + (p << 2)), to = lab + (p << 4);
    if (its < 0) {
      v128.store(to, f32x4(1, 0, 0, 1));
      continue;
    }
    const w = v128.load(whole + (<usize>its << 4)), c = chosen + (<usize>its << 4);
    const v = load<i32>(c) < 0 ? w : f32x4.add(f32x4.mul(own, v128.load(to)), f32x4.mul(all, f32x4.div(w, v128.shuffle<f32>(w, w, 3, 3, 3, 3))));
    const a = f32x4.extract_lane(v, 1), b = f32x4.extract_lane(v, 2);
    const loud = sqrt<f32>(a * a + b * b);
    const firm = min<f32>(1, load<f32>(c, 4) / max<f32>(1e-9, loud));
    const deep = f32x4.extract_lane(v, 0) * firm + load<f32>(c, 8) * (1 - firm);
    const over = (firm * loud) / loudest;
    const quiet = firm / sqrt<f32>(1 + over * over);
    v128.store(to, f32x4(deep < high ? high - (high - deep) * left : deep, a * quiet, b * quiet, 1));
  }
}

/**
 * Each place has its shade as much as it is sure of it. A cream or a yellow looks
 * khaki in the shade: the darker the page (`g`), the more it turns to orange
 * (`turns`), and the more of a colour it is. All the greys lean a little to `sa`, `sb`.
 */
export function lay(cells: i32, sure: usize, g: usize, turns: f32, sa: f32, sb: f32, lab: usize): void {
  for (let p = 0; p < cells; p++) {
    const at = <usize>p << 2, s = load<f32>(sure + at), to = lab + (at << 2);
    if (s == 0) {
      v128.store(to, f32x4(1e-6, 0, 0, 1e-6));
      continue;
    }
    const v = v128.load(to);
    const a = f32x4.extract_lane(v, 1), b = f32x4.extract_lane(v, 2), yellow = b - 1.2 * abs(a);
    const turn: f32 = yellow > 0 ? min<f32>(0.6, (turns * (1 - load<f32>(g + at)) * yellow) / b) : 0;
    const more: f32 = 1 + turn;
    const dark: f32 = 1 - load<f32>(g + at);
    v128.store(to, f32x4.mul(f32x4(f32x4.extract_lane(v, 0), (a + turn * b) * more + dark * sa, (b - turn * a) * more + dark * sb, 1), f32x4.splat(s)));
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
