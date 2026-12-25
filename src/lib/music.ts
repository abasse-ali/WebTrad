/**
 * The combat music, made by the app itself: no key, no credit, no network.
 * An orchestra of the "epic trailer" kind in D minor at 140 beats a minute:
 * taiko drums and short bowed strings that never stop, brass that swells,
 * then a theme of violins, horns and choir. 32 bars (55 seconds) that loop
 * without a seam: it builds up, reaches its top and falls back to the drums.
 *
 * The drums and the short strings are computed one note at a time and laid
 * on their track; the long notes, the hall and the mix are the sound card's
 * work (OfflineAudioContext), out of the way of the page.
 */

export const RATE = 32_000;
const BEAT = 60 / 140;
/** A sixteenth note. */
const STEP = BEAT / 4;
const BARS = 32;
/** Seconds of the loop, and of what still rings after it (laid over its start). */
export const LOOP = BARS * 4 * BEAT;
const TAIL = 3;

/** Lets the page live between two heavy steps: called often, it stops only every few milliseconds. */
function breather(): () => Promise<void> {
  let from = Date.now();
  return async () => {
    if (Date.now() - from < 10) return;
    await new Promise((r) => setTimeout(r));
    from = Date.now();
  };
}

/** The same "chance" each time: the music is the same on every phone. */
function dice(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A chord held for two bars: its bass, and its notes above (MIDI). */
interface Chord {
  bass: number;
  notes: number[];
}
const Dm: Chord = { bass: 38, notes: [50, 57, 62, 65] };
const Bb: Chord = { bass: 34, notes: [46, 53, 58, 62] };
const F: Chord = { bass: 41, notes: [53, 57, 60, 65] };
const C: Chord = { bass: 36, notes: [48, 55, 60, 64] };
const Gm: Chord = { bass: 43, notes: [50, 55, 58, 62] };
const A: Chord = { bass: 33, notes: [49, 52, 57, 61] };
const CHORDS: Chord[] = [Dm, Bb, F, C, Dm, Bb, Gm, A, Dm, Bb, F, C, Gm, Dm, Bb, A];

/** The theme, from the 17th bar: [note, beats], eight beats to a chord. */
const THEME: [number, number][] = [
  [69, 1.5], [74, 1.5], [76, 1], [77, 3], [76, 1],
  [74, 3], [72, 1], [74, 2], [77, 2],
  [72, 3], [69, 1], [72, 2], [77, 2],
  [79, 3], [77, 1], [76, 4],
  [82, 3], [81, 1], [79, 2], [82, 2],
  [81, 3], [79, 1], [77, 2], [74, 2],
  [77, 2], [79, 2], [81, 2], [82, 2],
  [81, 4], [79, 1], [76, 1], [73, 2],
];

/** A short bowed note, several players together: each harmonic dies the faster the higher it is. */
function bowed(midi: number, seconds: number, bright: number, rand: () => number): Float32Array {
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  const f0 = hz(midi);
  const top = Math.min(34, Math.floor((RATE * 0.42) / f0));
  for (const cents of [-7, 0, 8]) {
    const f = f0 * 2 ** (cents / 1200);
    for (let h = 1; h <= top; h++) {
      const at = f * h;
      // The wood of the instrument: some regions ring more.
      const wood = 0.5 + 1.1 * bump(at, 280, 0.5) + 0.9 * bump(at, 520, 0.4) + 0.7 * bump(at, 1150, 0.45) + 0.55 * bump(at, 2600, 0.4);
      let amp = (wood / h) * Math.exp(-at / (bright * 1000));
      if (amp < 0.004) continue;
      const w = (2 * Math.PI * at) / RATE;
      const k = 2 * Math.cos(w);
      const phase = rand() * Math.PI * 2;
      let s1 = Math.sin(phase - w);
      let s2 = Math.sin(phase - 2 * w);
      const fade = Math.exp(-(6 + h * 0.9) / RATE);
      for (let i = 0; i < n; i++) {
        const s = k * s1 - s2;
        s2 = s1;
        s1 = s;
        out[i] += s * amp;
        amp *= fade;
      }
    }
  }
  // The bow biting the string, then the note coming in and let go.
  let grit = 0;
  const rise = 0.007 * RATE;
  const fall = 0.03 * RATE;
  for (let i = 0; i < n; i++) {
    grit += 0.35 * (rand() * 2 - 1 - grit);
    out[i] += grit * 0.9 * Math.exp(-i / (0.012 * RATE));
    out[i] *= Math.min(1, i / rise) * Math.min(1, (n - i) / fall) * 0.16;
  }
  return out;
}

function bump(f: number, center: number, width: number): number {
  const d = Math.log2(f / center) / width;
  return Math.exp(-d * d);
}

/** A drum struck: the modes of its skin, its pitch falling at the blow, the stick. */
function drum(f0: number, ring: number, stick: number, rand: () => number): Float32Array {
  const n = Math.round(Math.min(1.8, ring * 4.5) * RATE);
  const out = new Float32Array(n);
  const modes = [
    [1, 1, 1],
    [1.594, 0.5, 0.55],
    [2.136, 0.32, 0.4],
    [2.653, 0.2, 0.28],
    [3.5, 0.12, 0.18],
  ];
  for (const [ratio, amp, life] of modes) {
    let phase = 0;
    const f = f0 * ratio * (1 + (rand() - 0.5) * 0.01);
    const decay = ring * life;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      phase += (2 * Math.PI * f * (1 + 0.7 * Math.exp(-t / 0.018))) / RATE;
      out[i] += Math.sin(phase) * amp * Math.exp(-t / decay);
    }
  }
  let low = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    low += 0.28 * (rand() * 2 - 1 - low);
    out[i] = Math.tanh((out[i] * 0.75 + low * stick * 3.2 * Math.exp(-t / 0.011)) * 1.5) * 0.8;
  }
  return out;
}

