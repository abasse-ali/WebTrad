// The operations of the small networks (see src/lib/smallnets.ts), four numbers at a
// time. Maps are f32, channels last, rows `…Row` bytes apart.

/** `n` taps (byte offsets in `taps`) on `ic` channels → `oc` channels (a multiple of 8). `add`: on top of what `dst` holds. */
export function conv(
  src: usize, step: usize, down: usize, taps: usize, n: i32, ic: i32,
  dst: usize, dstRow: usize, oc: i32, w: i32, h: i32,
  weights: usize, bias: usize, add: i32, relu: i32,
): void {
  const zero = f32x4.splat(0);
  const px = <usize>oc << 2;
  const block = (<usize>n * <usize>ic) << 5;
  for (let y = 0; y < h; y++) {
    for (let b = 0; b < oc; b += 8) {
      const kernel = weights + (<usize>(b >> 3)) * block;
      const b0 = v128.load(bias + (<usize>b << 2));
      const b1 = v128.load(bias + (<usize>b << 2), 16);
      let p = src + <usize>y * down;
      let d = dst + <usize>y * dstRow + (<usize>b << 2);
      let x = 0;
      for (; x + 4 <= w; x += 4) {
        let a0 = b0, a1 = b1, c0 = b0, c1 = b1, e0 = b0, e1 = b1, g0 = b0, g1 = b1;
        let k = kernel;
        for (let t = 0; t < n; t++) {
          let q0 = p + <usize>load<i32>(taps + (<usize>t << 2));
          let q1 = q0 + step, q2 = q1 + step, q3 = q2 + step;
          const end = q0 + (<usize>ic << 2);
          while (q0 < end) {
            const w0 = v128.load(k), w1 = v128.load(k, 16);
            let v = v128.load32_splat(q0);
            a0 = f32x4.add(a0, f32x4.mul(v, w0)); a1 = f32x4.add(a1, f32x4.mul(v, w1));
            v = v128.load32_splat(q1);
            c0 = f32x4.add(c0, f32x4.mul(v, w0)); c1 = f32x4.add(c1, f32x4.mul(v, w1));
            v = v128.load32_splat(q2);
            e0 = f32x4.add(e0, f32x4.mul(v, w0)); e1 = f32x4.add(e1, f32x4.mul(v, w1));
            v = v128.load32_splat(q3);
            g0 = f32x4.add(g0, f32x4.mul(v, w0)); g1 = f32x4.add(g1, f32x4.mul(v, w1));
            k += 32; q0 += 4; q1 += 4; q2 += 4; q3 += 4;
          }
        }
        const d1 = d + px, d2 = d1 + px, d3 = d2 + px;
        if (add) {
          a0 = f32x4.add(a0, v128.load(d)); a1 = f32x4.add(a1, v128.load(d, 16));
          c0 = f32x4.add(c0, v128.load(d1)); c1 = f32x4.add(c1, v128.load(d1, 16));
          e0 = f32x4.add(e0, v128.load(d2)); e1 = f32x4.add(e1, v128.load(d2, 16));
          g0 = f32x4.add(g0, v128.load(d3)); g1 = f32x4.add(g1, v128.load(d3, 16));
        }
        if (relu) {
          a0 = f32x4.max(a0, zero); a1 = f32x4.max(a1, zero); c0 = f32x4.max(c0, zero); c1 = f32x4.max(c1, zero);
          e0 = f32x4.max(e0, zero); e1 = f32x4.max(e1, zero); g0 = f32x4.max(g0, zero); g1 = f32x4.max(g1, zero);
        }
        v128.store(d, a0); v128.store(d, a1, 16); v128.store(d1, c0); v128.store(d1, c1, 16);
        v128.store(d2, e0); v128.store(d2, e1, 16); v128.store(d3, g0); v128.store(d3, g1, 16);
        d = d3 + px;
        p += step << 2;
      }
      for (; x < w; x++) {
        let a0 = b0, a1 = b1;
        let k = kernel;
        for (let t = 0; t < n; t++) {
          let q0 = p + <usize>load<i32>(taps + (<usize>t << 2));
          const end = q0 + (<usize>ic << 2);
          while (q0 < end) {
            const v = v128.load32_splat(q0);
            a0 = f32x4.add(a0, f32x4.mul(v, v128.load(k))); a1 = f32x4.add(a1, f32x4.mul(v, v128.load(k, 16)));
            k += 32; q0 += 4;
          }
        }
        if (add) { a0 = f32x4.add(a0, v128.load(d)); a1 = f32x4.add(a1, v128.load(d, 16)); }
        if (relu) { a0 = f32x4.max(a0, zero); a1 = f32x4.max(a1, zero); }
        v128.store(d, a0); v128.store(d, a1, 16);
        d += px;
        p += step;
      }
    }
  }
}

