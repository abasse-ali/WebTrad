/**
 * The sound of reading aloud with expressive voices: the lines, the sounds
 * of the actions and a background ambience, mixed with the Web Audio API.
 * The ambience is lowered while a line is said, and changes with a
 * crossfade. The audio context is opened from a tap (iOS plays nothing
 * otherwise), then everything can start on its own.
 */
import type { Acting } from './acting';
import { getSettings } from './settings';
import { echo, levelGain, voiced } from './sound';
import { stretch } from './tempo';

let ctx: AudioContext | null = null;
let master: GainNode;
let voiceBus: GainNode;
let sfxBus: GainNode;
let ambienceBus: GainNode;
/** The inner voices: the same way out, with a faint echo. */
let innerBus: GainNode | null = null;
let ambience: { id: string; source: AudioBufferSourceNode; gain: GainNode } | null = null;
const live = new Set<AudioBufferSourceNode>();
const decoded = new Map<string, Promise<AudioBuffer>>();

// --- out of sight ------------------------------------------------------------------
//
// With the phone locked, iOS may hold the Web Audio sound of an app, and lets
// an <audio> element go on: when that happens the mix goes through one, until
// the app is back on screen. (iOS 26.5 lets the mix itself go on.)

let relay: { node: MediaStreamAudioDestinationNode; element: HTMLAudioElement } | null = null;
let relayed = false;

function throughElement(on: boolean): void {
  if (!ctx || relayed === on) return;
  relayed = on;
  master.disconnect();
  if (!on) {
    master.connect(ctx.destination);
    relay?.element.pause();
    return;
  }
  if (!relay) {
    const node = ctx.createMediaStreamDestination();
    const element = new Audio();
    element.setAttribute('playsinline', '');
    element.srcObject = node.stream;
    relay = { node, element };
  }
  master.connect(relay.node);
  playRelay();
  void ctx.resume().catch(() => undefined);
}

function playRelay(): void {
  // Refused (a call is going on): the lines wait, as they do on screen.
  void relay?.element.play().catch(() => throughElement(false));
}

/** Sends the sound the way iOS lets it through, on screen or not. */
function follow(): void {
  if (!ctx || typeof document === 'undefined') return;
  if (!document.hidden) return throughElement(false);
  if (ctx.state !== 'running') {
    if (live.size > 0) throughElement(true);
  } else if (relayed && relay?.element.paused) playRelay();
}

/** Ambience level while a line is said, relative to its own. */
const DUCK = 0.45;
/** It comes back up only when nothing more is said for a while: between two lines it swelled and fell each time. */
const DUCK_RELEASE_MS = 900;
let ducked = false;
let release: ReturnType<typeof setTimeout> | undefined;

function ambienceLevel(): number {
  return getSettings().eleven.ambienceVolume * (ducked ? DUCK : 1);
}

export function stageAvailable(): boolean {
  return typeof window !== 'undefined' && ('AudioContext' in window || 'webkitAudioContext' in window);
}

/** Opens the audio from a tap. */
export function unlockStage(): void {
  if (!stageAvailable()) return;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new Ctor();
    master = ctx.createGain();
    master.connect(ctx.destination);
    innerBus = null;
    voiceBus = ctx.createGain();
    sfxBus = ctx.createGain();
    ambienceBus = ctx.createGain();
    voiceBus.connect(master);
    sfxBus.connect(master);
    ambienceBus.connect(master);
    if (typeof document !== 'undefined') {
      ctx.onstatechange = follow;
      document.addEventListener('visibilitychange', follow);
    }
  }
  // Heard even with the ring switch on silent, like a video (iOS 17 Audio Session API).
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) {
    try {
      session.type = 'playback';
    } catch {
      /* refused while another app holds the audio */
    }
  }
  void ctx.resume().catch(() => undefined);
  // A silent sound started inside the tap: some WebKit versions need it.
  const silent = ctx.createBuffer(1, 1, 22050);
  const src = ctx.createBufferSource();
  src.buffer = silent;
  src.connect(master);
  src.start();
  applyVolumes();
}

/** The volumes of the settings, applied now. */
export function applyVolumes(): void {
  if (!ctx) return;
  const s = getSettings().eleven;
  voiceBus.gain.value = s.voiceVolume;
  sfxBus.gain.value = s.sfxVolume;
  ambienceBus.gain.value = ambienceLevel();
}

