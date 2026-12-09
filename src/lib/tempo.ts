/**
 * A voice said faster or slower without getting higher or lower. Played
 * faster, a recording gets higher (a chipmunk), slower it gets lower: the
 * reading speed applied to NVIDIA's lines that way made the voices sound
 * wrong. Here the sound is cut in short overlapping pieces, laid closer
 * together or further apart, each where it best continues the one before
 * (WSOLA): the speed changes, the pitch stays.
 */

/** `samples` (mono, `sampleRate`) said `rate` times as fast (1.2: faster), its pitch kept. */
export function stretch(samples: Float32Array, rate: number, sampleRate: number): Float32Array {
  if (Math.abs(rate - 1) < 0.01 || samples.length < sampleRate * 0.06) return samples;
  // Pieces of 30 ms laid every 15 ms, each looked for within 8 ms of its place.
  const N = Math.max(32, Math.round(sampleRate * 0.03));
  const hop = Math.floor(N / 2);
  const tol = Math.round(sampleRate * 0.008);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const length = Math.round(samples.length / rate);
  const out = new Float32Array(length + N);
  const weight = new Float32Array(length + N);
  let prev = 0;
  for (let k = 0; k * hop < length; k++) {
    const ideal = Math.round(k * hop * rate);
    if (ideal >= samples.length) break;
    let start = Math.min(ideal, Math.max(0, samples.length - N));
    // Where the piece best continues the last one (what would have followed it).
    const follow = prev + hop;
    if (k > 0 && follow + N <= samples.length) {
      let best = -Infinity;
      for (let d = -tol; d <= tol; d += 2) {
        const s = ideal + d;
        if (s < 0 || s + N > samples.length) continue;
        let c = 0;
        for (let i = 0; i < N; i += 4) c += samples[s + i] * samples[follow + i];
        if (c > best) {
          best = c;
          start = s;
        }
      }
    }
    const at = k * hop;
    for (let i = 0; i < N && start + i < samples.length; i++) {
      out[at + i] += samples[start + i] * win[i];
      weight[at + i] += win[i];
    }
    prev = start;
  }
  for (let i = 0; i < length; i++) if (weight[i] > 1e-3) out[i] /= weight[i];
  return out.subarray(0, length);
}
