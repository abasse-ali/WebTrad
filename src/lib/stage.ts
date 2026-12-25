/**
 * The sound of reading aloud with expressive voices: the lines, the sounds
 * of the actions and a background ambience, mixed with the Web Audio API.
 * The ambience is lowered while a line is said, and changes with a
 * crossfade. The audio context is opened from a tap (iOS plays nothing
 * otherwise), then everything can start on its own.
 */
import { getSettings } from './settings';
import { stretch } from './tempo';

let ctx: AudioContext | null = null;
let master: GainNode;
let voiceBus: GainNode;
let sfxBus: GainNode;
let ambienceBus: GainNode;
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

/** Lines already said at another speed, per speed. */
const atSpeed = new WeakMap<AudioBuffer, Map<number, AudioBuffer>>();

/** A line said `rate` times as fast, its voice as high as it was (tempo.ts). */
function atTempo(buffer: AudioBuffer, rate: number): AudioBuffer {
  if (!ctx || Math.abs(rate - 1) < 0.02) return buffer;
  let byRate = atSpeed.get(buffer);
  if (!byRate) atSpeed.set(buffer, (byRate = new Map()));
  const key = Math.round(rate * 100);
  let out = byRate.get(key);
  if (!out) {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => stretch(buffer.getChannelData(c), rate, buffer.sampleRate));
    const made = ctx.createBuffer(channels.length, Math.max(1, channels[0].length), buffer.sampleRate);
    channels.forEach((data, c) => made.getChannelData(c).set(data));
    byRate.set(key, made);
    out = made;
  }
  return out;
}

function play(buffer: AudioBuffer, bus: GainNode, gain = 1): AudioBufferSourceNode {
  const src = ctx!.createBufferSource();
  src.buffer = buffer;
  const g = ctx!.createGain();
  g.gain.value = gain;
  src.connect(g);
  g.connect(bus);
  live.add(src);
  src.onended = () => live.delete(src);
  src.start();
  return src;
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

/** Says a line (faster or slower with `rate`, its pitch kept); resolves when it is said, or at once when `signal` stops it. */
export function playLine(buffer: AudioBuffer, signal: AbortSignal, rate = 1): Promise<void> {
  return playTogether([{ buffer, rate }], signal);
}

/**
 * Says a line with several voices at once (a bubble with several tails),
 * each a little softer so that together they are not louder than one;
 * resolves when the longest is said, or at once when `signal` stops them.
 */
export function playTogether(lines: { buffer: AudioBuffer; rate?: number }[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (!ctx || signal.aborted || lines.length === 0) return resolve();
    void ctx.resume().catch(() => undefined);
    duck(true);
    const gain = 1 / Math.sqrt(lines.length);
    const buffers = lines.map((l) => atTempo(l.buffer, l.rate ?? 1));
    const sources = buffers.map((b) => play(b, voiceBus, gain));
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
    const longest = Math.max(...buffers.map((b) => b.duration));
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