/** A noise with a colour: sticks on a rim, a snare's wires, a cymbal. */
function hiss(seconds: number, decay: number, from: number, to: number, rand: () => number, rise = 0.001): Float32Array {
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  const a = 1 - Math.exp((-2 * Math.PI * to) / RATE);
  const b = 1 - Math.exp((-2 * Math.PI * from) / RATE);
  let x = 0;
  let y = 0;
  for (let i = 0; i < n; i++) {
    x += a * (rand() * 2 - 1 - x);
    y += b * (x - y);
    const t = i / RATE;
    out[i] = (x - y) * Math.min(1, t / rise) * Math.exp(-t / decay);
  }
  return out;
}

/** A stereo track of the loop (and what rings after it). */
class Track {
  readonly left = new Float32Array(Math.ceil((LOOP + TAIL) * RATE));
  readonly right = new Float32Array(this.left.length);

  /** Lays a sound at a time, `pan` from -1 (left) to 1 (right). */
  add(sound: Float32Array, at: number, gain: number, pan = 0): void {
    const from = Math.max(0, Math.round(at * RATE));
    const l = gain * Math.cos(((pan + 1) * Math.PI) / 4);
    const r = gain * Math.sin(((pan + 1) * Math.PI) / 4);
    const end = Math.min(sound.length, this.left.length - from);
    for (let i = 0; i < end; i++) {
      this.left[from + i] += sound[i] * l;
      this.right[from + i] += sound[i] * r;
    }
  }
}

/** Beats the short strings and the drums lean on: 3 + 3 + 2, twice a bar. */
const LEAN = new Set([0, 3, 6, 8, 11, 14]);
/** The short strings' figure over a bar: steps of the chord (0 bass note… 3 top), an octave up for 4 and more. */
const FIGURE = [0, 0, 2, 0, 1, 0, 2, 0, 4, 0, 2, 0, 1, 0, 2, 1];