/** Decoded audio of some bytes (kept by key: a sound used again is not decoded again). */
export function decode(key: string, bytes: ArrayBuffer): Promise<AudioBuffer> {
  if (!ctx) return Promise.reject(new Error('Audio non ouvert'));
  let job = decoded.get(key);
  if (!job) {
    // decodeAudioData takes the buffer over: a copy is given.
    job = ctx.decodeAudioData(bytes.slice(0));
    decoded.set(key, job);
    job.catch(() => decoded.delete(key));
    // Lines are not reused much: the memory of old ones is freed.
    if (decoded.size > 80) decoded.delete(decoded.keys().next().value as string);
  }
  return job;
}

/** Where the words are in a sound (seconds), and how loud. */
interface Measured {
  from: number;
  to: number;
  loud: number;
  peak: number;
}
const measures = new WeakMap<AudioBuffer, Measured>();

function measured(buffer: AudioBuffer): Measured {
  let m = measures.get(buffer);
  if (!m) {
    m = { from: 0, to: buffer.duration, loud: 0, peak: 0 };
    try {
      const v = voiced(buffer.getChannelData(0), buffer.sampleRate);
      m = { from: v.from / buffer.sampleRate, to: v.to / buffer.sampleRate, loud: v.loud, peak: v.peak };
    } catch {
      /* said whole, as it is */
    }
    measures.set(buffer, m);
  }
  return m;
}

/** Lines already said at another speed, per speed (their words alone). */
const atSpeed = new WeakMap<AudioBuffer, Map<number, AudioBuffer>>();

/** The words of a line said `rate` times as fast, the voice as high as it was (tempo.ts). */
function atTempo(buffer: AudioBuffer, { from, to }: Measured, rate: number): AudioBuffer {
  let byRate = atSpeed.get(buffer);
  if (!byRate) atSpeed.set(buffer, (byRate = new Map()));
  const key = Math.round(rate * 100);
  let out = byRate.get(key);
  if (!out) {
    const [a, b] = [Math.round(from * buffer.sampleRate), Math.round(to * buffer.sampleRate)];
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => stretch(buffer.getChannelData(c).subarray(a, b), key / 100, buffer.sampleRate));
    const made = ctx!.createBuffer(channels.length, Math.max(1, channels[0].length), buffer.sampleRate);
    channels.forEach((data, c) => made.getChannelData(c).set(data));
    byRate.set(key, made);
    out = made;
  }
  return out;
}

/** A part of a sound, played `speed` times as fast (and as high). */
interface Part {
  buffer: AudioBuffer;
  /** Where it starts and how long it is, in the sound itself (seconds). */
  from: number;
  length: number;
  speed: number;
}

/**
 * A line as it is to be played: its words, `rate` times as fast, `pitch`
 * times as high. Played faster a voice gets higher too: what that does not
 * give of the speed is made beforehand, the pitch kept.
 */
function shaped(buffer: AudioBuffer, rate: number, pitch: number): Part {
  const m = measured(buffer);
  const tempo = rate / pitch;
  if (Math.abs(tempo - 1) < 0.02) return { buffer, from: m.from, length: m.to - m.from, speed: pitch };
  const made = atTempo(buffer, m, tempo);
  return { buffer: made, from: 0, length: made.duration, speed: pitch };
}

function play(buffer: AudioBuffer, bus: GainNode, gain = 1, part?: Part): AudioBufferSourceNode {
  const src = ctx!.createBufferSource();
  src.buffer = buffer;
  const g = ctx!.createGain();
  g.gain.value = gain;
  src.connect(g);
  g.connect(bus);
  live.add(src);
  src.onended = () => live.delete(src);
  if (part) {
    if (part.speed !== 1) src.playbackRate.value = part.speed;
    src.start(0, part.from, part.length);
  } else src.start();
  return src;
}

/** Where an inner voice goes: as it is, and through the echo of a small room, faint. */
function innerWay(): GainNode {
  if (innerBus) return innerBus;
  const bus = ctx!.createGain();
  bus.connect(voiceBus);
  try {
    const room = ctx!.createConvolver();
    const sound = echo(ctx!.sampleRate);
    const buffer = ctx!.createBuffer(1, sound.length, ctx!.sampleRate);
    buffer.getChannelData(0).set(sound);
    room.normalize = false;
    room.buffer = buffer;
    const wet = ctx!.createGain();
    wet.gain.value = 0.3;
    bus.connect(room);
    room.connect(wet);
    wet.connect(voiceBus);
  } catch {
    /* no echo: the voice alone */
  }
  innerBus = bus;
  return bus;
}

