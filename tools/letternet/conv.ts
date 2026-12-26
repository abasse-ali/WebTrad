// The two operations of the small network that finds letters (see src/lib/smallnets.ts),
// four numbers at a time. Maps are f32, channels last, rows `…Row` bytes apart.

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