/** The drums of the 32 bars (tuned for a phone's speaker too: it gives nothing back under 100 Hz or so). */
export async function drumsTrack(): Promise<Track> {
  const track = new Track();
  const rand = dice(7);
  const breathe = breather();
  const big = [drum(76, 0.3, 0.7, rand), drum(80, 0.28, 0.8, rand), drum(73, 0.32, 0.65, rand)];
  await breathe();
  const mid = [drum(118, 0.18, 0.8, rand), drum(134, 0.16, 0.9, rand), drum(152, 0.15, 0.85, rand)];
  await breathe();
  const rim = [hiss(0.09, 0.016, 900, 5200, rand), hiss(0.09, 0.013, 1100, 6000, rand)];
  const field = [hiss(0.3, 0.06, 500, 4200, rand), hiss(0.3, 0.055, 550, 4600, rand)];
  const crash = hiss(2.8, 0.75, 2600, 13_000, rand, 0.004);
  const swell = hiss(2 * 4 * BEAT, 9, 2200, 11_000, rand, 2 * 4 * BEAT).map((v, i, all) => v * (i / all.length) ** 2);
  const boom = drum(54, 0.6, 0.3, rand);
  await breathe();
  const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)];
  for (let bar = 0; bar < BARS; bar++) {
    await breathe();
    const start = bar * 16 * STEP;
    // How full: the drums alone and the strings, then the brass, then everyone.
    const part = bar < 8 ? 0 : bar < 16 ? 1 : 2;
    const fill = bar % 8 === 7;
    if (bar % 8 === 0) {
      track.add(boom, start, 0.6);
      track.add(crash, start, part === 0 ? 0.5 : 0.62, 0.25);
    }
    if (bar % 16 === 14) track.add(swell, start, 0.5, -0.2);
    for (let s = 0; s < 16; s++) {
      // Hands are never exactly on the beat, nor twice as strong.
      const at = start + s * STEP + (s === 0 ? 0 : (rand() - 0.5) * 0.007);
      const soft = 0.86 + rand() * 0.2;
      const onBeat = part === 0 ? s === 0 || s === 6 || s === 10 : LEAN.has(s);
      if (onBeat && !(fill && s >= 8)) track.add(pick(big), at, (s === 0 ? 0.95 : 0.72) * soft, (rand() - 0.5) * 0.3);
      if (fill && s >= 8) {
        // The run of drums before the next part, louder and louder.
        const up = (s - 8) / 8;
        track.add(mid[Math.min(2, Math.floor(up * 3))], at, (0.42 + 0.5 * up) * soft, 0.5 - up);
        if (s % 2 === 0) track.add(pick(big), at, (0.4 + 0.45 * up) * soft);
      } else if (!onBeat) track.add(pick(mid), at, (s % 2 === 0 ? 0.26 : 0.17) * soft * (part === 0 ? 0.8 : 1), 0.45);
      if (s % 2 === 0) track.add(pick(rim), at, (s % 4 === 2 ? 0.5 : 0.3) * soft, -0.5);
      if (part === 2 && (s === 4 || s === 12)) track.add(pick(field), at, 0.55 * soft, -0.15);
    }
  }
  return track;
}

/** The short strings: cellos on the left, violas and violins on the right. */
export async function stringsTrack(): Promise<Track> {
  const track = new Track();
  const breathe = breather();
  const rand = dice(21);
  const made = new Map<string, Float32Array[]>();
  const note = (midi: number, long: number, bright: number) => {
    const key = `${midi}|${long}|${bright}`;
    let list = made.get(key);
    if (!list) made.set(key, (list = [bowed(midi, long, bright, rand), bowed(midi, long, bright, rand)]));
    return list[Math.floor(rand() * list.length)];
  };
  for (let bar = 0; bar < BARS; bar++) {
    const chord = CHORDS[bar >> 1];
    const start = bar * 16 * STEP;
    const high = bar >= 8;
    for (let s = 0; s < 16; s++) {
      await breathe();
      const at = start + s * STEP + (rand() - 0.5) * 0.006;
      const lean = LEAN.has(s);
      const strong = (lean ? 1 : 0.55) * (0.9 + rand() * 0.15);
      const step = FIGURE[(s + (bar % 2 === 1 && s >= 8 ? 4 : 0)) % 16];
      const midi = step >= 4 ? chord.notes[step - 4] + 12 : chord.notes[step];
      track.add(note(midi, 0.2, lean ? 2.6 : 1.7), at, 0.62 * strong, -0.45);
      if (high) track.add(note(midi + 12, 0.16, lean ? 3.4 : 2.2), at, 0.4 * strong, 0.45);
      // The double basses, on the beats the drums lean on.
      if (lean || s % 4 === 0) track.add(note(chord.bass, 0.3, 1.1), at, 0.85 * strong, 0);
    }
  }
  return track;
}