function duck(on: boolean): void {
  if (!ctx) return;
  clearTimeout(release);
  if (!on) {
    release = setTimeout(() => level(false), DUCK_RELEASE_MS);
    return;
  }
  level(true);
}

function level(down: boolean): void {
  if (!ctx) return;
  ducked = down;
  const now = ctx.currentTime;
  ambienceBus.gain.cancelScheduledValues(now);
  ambienceBus.gain.setTargetAtTime(ambienceLevel(), now, down ? 0.08 : 0.5);
}

/** A line to say: its sound, how fast the reader wants it, how it is acted. */
export interface Spoken {
  buffer: AudioBuffer;
  rate?: number;
  acting?: Pick<Acting, 'pitch' | 'gain' | 'inner'>;
}

/** Makes a line ready to be said at once (measured, brought to its speed), while the one before it is heard. */
export function readyLine({ buffer, rate, acting }: Spoken): void {
  if (ctx) shaped(buffer, rate ?? 1, acting?.pitch ?? 1);
}

/**
 * Says a line, with several voices at once for a bubble with several tails,
 * each a little softer so that together they are not louder than one. Every
 * voice is brought to the same loudness, then acted: louder, softer, a little
 * higher or lower. Resolves when the longest is said, or at once when
 * `signal` stops them.
 */
export function playTogether(lines: Spoken[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (!ctx || signal.aborted || lines.length === 0) return resolve();
    void ctx.resume().catch(() => undefined);
    duck(true);
    const share = 1 / Math.sqrt(lines.length);
    const parts = lines.map((l) => shaped(l.buffer, l.rate ?? 1, l.acting?.pitch ?? 1));
    const sources = parts.map((part, i) => {
      const { buffer, acting } = lines[i];
      return play(part.buffer, acting?.inner ? innerWay() : voiceBus, levelGain(measured(buffer), acting?.gain ?? 1) * share, part);
    });
    let left = sources.length;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      duck(false);
      resolve();
    };
    const stop = () => {
      for (const src of sources) {
        try {
          src.stop();
        } catch {
          /* already ended */
        }
      }
      finish();
    };
    for (const src of sources) src.addEventListener('ended', () => --left === 0 && finish());
    // In case "ended" never comes. A sound held by the system (a call, the
    // phone locked) is waited for: the lines went by unheard meanwhile.
    const context = ctx;
    const longest = Math.max(...parts.map((p) => p.length / p.speed));
    const end = context.currentTime + longest + 1.5;
    let seen = context.currentTime;
    const check = () => {
      const now = context.currentTime;
      const running = context.state === 'running';
      // Over, or a clock that stands still though the sound is said to run.
      if (now >= end || (running && now === seen)) return finish();
      seen = now;
      if (!running) {
        follow();
        void context.resume().catch(() => undefined);
      }
      timer = setTimeout(check, running ? Math.max(200, (end - now) * 1000) : 1000);
    };
    let timer = setTimeout(check, longest * 1000 + 1500);
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** Plays a sound effect; returns its length in seconds. */
export function playEffect(buffer: AudioBuffer, gain = 1): number {
  if (!ctx) return 0;
  void ctx.resume().catch(() => undefined);
  play(buffer, sfxBus, gain);
  return buffer.duration;
}

/** The background ambience (null: silence), with a crossfade. The same one goes on. */
export function setAmbience(id: string | null, buffer?: AudioBuffer, gain = 1): void {
  if (!ctx) return;
  if (ambience && ambience.id === id) return;
  const now = ctx.currentTime;
  if (ambience) {
    const old = ambience;
    old.gain.gain.setTargetAtTime(0, now, 0.6);
    setTimeout(() => {
      try {
        old.source.stop();
      } catch {
        /* already stopped */
      }
    }, 3000);
    ambience = null;
  }
  if (!id || !buffer) return;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const g = ctx.createGain();
  g.gain.value = 0;
  g.gain.setTargetAtTime(gain, now, 0.8);
  source.connect(g);
  g.connect(ambienceBus);
  source.start();
  ambience = { id, source, gain: g };
}

export function currentAmbience(): string | null {
  return ambience?.id ?? null;
}

/** Stops every sound (the ambience fades out). */
export function stopStage(): void {
  for (const src of live) {
    try {
      src.stop();
    } catch {
      /* already ended */
    }
  }
  live.clear();
  setAmbience(null);
}