/** Adds a map of `w`×`h` places, each of them twice as wide and tall, to `dst` (`c` channels). */
export function spread(src: usize, srcRow: usize, dst: usize, dstRow: usize, c: i32, w: i32, h: i32): void {
  const px = <usize>c << 2;
  for (let y = 0; y < h * 2; y++) {
    let p = src + <usize>(y >> 1) * srcRow;
    let d = dst + <usize>y * dstRow;
    for (let x = 0; x < w; x++) {
      const end = p + px;
      while (p < end) {
        const v = v128.load(p);
        v128.store(d, f32x4.add(v128.load(d), v));
        v128.store(d + px, f32x4.add(v128.load(d + px), v));
        p += 16; d += 16;
      }
      d += px;
    }
  }
}

/** Squares worked on together; bytes left between the sums of a batch, for them not to drive each other out of the cache. */
const BATCH: i32 = 32;
const GAP: usize = 320;

/** How many bytes `squares` works in. */
export function roomFor(ic: i32, oc: i32): i32 {
  return 36 * (ic * oc * 4 + <i32>GAP + BATCH * (ic + oc) * 4 + 2 * <i32>GAP) + 36 * ic * 4 + 16 * oc * 4 + max(ic, oc) * 4 + 36 * 16;
}

/**
 * What `conv` does with nine taps next to each other, one place after the other, four times fewer products being needed:
 * a square of four places by four sees six by six; 36 sums of what it sees are each given one product, then put together
 * (Winograd: Lavin & Gray, Fast Algorithms for Convolutional Neural Networks). `src` has a place of zeros all around, `room` is
 * what it works in (see `roomFor`).
 */