type Offline = OfflineAudioContext;

/** One long note: `players` detuned saws through the filter given. */
function hold(ctx: Offline, to: AudioNode, midi: number, at: number, seconds: number, gain: number, o: { rise: number; fall: number; cents?: number[]; vibrato?: number }): void {
  const g = ctx.createGain();
  const end = at + seconds;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + o.rise);
  g.gain.setValueAtTime(gain, Math.max(at + o.rise, end - o.fall * 0.5));
  g.gain.linearRampToValueAtTime(0, end + o.fall);
  g.connect(to);
  let shake: GainNode | undefined;
  if (o.vibrato) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.3 + ((midi * 7) % 5) * 0.12;
    shake = ctx.createGain();
    // The hand starts to shake once the note is there.
    shake.gain.setValueAtTime(0, at);
    shake.gain.linearRampToValueAtTime(o.vibrato, at + 0.5);
    lfo.connect(shake);
    lfo.start(at);
    lfo.stop(end + o.fall);
  }
  for (const cents of o.cents ?? [-8, 1, 9]) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = hz(midi);
    osc.detune.value = cents;
    if (shake) shake.connect(osc.detune);
    osc.connect(g);
    osc.start(at);
    osc.stop(end + o.fall + 0.02);
  }
}

function filter(ctx: Offline, type: BiquadFilterType, frequency: number, q = 0.7, gain = 0): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.Q.value = q;
  f.gain.value = gain;
  return f;
}

function chain(...nodes: AudioNode[]): void {
  for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
}

function gainOf(ctx: Offline, value: number): GainNode {
  const g = ctx.createGain();
  g.gain.value = value;
  return g;
}

/** The hall: what comes back from its walls after a sound. */
function hall(ctx: Offline): AudioBuffer {
  const rand = dice(99);
  const n = Math.round(2.4 * RATE);
  const buffer = ctx.createBuffer(2, n, RATE);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let low = 0;
    for (let i = Math.round(0.018 * RATE); i < n; i++) {
      const t = i / RATE;
      // The walls keep the high notes first.
      low += Math.max(0.06, 0.62 * Math.exp(-t / 0.7)) * (rand() * 2 - 1 - low);
      data[i] = low * Math.exp(-t / 0.42);
    }
  }
  return buffer;
}

function playTrack(ctx: Offline, track: Track, to: AudioNode): void {
  const buffer = ctx.createBuffer(2, track.left.length, RATE);
  buffer.getChannelData(0).set(track.left);
  buffer.getChannelData(1).set(track.right);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(to);
  src.start();
}