export function squares(
  src: usize, srcRow: usize, ic: i32,
  dst: usize, dstRow: usize, oc: i32, w: i32, h: i32,
  weights: usize, bias: usize, add: i32, relu: i32, room: usize,
): void {
  const zero = f32x4.splat(0), two = f32x4.splat(2), four = f32x4.splat(4), five = f32x4.splat(5), eight = f32x4.splat(8);
  const px = <usize>ic << 2, dpx = <usize>oc << 2;
  const kernels = room, eachKernel = <usize>ic * dpx + GAP;
  const seen = kernels + 36 * eachKernel, eachSeen = <usize>BATCH * px + GAP;
  const made = seen + 36 * eachSeen, eachMade = <usize>BATCH * dpx + GAP;
  const edge = made + 36 * eachMade, held = edge + 36 * px, none = held + 16 * dpx, work = none + max(px, dpx);
  memory.fill(none, 0, max(px, dpx));

  // The weights: each kernel of nine makes 36 numbers.
  const tap = <usize>ic << 5;
  const third = f32x4.splat(-1.0 / 6.0), quarter = f32x4.splat(0.25), sixth = f32x4.splat(1.0 / 6.0), twelfth = f32x4.splat(1.0 / 12.0), tiny = f32x4.splat(1.0 / 24.0);
  for (let b = 0; b < oc; b += 8)
    for (let i = 0; i < ic * 2; i++) {
      const k = weights + <usize>(b >> 3) * 9 * tap + (<usize>i << 4);
      const o = kernels + <usize>(b >> 3) * tap + (<usize>i << 4);
      for (let c: usize = 0; c < 3; c++) {
        const q = k + c * tap;
        const g0 = v128.load(q), g1 = v128.load(q + 3 * tap), g2 = v128.load(q + 6 * tap);
        const s = f32x4.mul(f32x4.add(g0, g2), third), u = f32x4.mul(g1, third);
        const v = f32x4.add(f32x4.mul(g0, tiny), f32x4.mul(g2, sixth)), x = f32x4.mul(g1, twelfth);
        const t = work + (c << 4);
        v128.store(t, f32x4.mul(g0, quarter));
        v128.store(t, f32x4.add(s, u), 48);
        v128.store(t, f32x4.sub(s, u), 96);
        v128.store(t, f32x4.add(v, x), 144);
        v128.store(t, f32x4.sub(v, x), 192);
        v128.store(t, g2, 240);
      }
      for (let r: usize = 0; r < 6; r++) {
        const t = work + r * 48;
        const g0 = v128.load(t), g1 = v128.load(t, 16), g2 = v128.load(t, 32);
        const s = f32x4.mul(f32x4.add(g0, g2), third), u = f32x4.mul(g1, third);
        const v = f32x4.add(f32x4.mul(g0, tiny), f32x4.mul(g2, sixth)), x = f32x4.mul(g1, twelfth);
        const d = o + r * 6 * eachKernel;
        v128.store(d, f32x4.mul(g0, quarter));
        v128.store(d + eachKernel, f32x4.add(s, u));
        v128.store(d + 2 * eachKernel, f32x4.sub(s, u));
        v128.store(d + 3 * eachKernel, f32x4.add(v, x));
        v128.store(d + 4 * eachKernel, f32x4.sub(v, x));
        v128.store(d + 5 * eachKernel, g2);
      }
    }

  const across = (w + 3) >> 2, all = across * ((h + 3) >> 2);
  for (let first = 0; first < all; first += BATCH) {
    const n = min(BATCH, all - first);
    // What each square sees.
    for (let s = 0; s < n; s++) {
      const x = ((first + s) % across) << 2, y = ((first + s) / across) << 2;
      let p = src + <usize>(y - 1) * srcRow + <usize>(x - 1) * px, row = srcRow;
      if (x + 4 > w || y + 4 > h) {
        // (At the edges: zeros where there is nothing.)
        for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) {
          const to = edge + <usize>(j * 6 + i) * px;
          if (y + j <= h + 1 && x + i <= w + 1) memory.copy(to, p + <usize>j * srcRow + <usize>i * px, px);
          else memory.fill(to, 0, px);
        }
        p = edge;
        row = 6 * px;
      }
      const o = seen + <usize>s * px;
      for (let c: usize = 0; c < px; c += 16) {
        for (let i: usize = 0; i < 6; i++) {
          const q = p + i * px + c;
          const d0 = v128.load(q), d1 = v128.load(q + row), d2 = v128.load(q + 2 * row), d3 = v128.load(q + 3 * row), d4 = v128.load(q + 4 * row), d5 = v128.load(q + 5 * row);
          const a = f32x4.sub(d4, f32x4.mul(four, d2)), b = f32x4.sub(d3, f32x4.mul(four, d1)), e = f32x4.sub(d4, d2), f = f32x4.mul(two, f32x4.sub(d3, d1));
          const t = work + (i << 4);
          v128.store(t, f32x4.add(f32x4.sub(f32x4.mul(four, d0), f32x4.mul(five, d2)), d4));
          v128.store(t, f32x4.add(a, b), 96);
          v128.store(t, f32x4.sub(a, b), 192);
          v128.store(t, f32x4.add(e, f), 288);
          v128.store(t, f32x4.sub(e, f), 384);
          v128.store(t, f32x4.add(f32x4.sub(f32x4.mul(four, d1), f32x4.mul(five, d3)), d5), 480);
        }
        for (let r: usize = 0; r < 6; r++) {
          const t = work + r * 96;
          const d0 = v128.load(t), d1 = v128.load(t, 16), d2 = v128.load(t, 32), d3 = v128.load(t, 48), d4 = v128.load(t, 64), d5 = v128.load(t, 80);
          const a = f32x4.sub(d4, f32x4.mul(four, d2)), b = f32x4.sub(d3, f32x4.mul(four, d1)), e = f32x4.sub(d4, d2), f = f32x4.mul(two, f32x4.sub(d3, d1));
          const d = o + c + r * 6 * eachSeen;
          v128.store(d, f32x4.add(f32x4.sub(f32x4.mul(four, d0), f32x4.mul(five, d2)), d4));
          v128.store(d + eachSeen, f32x4.add(a, b));
          v128.store(d + 2 * eachSeen, f32x4.sub(a, b));
          v128.store(d + 3 * eachSeen, f32x4.add(e, f));
          v128.store(d + 4 * eachSeen, f32x4.sub(e, f));
          v128.store(d + 5 * eachSeen, f32x4.add(f32x4.sub(f32x4.mul(four, d1), f32x4.mul(five, d3)), d5));
        }
      }
    }
    // (Four squares at a time: the last ones may be worked on for nothing.)
    for (let f: usize = 0; f < 36; f++) conv(seen + f * eachSeen, px, 0, none, 1, ic, made + f * eachMade, 0, oc, (n + 3) & ~3, 1, kernels + f * eachKernel, none, 0, 0);
    // What each square makes of it.
    for (let s = 0; s < n; s++) {
      const x = ((first + s) % across) << 2, y = ((first + s) / across) << 2;
      const to = dst + <usize>y * dstRow + <usize>x * dpx;
      const cut = x + 4 > w || y + 4 > h;
      const right = min(4, w - x), low = min(4, h - y);
      let d = to, row = dstRow;
      if (cut) {
        d = held;
        row = 4 * dpx;
        if (add) for (let j = 0; j < low; j++) memory.copy(held + <usize>j * row, to + <usize>j * dstRow, <usize>right * dpx);
      }
      const m = made + <usize>s * dpx;
      for (let c: usize = 0; c < dpx; c += 16) {
        for (let i: usize = 0; i < 6; i++) {
          const q = m + c + i * eachMade;
          const m0 = v128.load(q), m1 = v128.load(q + 6 * eachMade), m2 = v128.load(q + 12 * eachMade), m3 = v128.load(q + 18 * eachMade), m4 = v128.load(q + 24 * eachMade), m5 = v128.load(q + 30 * eachMade);
          const a = f32x4.add(m1, m2), b = f32x4.sub(m1, m2), e = f32x4.add(m3, m4), f = f32x4.sub(m3, m4);
          const t = work + (i << 4);
          v128.store(t, f32x4.add(f32x4.add(m0, a), e));
          v128.store(t, f32x4.add(b, f32x4.mul(two, f)), 96);
          v128.store(t, f32x4.add(a, f32x4.mul(four, e)), 192);
          v128.store(t, f32x4.add(f32x4.add(b, f32x4.mul(eight, f)), m5), 288);
        }
        const base = v128.load(bias + c);
        for (let r: usize = 0; r < 4; r++) {
          const t = work + r * 96;
          const m0 = v128.load(t), m1 = v128.load(t, 16), m2 = v128.load(t, 32), m3 = v128.load(t, 48), m4 = v128.load(t, 64), m5 = v128.load(t, 80);
          const a = f32x4.add(m1, m2), b = f32x4.sub(m1, m2), e = f32x4.add(m3, m4), f = f32x4.sub(m3, m4);
          const q0 = d + r * row + c, q1 = q0 + dpx, q2 = q1 + dpx, q3 = q2 + dpx;
          let o0 = f32x4.add(f32x4.add(f32x4.add(m0, a), e), base);
          let o1 = f32x4.add(f32x4.add(b, f32x4.mul(two, f)), base);
          let o2 = f32x4.add(f32x4.add(a, f32x4.mul(four, e)), base);
          let o3 = f32x4.add(f32x4.add(f32x4.add(b, f32x4.mul(eight, f)), m5), base);
          if (add) {
            o0 = f32x4.add(o0, v128.load(q0)); o1 = f32x4.add(o1, v128.load(q1));
            o2 = f32x4.add(o2, v128.load(q2)); o3 = f32x4.add(o3, v128.load(q3));
          }
          if (relu) { o0 = f32x4.max(o0, zero); o1 = f32x4.max(o1, zero); o2 = f32x4.max(o2, zero); o3 = f32x4.max(o3, zero); }
          v128.store(q0, o0); v128.store(q1, o1); v128.store(q2, o2); v128.store(q3, o3);
        }
      }
      if (cut) for (let j = 0; j < low; j++) memory.copy(to + <usize>j * dstRow, held + <usize>j * row, <usize>right * dpx);
    }
  }
}