/** Everything played and mixed, what rings after the end still after it. */
function perform(ctx: Offline, drums: Track, strings: Track): void {
  // A little warmth and no peak: the mix never clips.
  const curve = new Float32Array(1025);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / 512 - 1) * 1.25) / Math.tanh(1.25);
  const warm = ctx.createWaveShaper();
  warm.curve = curve;
  const out = gainOf(ctx, 0.9);
  chain(out, filter(ctx, 'highpass', 48), filter(ctx, 'highshelf', 6500, 0.7, -3), warm, ctx.destination);
  const reverb = ctx.createConvolver();
  reverb.buffer = hall(ctx);
  chain(reverb, filter(ctx, 'highpass', 180), gainOf(ctx, 0.55), out);
  /** A group of the orchestra: how loud it is, and how much of it goes to the hall. */
  const group = (level: number, wet: number): GainNode => {
    const g = gainOf(ctx, level);
    g.connect(out);
    chain(g, gainOf(ctx, wet), reverb);
    return g;
  };
  playTrack(ctx, drums, group(0.5, 0.3));
  playTrack(ctx, strings, group(0.95, 0.4));

  // Low brass: swells from the 9th bar, short blows on the first beats of the theme.
  const brass = group(0.26, 0.5);
  for (let i = 4; i < CHORDS.length; i++) {
    const at = i * 8 * BEAT;
    const open = filter(ctx, 'lowpass', 320, 0.9);
    open.frequency.setValueAtTime(320, at);
    open.frequency.exponentialRampToValueAtTime(i % 4 === 3 ? 2300 : 1500, at + 5.5 * BEAT);
    open.frequency.exponentialRampToValueAtTime(420, at + 8.2 * BEAT);
    open.connect(brass);
    for (const midi of [CHORDS[i].bass, ...CHORDS[i].notes.slice(0, 3)]) hold(ctx, open, midi, at, 7.6 * BEAT, 0.3, { rise: 0.22, fall: 0.3 });
    if (i < 8) continue;
    for (const beat of [0, 1.5, 3]) {
      const blow = filter(ctx, 'lowpass', 1900, 0.8);
      blow.frequency.setValueAtTime(1900, at + beat * BEAT);
      blow.frequency.exponentialRampToValueAtTime(500, at + (beat + 0.7) * BEAT);
      blow.connect(brass);
      for (const midi of CHORDS[i].notes.slice(0, 3)) hold(ctx, blow, midi, at + beat * BEAT, 0.55 * BEAT, 0.42, { rise: 0.02, fall: 0.08 });
    }
  }

  // The choir ("ah": three regions of the voice that ring), from the 13th bar.
  const choir = group(0.8, 0.9);
  const throat = gainOf(ctx, 1);
  for (const [f, q, level] of [
    [680, 6, 0.55],
    [1120, 8, 0.34],
    [2600, 9, 0.12],
  ]) {
    const region = filter(ctx, 'bandpass', f, q);
    chain(throat, region, gainOf(ctx, level), choir);
  }
  for (let i = 6; i < CHORDS.length; i++) {
    for (const midi of CHORDS[i].notes.slice(1)) hold(ctx, throat, midi + (midi < 57 ? 12 : 0), i * 8 * BEAT, 7.8 * BEAT, i < 8 ? 0.13 : 0.2, { rise: 0.45, fall: 0.5, cents: [-11, 10], vibrato: 9 });
  }

  // The theme: violins, and the horns an octave below.
  const violins = group(0.22, 0.65);
  const bow = filter(ctx, 'lowpass', 4200, 0.6);
  chain(bow, filter(ctx, 'highpass', 330), filter(ctx, 'peaking', 2900, 1.1, -4), violins);
  const horns = group(0.24, 0.6);
  const bell = filter(ctx, 'lowpass', 1250, 0.9);
  bell.connect(horns);
  let at = 16 * 4 * BEAT;
  for (const [midi, beats] of THEME) {
    const seconds = beats * BEAT;
    hold(ctx, bow, midi, at, seconds - 0.03, 0.4, { rise: 0.05, fall: 0.09, cents: [-10, -3, 4, 11], vibrato: 13 });
    hold(ctx, bell, midi - 12, at, seconds - 0.04, 0.5, { rise: 0.06, fall: 0.1, vibrato: 5 });
    at += seconds;
  }
}

/** What rings after the end laid over the start, everything brought to the same level. */
export function closeLoop(left: Float32Array, right: Float32Array): { left: Float32Array; right: Float32Array } {
  const n = Math.round(LOOP * RATE);
  const out = [left, right].map((data) => {
    const loop = data.slice(0, n);
    for (let i = n; i < data.length && i - n < n; i++) loop[i - n] += data[i];
    return loop;
  });
  let peak = 1e-6;
  for (const data of out) for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const k = 0.89 / peak;
  for (const data of out) for (let i = 0; i < data.length; i++) data[i] *= k;
  return { left: out[0], right: out[1] };
}

let made: Promise<AudioBuffer> | undefined;

/** The combat music, ready to loop (made the first time it is asked for, in about a second). */
export function combatMusic(): Promise<AudioBuffer> {
  made ??= make().catch((err: Error) => {
    made = undefined;
    throw err;
  });
  return made;
}

async function make(): Promise<AudioBuffer> {
  const drums = await drumsTrack();
  const strings = await stringsTrack();
  const ctx = new OfflineAudioContext(2, drums.left.length, RATE);
  perform(ctx, drums, strings);
  const whole = await ctx.startRendering();
  const { left, right } = closeLoop(whole.getChannelData(0), whole.getChannelData(1));
  const loop = new AudioBuffer({ numberOfChannels: 2, length: left.length, sampleRate: RATE });
  loop.getChannelData(0).set(left);
  loop.getChannelData(1).set(right);
  return loop;
}
