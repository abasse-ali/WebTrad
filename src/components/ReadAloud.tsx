import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { castOf, isNarrator, resetVoices, roleOf, updateMember } from '../lib/cast';
import { logInfo } from '../lib/log';
import { bringNext, makeReady } from '../lib/batch';
import { glideTime, glideTo, stopGliding } from '../lib/glide';
import { keepVoice } from '../lib/keepalive';
import { playingAt, playingState, sayingTime, showPlaying } from '../lib/nowplaying';
import { ensureText, isRunning, needsText, startChapter, textLanguage } from '../lib/pipeline';
import { savePosition } from '../lib/progress';
import { keepScreenOn } from '../lib/screen';
import { seriesOf } from '../lib/series';
import { getSettings, updateSettings, useSettings } from '../lib/settings';
import { bubbleAt, ensureSpeakers, needsSpeakers, readable, tellWho } from '../lib/speakers';
import { pauseAfter, type Turn } from '../lib/acting';
import { ensureDirection, needsDirection } from '../lib/direction';
import { accountCredits, actingFor, dubActive, estimateCost, googleLine, googleReady, isMainCharacter, lineAudio, magpieLine, magpieReady, soundAudio, soundsActive, type Asked } from '../lib/dub';
import { dropClip } from '../lib/clips';
import { patchPage } from '../lib/db';
import { GoogleError, MONTH_LIMIT } from '../lib/google';
import { ElevenError } from '../lib/eleven';
import { MagpieError } from '../lib/magpie';
import { mixDevicePick, mixProvider, naturalVoices } from '../lib/mix';
import { MagpieCast } from './MagpieCast';
import { MixCast } from './MixCast';
import { combatMusic } from '../lib/music';
import { AMBIENCES, FIGHT, SOUNDS, clipKey, nextAmbience, pageAmbience, sceneAfter } from '../lib/sfx';
import { applyVolumes, currentAmbience, decode, playEffect, playTogether, readyLine, setAmbience, stopStage, unlockStage, type Spoken } from '../lib/stage';
import { getSleep, noteTouch, readOn, setSleep, sleepDue, unattended, useSleep } from '../lib/voicerun';
import { logWarn } from '../lib/log';
import { within } from '../lib/wait';
import { navigate } from '../router';
import { ElevenCast } from './ElevenCast';
import type { Around, Bubble, Chapter, Page } from '../lib/types';
import {
  RATES,
  loadVoices,
  nearestRate,
  prosody,
  speak,
  speakerOfBubble,
  speechAvailable,
  spokenText,
  stopSpeaking,
  unlockSpeech,
  voiceForSpeaker,
  voicesFor,
  type VoiceInfo,
} from '../lib/voices';
import { asName, initial } from './Cover';
import { Icon } from './Icon';
import { Range } from './Range';
import { SaidLine, type SaidNow } from './SaidBy';
import { Sheet } from './Sheet';
import { VoiceOptions } from './VoiceOptions';

/** The panel folds into a small pill this long after it was last touched, while the voice reads (ms). */
const FOLD_MS = 4000;
/** How long a page without text stays at the reading place before the next one. */
const PICTURE_MS = 1500;
/** Lines made ahead of the one being said. */
const LINES_AHEAD = 5;
/**
 * How far ahead the pages are made ready (their texts, who says them): until
 * so many lines wait, so many pages away at most, so many pages at once.
 * Sites cut a chapter in pages of one or two bubbles, read faster than the
 * AI answers for one page: the voice stopped at each.
 */
const LINES_READY = 14;
const PAGES_AHEAD = 7;
const PAGES_AT_ONCE = 2;
/** Pages after one that can be told to the AI with it (small ones make one conversation). */
const PAGES_AFTER = 10;
/**
 * How long the page to read is waited for, while the AI says who speaks and
 * how: not long when who speaks is known already (found when it was
 * translated), longer when no one is. What comes later still serves.
 */
const DIRECTION_MS = 5_000;
const SPEAKERS_MS = 25_000;
/** A line not made by then is said by another voice. */
const LINE_MS = 20_000;
/** Pages gone back to know what was playing where reading starts. */
const SCENE_PAGES = 8;
/** How long the end of a chapter shows before the next one opens. */
const NEXT_MS = 2500;

/** The voices made on a server. */
type Server = 'eleven' | 'magpie' | 'google';

type Position = { page: number; item: number };

/**
 * Reading aloud: the bubbles are said in reading order, each with the voice
 * of its character, the page following the voice and the bubble said
 * outlined. Pages read before voices existed have their characters found
 * by the AI first (once). At the end of the chapter the next one follows,
 * brought ahead of time (`fromStart`: this one was opened that way).
 */
export function ReadAloud({ chapter, pages, fromStart = false, onClose }: { chapter: Chapter; pages: Page[]; fromStart?: boolean; onClose: () => void }) {
  const t = useT();
  const settings = useSettings();
  const [state, setState] = useState<'play' | 'pause'>('play');
  const stateRef = useRef(state);
  stateRef.current = state;
  const [now, setNow] = useState<{ page: Page; bubble: Bubble; key: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [castOpen, setCastOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const closeOptions = useCallback(() => setOptionsOpen(false), []);
  const sleep = useSleep();
  const [notice, setNotice] = useState<string | null>(null);
  /** How far in the chapter the voice is, 0–1. */
  const [progress, setProgress] = useState(0);
  // While it reads, the panel leaves the artwork alone: a pill, until it is touched.
  const [folded, setFolded] = useState(false);
  const [touches, setTouches] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const held = state === 'pause' || castOpen || optionsOpen;
  useEffect(() => {
    setFolded(false);
    if (held) return;
    const timer = window.setTimeout(() => {
      // (Not under the fingers of someone using the keyboard.)
      if (!panel.current?.querySelector(':focus-visible')) setFolded(true);
    }, FOLD_MS);
    return () => window.clearTimeout(timer);
  }, [held, touches]);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  // The chapter and texts change while reading (pages saved, characters
  // found): reading goes on, it is not started again for that.
  const chapterRef = useRef(chapter);
  chapterRef.current = chapter;
  const tRef = useRef(t);
  tRef.current = t;
  const pos = useRef<Position | null>(fromStart ? { page: 0, item: 0 } : null);
  const run = useRef<AbortController | null>(null);
  /** The next chapter, asked for once, and what stops it when the voice is closed. */
  const following = useRef<Promise<Chapter | null> | null>(null);
  const away = useRef<AbortController | null>(null);
  const voices = useRef<VoiceInfo[]>([]);
  /** The language the voices were chosen for. */
  const voicesLang = useRef('');
  /** Pages whose translation this reading has asked for: once each. */
  const translating = useRef(new Set<string>());
  const mark = useRef<HTMLDivElement>(null);

  /** The first bubble on screen (or below it), where reading starts. */
  const fromScreen = useCallback((): Position => {
    const list = pagesRef.current;
    for (const [i, p] of list.entries()) {
      const r = document.getElementById(`page-${p.index}`)?.getBoundingClientRect();
      if (!r || r.bottom <= 0) continue;
      const k = r.height / p.height;
      const items = readable(p.bubbles, chapter.layout);
      const item = items.findIndex((b) => r.top + (b.y + b.h) * k > 40);
      if (item >= 0) return { page: i, item };
      // A page whose texts are not read yet (a chapter read as it is): from it, once read.
      if (r.top >= 0 || (needsText(p, chapterRef.current) && r.bottom > window.innerHeight * 0.3)) return { page: i, item: 0 };
    }
    // Every page is above the screen (the end of the chapter): on to the next one.
    return { page: getSettings().voiceChain !== false && window.scrollY > window.innerHeight ? list.length : 0, item: 0 };
  }, []);

  /** The first text of the page still on screen (its length when all are above it). */
  const itemOnScreen = (p: Page, items: Bubble[]): number => {
    const r = document.getElementById(`page-${p.index}`)?.getBoundingClientRect();
    if (!r) return 0;
    const k = r.height / p.height;
    const i = items.findIndex((b) => r.top + (b.y + b.h) * k > 40);
    return i < 0 ? items.length : i;
  };

  const onScreen = (p: Page, b: Bubble) => {
    const r = document.getElementById(`page-${p.index}`)?.getBoundingClientRect();
    if (!r) return false;
    const k = r.height / p.height;
    const top = r.top + b.y * k;
    return top + b.h * k > 0 && top < window.innerHeight;
  };

  /** Brings a place of the screen (its distance from the top) to the reading place; how long it takes (ms). */
  const bring = (y: number): number => {
    const by = y - window.innerHeight * 0.42;
    // Far below, the drawings on the way are gone through, not jumped over; back up, at once.
    const time = by > 0 ? glideTime(by, window.innerHeight) : 520;
    glideTo(window.scrollY + by, time);
    return document.hidden ? 0 : time;
  };

  /** A page without a bubble to read: its middle at the reading place. */
  const showPage = (p: Page): number => {
    const r = document.getElementById(`page-${p.index}`)?.getBoundingClientRect();
    if (!r) return 0;
    setNow(null);
    return bring(r.top + r.height / 2);
  };

  const scrollTo = (p: Page, b: Bubble): number => {
    const r = document.getElementById(`page-${p.index}`)?.getBoundingClientRect();
    if (!r) return 0;
    return bring(r.top + (b.y + b.h / 2) * (r.height / p.height));
  };

  const scrollToRef = useRef(scrollTo);
  scrollToRef.current = scrollTo;

  /** The next chapter, brought (imported, translated) while this one is read. */
  const bringFollowing = useCallback((): Promise<Chapter | null> => {
    if (!following.current) {
      const job = bringNext(chapterRef.current, away.current?.signal ?? new AbortController().signal).then(async (next) => {
        if (next) await makeReady(next);
        return next;
      });
      following.current = job;
      // Asked again at the end of the chapter if it failed (no network for a moment).
      job.catch(() => {
        if (following.current === job) following.current = null;
      });
    }
    return following.current;
  }, []);

  const play = useCallback(async () => {
    run.current?.abort();
    const ctrl = new AbortController();
    run.current = ctrl;
    const { signal } = ctrl;
    let chapter = chapterRef.current;
    const t = tRef.current;
    // A chapter read as it is: its texts are said in the language they are in.
    let lang = chapter.targetLang;
    if (chapter.raw) {
      try {
        lang = await textLanguage(chapter, pagesRef.current, signal);
      } catch {
        if (signal.aborted) return;
      }
      chapter = { ...chapter, sourceLang: lang, targetLang: lang };
    }
    if (voices.current.length === 0 || voicesLang.current !== lang) {
      voices.current = voicesFor(await loadVoices(), lang);
      voicesLang.current = lang;
      logInfo('voix', `Lecture à voix haute : ${voices.current.length} voix pour « ${lang} »`, {
        voix: voices.current.map((v) => `${v.voice.name}${v.gender ? ` (${v.gender === 'female' ? 'F' : 'H'})` : ''}`).join(', ').slice(0, 300),
      });
    }
    if (signal.aborted) return;
    // Expressive voices (ElevenLabs, NVIDIA), sounds and ambience, or the device's voices.
    const engine = getSettings().voiceEngine;
    const dub = dubActive();
    const magpie = magpieReady(chapter.targetLang);
    const fx = soundsActive();
    const staged = engine !== 'device' && (dub || magpie || googleReady() || fx.sfx || fx.ambience);
    if (staged) applyVolumes();
    // A voice that failed for good (credits spent, key refused) is left for the next one.
    let elevenOff = false;
    let magpieOff = false;
    let googleOff = false;
    // Google's voices come back by themselves after a rest (too many requests in a minute): said once.
    let toldRest = false;
    const mix = engine === 'mix';
    /** Who says a line: ElevenLabs, NVIDIA's voices, Google's, or the device's. */
    const providerFor = (b: Bubble): Server | 'device' => {
      const nv = magpie && !magpieOff;
      // The three sources (and Google's four voices): each character's own (mix.ts).
      if (mix) return mixProvider(chapter.title, b, { eleven: dub && !elevenOff, magpie: nv, google: !googleOff && googleReady(), lang: chapter.targetLang, device: voices.current });
      if (engine === 'eleven' && dub && !elevenOff) {
        // Credits saved: ElevenLabs for the main characters, NVIDIA for the others and the narration.
        if (getSettings().eleven.mixNvidia && nv && !isMainCharacter(chapter.title, b)) return 'magpie';
        return 'eleven';
      }
      return engine !== 'device' && nv ? 'magpie' : 'device';
    };
    const audioFor = (prov: Server, p: Page, b: Bubble, asked: Asked) =>
      prov === 'eleven' ? lineAudio(chapter, p, b, asked) : prov === 'google' ? googleLine(chapter, p, b, asked) : magpieLine(chapter, p, b, asked);
    /** The sound of a line, waited for now; one kept that cannot be read is made again. */
    const bufferOf = async (prov: Server, p: Page, b: Bubble): Promise<AudioBuffer | undefined> => {
      for (let tries = 0; ; tries++) {
        const line = await audioFor(prov, p, b, { signal });
        if (!line) return undefined;
        try {
          return await decode(line.key, line.bytes);
        } catch (err) {
          if (tries > 0 || signal.aborted) throw err;
          logWarn('voix', `Réplique gardée illisible, refaite : ${(err as Error).message.slice(0, 100)}`);
          await dropClip(line.key);
        }
      }
    };
    /** Pages nobody translates (stopped, or failed): their translation is asked for, once. */
    const translate = async (from: number) => {
      if (chapter.raw || isRunning(chapter.id)) return;
      const todo = pagesRef.current.slice(from).filter((x) => x.status !== 'done' && !translating.current.has(x.id));
      if (todo.length === 0) return;
      for (const x of todo) translating.current.add(x.id);
      logInfo('voix', `Lecture à voix haute : ${todo.length} page(s) pas encore traduites, traduction demandée`);
      for (const x of todo) if (x.status === 'error') await patchPage(x.id, { status: 'pending', error: undefined });
      void startChapter(chapter.id, { pageIds: todo.map((x) => x.id) });
    };
    // Started from what is on screen: once the texts of that page are read, from the first one shown.
    let aim = pos.current === null;
    let { page, item } = pos.current ?? fromScreen();
    await translate(page);
    if (signal.aborted) return;
    if (dub && (engine === 'eleven' || mix)) {
      // What the rest of the chapter costs, against the credits left.
      void accountCredits().then((c) => {
        if (!c || signal.aborted) return;
        const need = estimateCost(pagesRef.current, page, (b) => providerFor(b) === 'eleven');
        if (need > c.left) setNotice(t(magpie ? 'reader.voice.credits.lowNvidia' : 'reader.voice.credits.low', { need, left: c.left }));
      });
    }
    const sayWithDevice = async (p: Page, b: Bubble) => {
      const text = spokenText(b.translation, chapter.targetLang, chapter.title);
      // With the three sources, the device's natural voices only (not the robotic ones).
      const natural = mix ? naturalVoices(voices.current) : [];
      const pick =
        (mix ? mixDevicePick(chapter.title, b, voices.current) : undefined) ??
        voiceForSpeaker(chapter.title, speakerOfBubble(b, chapter.title), b.gender, natural.length > 0 ? natural : voices.current, b.speaker);
      const acting = p.direction?.lines[b.id]?.tags ? actingFor(chapter, p, b, 'device') : undefined;
      await speak(text, chapter.targetLang, prosody(text, b.kind, pick, acting), getSettings().voiceRate, signal);
    };
    /** Something is left of it to say (a site's address lettered on the page is not read). */
    const sayable = (b: Bubble) => !b.hidden && spokenText(b.translation, chapter.targetLang, chapter.title) !== '';
    /** The sounds of the page that come before the text `before` ("" = after its last text). */
    const playCues = async (p: Page, before: string) => {
      if (!fx.sfx) return;
      for (const cue of p.direction?.sounds ?? []) {
        if (cue.before !== before || signal.aborted) continue;
        // A sound still being made is not waited for long: the reading goes on.
        const bytes = await Promise.race([soundAudio('sfx', cue.sound), new Promise<undefined>((r) => setTimeout(() => r(undefined), 1500))]);
        if (!bytes || signal.aborted) continue;
        try {
          const length = playEffect(await decode(clipKey('sfx', cue.sound), bytes), SOUNDS[cue.sound]?.gain ?? 1);
          await new Promise((r) => setTimeout(r, Math.min(length * 600, 900)));
        } catch {
          /* undecodable sound: skipped */
        }
      }
    };
    // What the pages before had playing: a fight's music is taken up again after
    // a pause, or when reading starts in the middle of the fight.
    let { id: scene, calm } = sceneAfter(pagesRef.current.slice(Math.max(0, page - SCENE_PAGES), page).map((x) => x.direction));
    /** Pages whose direction failed, already said on screen. */
    const warned = new Set<string>();
    /** The sound of an ambience; for a fight the app's own music when there is no other (music.ts). */
    const ambienceSound = async (id: string): Promise<AudioBuffer | undefined> => {
      const made = soundAudio('ambience', id);
      // One still being made (half a minute) serves the next fight.
      const bytes = await (id === FIGHT ? within(made, 1200, () => undefined) : made);
      return bytes ? decode(clipKey('ambience', id), bytes) : id === FIGHT ? combatMusic() : undefined;
    };
    /** Plays the ambience of the scene (which may change while it is made). */
    const setScene = () => {
      const id = scene;
      if (id === currentAmbience()) return;
      if (!id) return setAmbience(null);
      ambienceSound(id).then(
        (buffer) => {
          if (signal.aborted || scene !== id) return;
          // No sound for this scene: silence rather than the one of the scene before.
          setAmbience(buffer ? id : null, buffer, AMBIENCES[id]?.gain ?? 1);
        },
        (err: Error) => logWarn('voix', `Ambiance « ${id} » non jouée : ${err.message.slice(0, 120)}`),
      );
    };
    /** The ambience of the page: kept when the page says nothing of it; the combat music goes on through a pause in a fight. */
    const ambienceOf = (p: Page) => {
      if (!fx.ambience) return;
      const next = nextAmbience(scene, pageAmbience(p.direction), calm);
      calm = next.calm;
      if (next.id !== undefined) scene = next.id === 'none' ? null : next.id;
      setScene();
    };
    /** The others saying a bubble with several tails, each as a line of their own. */
    const chorusOf = (b: Bubble): Bubble[] => (b.chorus ?? []).map((speaker) => ({ ...b, speaker, gender: undefined, chorus: undefined }));
    /** Pages made ready ahead, as they came out (the copies in hand follow a moment later, or came first: told with another page). */
    const ready = new Map<string, Page>();
    const pageAt = (i: number): Page | undefined => {
      const p = pagesRef.current[i];
      const made = p && ready.get(p.id);
      return made && (!staged || needsDirection(p) || (!needsDirection(made) && !made.direction?.partial)) ? made : p;
    };
    /** Who waits to know the lines of a long page, told part by part. */
    const listening = new Map<string, (d: Page) => void>();
    const onPart = (d: Page) => {
      ready.set(d.id, d);
      listening.get(d.id)?.(d);
    };
    /** Who says a line, and how, is known on this copy of its page. */
    const knows = (d: Page | undefined, b: Bubble | undefined): d is Page => Boolean(d?.direction && (!d.direction.partial || !b || d.direction.lines[b.id]));
    /** The page once who says `b` is known, or as it is after `ms`: the job goes on. */
    const heard = async (waited: Page, b: Bubble | undefined, job: Promise<Page>, ms: number): Promise<Page> => {
      const made = ready.get(waited.id);
      if (made?.direction?.partial && knows(made, b)) return made;
      const early = new Promise<Page>((resolve) => listening.set(waited.id, (d) => knows(d, b) && resolve(d)));
      try {
        return await within(Promise.race([job, early]), ms, () => ready.get(waited.id) ?? waited);
      } finally {
        listening.delete(waited.id);
      }
    };
    /**
     * The pages around one. Sites cut a webtoon anywhere: a bubble, or the
     * one who says it, can be past the cut; and the few lines of a page are
     * told to the AI with those before and after them.
     */
    const aroundOf = (i: number, prev = pageAt(i - 1)): Around => {
      const earlier: Page[] = [];
      for (let j = Math.max(0, i - SCENE_PAGES); j < i; j++) {
        const p = pageAt(j);
        if (p) earlier.push(p);
      }
      const later: Page[] = [];
      for (let j = i + 1; j <= i + PAGES_AFTER; j++) {
        const p = pageAt(j);
        if (!p || p.status !== 'done' || needsText(p, chapter)) break;
        later.push(p);
      }
      return { prev, next: pageAt(i + 1), earlier, later, onPart };
    };
    /** Sounds and the next lines made ahead, while this one is said: those of page `index` from `from`, then those of the pages after it. */
    const prepare = (index: number, from: number) => {
      let left = LINES_AHEAD;
      let rank = 1;
      for (let i = index; left > 0; i++) {
        const p = pageAt(i);
        if (!p || p.status !== 'done' || (i > index && (needsText(p, chapter) || (staged && needsDirection(p))))) return;
        if (fx.sfx) for (const cue of p.direction?.sounds ?? []) void soundAudio('sfx', cue.sound);
        // The music of a fight to come, ready as it begins.
        const wanted = fx.ambience ? pageAmbience(p.direction) : undefined;
        if (wanted && wanted !== 'none') void ambienceSound(wanted).catch(() => undefined);
        const lines = readable(p.bubbles, chapter.layout).slice(i === index ? from : 0).filter(sayable);
        for (const b of lines.slice(0, left)) {
          // Who says it is being asked: not with the voice of another.
          if (p.direction?.partial && !knows(p, b)) return;
          left--;
          for (const part of [b, ...chorusOf(b)]) {
            const prov = providerFor(part);
            if (prov === 'device') continue;
            const made = audioFor(prov, p, part, { signal, rank });
            // The very next one, ready to be said at once: a sentence goes on without a gap.
            if (rank === 1) {
              void made
                .then((line) => line && decode(line.key, line.bytes))
                .then((buffer) => buffer && !signal.aborted && readyLine({ buffer, rate: rateOf(), acting: actingFor(chapter, p, part, prov) }))
                .catch(() => undefined);
            } else void made.catch(() => undefined);
          }
          rank++;
        }
      }
    };
    /** Pages being made ready, or that were (or failed: made when their turn comes). */
    const started = new Set<string>();
    let looking = 0;
    /** The next page to make ready, close enough to the one read; -1 when there is none for now. */
    const nextToPrepare = (): number => {
      let lines = 0;
      for (let i = page + 1; i <= page + PAGES_AHEAD && lines < LINES_READY; i++) {
        const p = pageAt(i);
        if (!p || p.status !== 'done') return -1;
        if (!started.has(p.id) && (needsText(p, chapter) || (staged ? needsDirection(p) : needsSpeakers(p)))) return i;
        lines += readable(p.bubbles, chapter.layout).length;
      }
      return -1;
    };
    /** The next pages made ready while this one is read: their texts, who says them. */
    const lookAhead = async () => {
      // The texts of a chapter read as it is are read by the phone: one page at a time.
      if (looking >= (chapter.raw ? 1 : PAGES_AT_ONCE)) return;
      looking++;
      try {
        for (let i = nextToPrepare(); i >= 0 && !signal.aborted; i = nextToPrepare()) {
          let p = pageAt(i)!;
          started.add(p.id);
          try {
            if (needsText(p, chapter)) p = await ensureText(p, chapter, lang, aroundOf(i));
            if (signal.aborted) return;
            if (staged ? needsDirection(p) : needsSpeakers(p)) p = await (staged ? ensureDirection : ensureSpeakers)(p, chapter, signal, aroundOf(i));
            ready.set(p.id, p);
          } catch {
            /* made when its turn comes */
          }
        }
      } finally {
        looking--;
      }
    };
    /** How fast a line is played: the lines are made at their own speed, the reading speed is given here (the voice as high as it was). */
    const rateOf = () => Math.min(1.6, Math.max(0.7, getSettings().voiceRate));
    /** The lines of the others saying the bubble with its speaker (those that could be made). */
    const chorusLines = async (p: Page, b: Bubble): Promise<Spoken[]> => {
      const parts = await Promise.all(
        chorusOf(b).map(async (part): Promise<Spoken | undefined> => {
          const prov = providerFor(part);
          // The device's voices cannot speak at once: the speaker alone says it.
          if (prov === 'device') return undefined;
          try {
            const buffer = await bufferOf(prov, p, part);
            return buffer ? { buffer, rate: rateOf(), acting: actingFor(chapter, p, part, prov) } : undefined;
          } catch {
            return undefined;
          }
        }),
      );
      return parts.filter((x): x is Spoken => x !== undefined);
    };
    /**
     * Says a line with a voice made on a server, with the others of a bubble
     * with several tails at the same time; false when that voice could not say
     * it. `begun`: it starts to be heard.
     */
    const sayWith = async (prov: Server, p: Page, b: Bubble, begun: () => void): Promise<boolean> => {
      const late = () => {
        throw new Error(`pas de réponse en ${LINE_MS / 1000} s`);
      };
      const [buffer, others] = await within(Promise.all([bufferOf(prov, p, b), chorusLines(p, b)]), LINE_MS, late);
      if (!buffer || signal.aborted) return false;
      begun();
      await playTogether([{ buffer, rate: rateOf(), acting: actingFor(chapter, p, b, prov) }, ...others], signal);
      return true;
    };
    const turnOf = (b: Bubble): Turn => {
      const key = speakerOfBubble(b, chapter.title);
      return { text: b.translation, key, told: key === '' };
    };
    /** The silence after a line, by the one that comes next (on its page, else on the next ones). */
    const pauseFor = (p: Page, b: Bubble): number => {
      const end = b.y + b.h;
      let next: (Turn & { apart: number }) | undefined;
      let below = (p.height - end) / p.width;
      for (let i = page; !next && i <= page + PAGES_AFTER; i++) {
        const q = i === page ? p : pageAt(i);
        if (!q || q.status !== 'done') break;
        const lines = readable(q.bubbles, chapter.layout).filter(sayable);
        const after = lines[i === page ? lines.findIndex((x) => x.id === b.id) + 1 : 0];
        if (after) next = { ...turnOf(after), apart: Math.max(0, i === page ? (after.y - end) / p.width : below + after.y / q.width) };
        else if (i > page) below += q.height / q.width;
      }
      return pauseAfter(turnOf(b), next) / rateOf();
    };
    /** The page said before, with who says what in it. */
    let last: Page | undefined;
    /** Pages gone through, and those passed because they are not translated. */
    let passed = 0;
    let skipped = 0;
    if (fx.ambience) setScene();
    while (page < pagesRef.current.length) {
      // The next chapter is brought while the last part of this one is read.
      if (getSettings().voiceChain !== false && getSleep() !== 'chapter' && pagesRef.current.length - page <= Math.max(4, pagesRef.current.length * 0.4)) {
        void bringFollowing().catch(() => undefined);
      }
      let p = pagesRef.current[page];
      // A page still being translated: its turn comes once it is done. One
      // nobody translates is asked for once, then passed.
      if (p.status !== 'done') await translate(page);
      if (signal.aborted) return;
      p = pagesRef.current[page];
      let shown = false;
      while (p.status !== 'done' && p.status !== 'error' && isRunning(chapter.id)) {
        setStatus(t('reader.voice.waiting', { page: p.index + 1 }));
        // The page waited for is on screen.
        if (!shown) {
          shown = true;
          showPage(p);
        }
        await new Promise((r) => setTimeout(r, 1000));
        if (signal.aborted) return;
        p = pagesRef.current[page];
      }
      const around = aroundOf(page, last ?? pageAt(page - 1));
      /** Who speaks on this page, being asked. */
      let directing: Promise<Page> | undefined;
      if (needsText(p, chapter)) {
        // A chapter read as it is: the texts of the page read on the device first.
        setStatus(t('reader.voice.reading'));
        try {
          p = await ensureText(p, chapter, lang, around, signal);
          if (aim) item = itemOnScreen(p, readable(p.bubbles, chapter.layout));
        } catch (err) {
          if (signal.aborted) return;
          logWarn('voix', `Texte de la page ${p.index + 1} non lu : ${(err as Error).message.slice(0, 140)}`);
        }
      }
      aim = false;
      if (staged && needsDirection(p)) {
        // Who speaks and how, the sounds and the ambience (the AI, once per page).
        setStatus(t('reader.voice.direction'));
        const lines = readable(p.bubbles, chapter.layout);
        const told = lines.length === 0 || lines.some((b) => b.kind && (b.speaker || b.kind === 'narration' || b.kind === 'sign'));
        try {
          const job = ensureDirection(p, chapter, signal, { ...around, soon: true, from: lines[item]?.id });
          // What comes too late for the first lines serves the next ones (see latest).
          job.then((d) => ready.set(d.id, d)).catch(() => undefined);
          directing = job;
          p = await heard(p, lines[item], job, told ? DIRECTION_MS : SPEAKERS_MS);
        } catch {
          if (signal.aborted) return;
        }
        // The AI could not say who speaks: said on screen (why is in the log).
        if (p.direction?.missed && !told && !warned.has(p.id)) {
          warned.add(p.id);
          setNotice(t('reader.voice.direction.missed', { page: p.index + 1 }));
        }
      } else if (!staged && needsSpeakers(p)) {
        setStatus(t('reader.voice.cast'));
        try {
          const waited: Page = p;
          const job = ensureSpeakers(waited, chapter, signal, around);
          job.then((d) => ready.set(d.id, d)).catch(() => undefined);
          p = await within(job, SPEAKERS_MS, () => waited);
        } catch {
          if (signal.aborted) return;
        }
      }
      setStatus(null);
      if (signal.aborted) return;
      if (!ready.has(p.id) || !needsDirection(p)) ready.set(p.id, p);
      // The next pages are prepared while this one is read.
      for (let i = 0; i < PAGES_AT_ONCE; i++) void lookAhead();
      let staging = p.direction;
      ambienceOf(p);
      const items = readable(p.bubbles, chapter.layout);
      prepare(page, item);
      // A page without text: shown for a moment as the reading goes on to
      // the next one (it stayed on the last bubble read, as if stuck).
      if (items.length === 0 && p.status === 'done') {
        pos.current = { page, item: 0 };
        const move = showPage(p);
        await new Promise((r) => setTimeout(r, Math.max(PICTURE_MS, move + 500)));
        if (signal.aborted) return;
      }
      for (; item < items.length; item++) {
        // Who says it and how, found since this page began (or being found: a long page is told part by part).
        const latest = pageAt(page);
        if (latest && latest.id === p.id) p = latest;
        if (directing && p.direction?.partial && !knows(p, items[item])) {
          setStatus(t('reader.voice.direction'));
          p = await heard(p, items[item], directing, SPEAKERS_MS).catch(() => p);
          setStatus(null);
          if (signal.aborted) return;
        }
        if (p.direction && p.direction !== staging) {
          staging = p.direction;
          ambienceOf(p);
        }
        pos.current = { page, item };
        // The sleep timer: the voice stops here, and the phone can go to sleep.
        if (sleepDue()) {
          setSleep(null);
          setNotice(t('reader.voice.slept'));
          setState('pause');
          return;
        }
        const b = p.bubbles.find((x) => x.id === items[item].id) ?? items[item];
        // A sound effect after all: heard, not read out. Nothing of it to say: passed.
        if (!sayable(b)) continue;
        const key = speakerOfBubble(b, chapter.title);
        await playCues(p, b.id);
        if (signal.aborted) return;
        setNow({ page: p, bubble: b, key });
        const move = scrollTo(p, b);
        // Far from the last one: said as it comes into view, not before.
        if (move > 700) {
          await new Promise((r) => setTimeout(r, move * 0.65));
          if (signal.aborted) return;
        }
        const prov = providerFor(b);
        if (prov !== 'device') {
          // A line not made yet takes a moment: said so after a short while.
          const slow = setTimeout(() => setStatus(t('reader.voice.making')), 900);
          const begun = () => {
            clearTimeout(slow);
            setStatus(null);
          };
          prepare(page, item + 1);
          let said = false;
          try {
            said = await sayWith(prov, p, b, begun);
          } catch (err) {
            if (signal.aborted) return;
            if (err instanceof ElevenError && (err.code === 'quota' || err.code === 'auth')) {
              elevenOff = true;
              setNotice(t(err.code === 'quota' ? (magpie ? 'reader.voice.eleven.quotaNvidia' : 'reader.voice.eleven.quota') : 'reader.voice.eleven.auth'));
            }
            if (err instanceof MagpieError && err.code === 'auth') {
              magpieOff = true;
              setNotice(t('reader.voice.nvidia.auth'));
            }
            if (err instanceof GoogleError && (err.code === 'auth' || err.code === 'limit')) {
              googleOff = true;
              setNotice(t(err.code === 'limit' ? 'reader.voice.google.limit' : 'reader.voice.google.auth', { error: err.message.slice(0, 90), limit: MONTH_LIMIT.toLocaleString() }));
            }
            // Too many requests: the others read for a minute, then Google's voices again.
            if (err instanceof GoogleError && err.code === 'quota' && !toldRest) {
              toldRest = true;
              setNotice(t('reader.voice.google.quota'));
            }
            logWarn('voix', `Voix ${prov === 'eleven' ? 'ElevenLabs' : prov === 'google' ? 'Google' : 'NVIDIA'} indisponible : ${(err as Error).message.slice(0, 140)}`);
            // The next voice of the chain says this line.
            const again = providerFor(b);
            if (again !== 'device' && again !== prov) said = await sayWith(again, p, b, begun).catch(() => false);
          } finally {
            begun();
          }
          if (signal.aborted) return;
          if (!said) await sayWithDevice(p, b);
        } else await sayWithDevice(p, b);
        if (signal.aborted) return;
        await new Promise((r) => setTimeout(r, pauseFor(p, b)));
        if (signal.aborted) return;
      }
      await playCues(p, '');
      if (signal.aborted) return;
      passed++;
      if (p.status !== 'done') {
        skipped++;
        setNotice(t('reader.voice.page.skipped', { page: p.index + 1 }));
      }
      last = p;
      page++;
      item = 0;
    }
    // The end of the chapter: read, with the way to the next one in view.
    pos.current = null;
    setAmbience(null);
    setNow(null);
    const tail = pagesRef.current[pagesRef.current.length - 1];
    if (tail) savePosition(chapter.id, { page: tail.index, offset: 1, ratio: 1, finished: true });
    glideTo(document.documentElement.scrollHeight, 900);
    const stop = (message: string) => {
      setState('pause');
      setStatus(message);
    };
    if (getSleep() === 'chapter') {
      setSleep(null);
      return stop(t('reader.voice.slept'));
    }
    // Nothing of it is translated (no network, a refused key): not one chapter after the other in silence.
    if (passed > 0 && skipped === passed) return stop(t('reader.voice.untranslated'));
    if (getSettings().voiceChain === false) return stop(t('reader.voice.end'));
    if (unattended()) return stop(t('reader.voice.unattended'));
    // On to the next chapter.
    setStatus(t('reader.voice.following'));
    let next: Chapter | null;
    try {
      next = await bringFollowing();
    } catch (err) {
      if (signal.aborted) return;
      const error = (err as Error).message.slice(0, 120);
      logWarn('voix', `Chapitre suivant non récupéré : ${error}`);
      setNotice(t('reader.voice.following.failed', { error }));
      return stop(t('reader.voice.end'));
    }
    if (signal.aborted) return;
    if (!next) return stop(t('reader.voice.end.last'));
    const ref = seriesOf(next.title);
    setStatus(t('reader.voice.following.in', { title: ref.number !== null ? ref.number : next.title }));
    await new Promise((r) => setTimeout(r, NEXT_MS));
    if (signal.aborted) return;
    logInfo('voix', `Lecture à voix haute : suite avec « ${next.title} »`);
    readOn(next.id);
    navigate(`/read/${encodeURIComponent(next.id)}`);
  }, [fromScreen, bringFollowing]);

  // What is under way for the next chapter stops when the voice is closed.
  useEffect(() => {
    const ctrl = new AbortController();
    away.current = ctrl;
    return () => {
      ctrl.abort();
      following.current = null;
    };
  }, []);

  // Nobody touches the screen while the voice reads: it stays on (the phone
  // went to sleep in the middle of a chapter, and the voice with it). Locked
  // by the reader, or another app opened: the voice goes on, as a podcast.
  useEffect(() => {
    if (state !== 'play') return;
    const letSleep = keepScreenOn();
    const letGo = keepVoice();
    return () => {
      letSleep();
      letGo();
    };
  }, [state]);

  // Starts on mount (the tap that opened it unlocked the speech), stops on unmount.
  useEffect(() => {
    if (state === 'play') void play();
    else {
      run.current?.abort();
      stopSpeaking();
      stopStage();
    }
  }, [state, play]);
  useEffect(
    () => () => {
      run.current?.abort();
      stopSpeaking();
      stopStage();
    },
    [],
  );

  // Back in the app: the bubble being said is on screen again.
  const nowRef = useRef(now);
  nowRef.current = now;
  useEffect(() => {
    const onShow = () => {
      const at = nowRef.current;
      if (document.visibilityState === 'visible' && stateRef.current === 'play' && at) scrollToRef.current(at.page, at.bubble);
    };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);

  // The frame around the bubble said, kept on it while the page moves.
  useEffect(() => {
    if (!now) return;
    let frame = 0;
    const place = () => {
      frame = requestAnimationFrame(place);
      const el = mark.current;
      const r = document.getElementById(`page-${now.page.index}`)?.getBoundingClientRect();
      if (!el || !r) return;
      const k = r.width / now.page.width;
      const box = now.bubble.area ?? now.bubble;
      const pad = 8;
      el.style.transform = `translate(${r.left + box.x * k - pad}px, ${r.top + box.y * k - pad}px)`;
      el.style.width = `${box.w * k + pad * 2}px`;
      el.style.height = `${box.h * k + pad * 2}px`;
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [now]);

  /** Reads from a place of the chapter (always from a tap or a key: the sound is opened by it). */
  const readFrom = (at: Position) => {
    unlockSpeech();
    unlockStage();
    setStatus(null);
    pos.current = at;
    if (stateRef.current === 'play') void play();
    else setState('play');
  };
  const readFromRef = useRef(readFrom);
  readFromRef.current = readFrom;

  // A tap on a bubble: the voice goes on from it (the tap opened the sheet to
  // edit it, and the voice stopped). Seen before the page's own listeners.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const el = target?.closest('[id^="page-"]');
      if (!el || target?.closest('button, a')) return;
      const list = pagesRef.current;
      const page = list.findIndex((p) => `page-${p.index}` === el.id);
      if (page < 0) return;
      const r = el.getBoundingClientRect();
      const k = r.width / list[page].width;
      const item = bubbleAt(readable(list[page].bubbles, chapterRef.current.layout), (e.clientX - r.left) / k, (e.clientY - r.top) / k, 10 / k);
      if (item < 0) return;
      e.stopPropagation();
      readFromRef.current({ page, item });
    };
    // Someone is there: the chapters can go on. A finger on the page also has the last word on the scroll.
    const onTouch = () => {
      noteTouch();
      stopGliding();
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener('pointerdown', onTouch, { passive: true });
    window.addEventListener('wheel', onTouch, { passive: true });
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('pointerdown', onTouch);
      window.removeEventListener('wheel', onTouch);
      stopGliding();
    };
  }, []);

  const toggle = () => {
    if (state === 'play') return setState('pause');
    unlockSpeech();
    unlockStage();
    setStatus(null);
    // Scrolled away while paused: reading goes on from what is on screen.
    const p = pos.current ? pagesRef.current[pos.current.page] : undefined;
    const b = p && pos.current ? readable(p.bubbles, chapter.layout)[pos.current.item] : undefined;
    if (!p || !b || !onScreen(p, b)) pos.current = fromScreen();
    setState('play');
  };

  const step = (by: number) => {
    const cur = pos.current ?? fromScreen();
    let { page, item } = { page: cur.page, item: cur.item + by };
    const list = pagesRef.current;
    while (page >= 0 && page < list.length) {
      const n = readable(list[page].bubbles, chapter.layout).length;
      if (item < 0) {
        page--;
        if (page >= 0) item = readable(list[page].bubbles, chapter.layout).length - 1;
        continue;
      }
      if (item >= n) {
        page++;
        item = 0;
        continue;
      }
      break;
    }
    if (page >= list.length) return;
    readFrom(page < 0 ? { page: 0, item: 0 } : { page, item });
  };

  /** The bubbles of the chapter with their place in time, as if it were a recording. */
  const timeline = () => {
    let time = 0;
    const lines: { page: number; item: number; id: string; at: number }[] = [];
    for (const [page, p] of pagesRef.current.entries())
      for (const [item, b] of readable(p.bubbles, chapter.layout).entries()) {
        lines.push({ page, item, id: b.id, at: time });
        time += sayingTime(b.translation);
      }
    return { lines, length: time };
  };
  /** The progress bar of the lock screen moved: read from the bubble there. */
  const seek = (seconds: number) => {
    const at = timeline().lines.filter((l) => l.at <= seconds).pop();
    if (at) readFrom({ page: at.page, item: at.item });
  };

  // The lock screen and the headphones: what is read, and their buttons.
  const buttons = useRef({ toggle, step, seek, timeline });
  buttons.current = { toggle, step, seek, timeline };
  const cover = chapter.seriesCover ?? chapter.cover;
  useEffect(
    () =>
      showPlaying(
        { title: chapter.title, series: seriesOf(chapter.title).name || chapter.title, cover },
        {
          play: () => stateRef.current === 'pause' && buttons.current.toggle(),
          pause: () => stateRef.current === 'play' && buttons.current.toggle(),
          next: () => buttons.current.step(1),
          previous: () => buttons.current.step(-1),
          seek: (seconds) => buttons.current.seek(seconds),
        },
      ),
    [chapter.title, cover],
  );
  useEffect(() => playingState(state === 'play'), [state]);
  const rate = settings.voiceRate;
  useEffect(() => {
    if (!now) return;
    const { lines, length } = buttons.current.timeline();
    const line = lines.find((l) => l.id === now.bubble.id);
    if (!line) return;
    playingAt(line.at, length, rate);
    setProgress(length > 0 ? line.at / length : 0);
  }, [now, rate]);

  const speed = nearestRate(rate);
  const nextSpeed = () => updateSettings({ voiceRate: RATES[(RATES.indexOf(speed) + 1) % RATES.length] });

  /** The name a character is shown under (a description named later shows the name). */
  const nameOf = (label: string) => castOf(chapter.title).find((m) => m.key === roleOf(chapter.title, { speaker: label }).key)?.label ?? label;
  const one = now
    ? now.key && !now.key.startsWith('?')
      ? (castOf(chapter.title).find((m) => m.key === now.key)?.label ?? roleOf(chapter.title, now.bubble).label ?? now.bubble.speaker!)
      : now.key === '?female'
        ? t('reader.voice.woman')
        : now.key === '?male'
          ? t('reader.voice.man')
          : now.key === '?'
            ? t('reader.voice.someone')
            : t('reader.voice.narrator')
    : null;
  // A bubble with several tails: everyone saying it.
  const who = now && one ? [one, ...(now.bubble.chorus ?? []).map(nameOf)].map(asName).join(' & ') : one;

  const label = who ?? t('reader.voice.on');

  if (!speechAvailable()) {
    return (
      <div className="voice-panel">
        <div className="voice-card glass" role="group" aria-label={t('reader.voice.on')}>
          <div className="voice-now">
            <span className="voice-line">
              <strong>{t('reader.voice.none')}</strong>
            </span>
            <button className="icon-btn" onClick={onClose} aria-label={t('reader.voice.close')}>
              <Icon name="close" size={20} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  /** The line being said, for the reader to say who says it: said again that way when the voice goes on. */
  const said: SaidNow | undefined = now
    ? {
        bubble: now.bubble,
        onChange: (to) => {
          const bubble = { ...now.bubble, ...to };
          setNow({ ...now, bubble, key: speakerOfBubble(bubble, chapter.title) });
          void tellWho(now.page, bubble.id, to);
        },
      }
    : undefined;

  const reading = state === 'play';
  /** Who speaks: the first letter of their name, a book for the narrator. */
  const face = (
    <span className="voice-face" aria-hidden="true">
      {reading && status ? (
        <span className="spinner" />
      ) : !now || now.key === '' ? (
        <Icon name="book" size={folded ? 19 : 24} />
      ) : now.key.startsWith('?') ? (
        <Icon name="chat" size={folded ? 19 : 24} />
      ) : (
        initial(label)
      )}
    </span>
  );
  const playLabel = reading ? t('reader.auto.pause') : t('reader.voice.play');

  return (
    <>
      {now && reading && <div ref={mark} className="voice-mark" aria-hidden="true" />}
      <div className="voice-panel" ref={panel} onPointerDown={() => setTouches((n) => n + 1)}>
        {notice && (
          <button className="voice-notice" onClick={() => setNotice(null)} title={t('common.close')}>
            {notice}
          </button>
        )}
        {folded ? (
          <div className="voice-pill glass playing" role="group" aria-label={t('reader.voice.on')}>
            {face}
            <button className="voice-line" onClick={() => setTouches((n) => n + 1)} aria-label={`${label} · ${t('reader.voice.show')}`}>
              <strong>{label}</strong>
              {status && <span>{status}</span>}
            </button>
            <button className="icon-btn voice-toggle" onClick={toggle} aria-label={playLabel} title={playLabel}>
              <Icon name="pause" size={22} />
            </button>
          </div>
        ) : (
          <div className={`voice-card glass ${reading ? 'playing' : ''}`} role="group" aria-label={t('reader.voice.on')}>
            <div className="voice-now">
              {face}
              <button className="voice-line" onClick={() => setCastOpen(true)} title={t('reader.voice.cast.title')}>
                <strong>{label}</strong>
                <span>{status ?? now?.bubble.translation.replace(/\s+/g, ' ').trim()}</span>
              </button>
              <button className="icon-btn" onClick={() => setCastOpen(true)} aria-label={t('reader.voice.cast.title')} title={t('reader.voice.cast.title')}>
                <Icon name="users" size={20} />
              </button>
              <button className="icon-btn" onClick={onClose} aria-label={t('reader.voice.close')} title={t('reader.voice.close')}>
                <Icon name="close" size={20} />
              </button>
            </div>
            <span className="bar" aria-hidden="true">
              <span style={{ transform: `scaleX(${progress})` }} />
            </span>
            <div className="voice-keys">
              <button className="chip" onClick={nextSpeed} aria-label={t('reader.voice.speed', { rate: speed.toLocaleString(settings.uiLang) })} title={t('voice.options.speed')}>
                ×{speed.toLocaleString(settings.uiLang)}
              </button>
              <button className="icon-btn" onClick={() => step(-1)} aria-label={t('reader.voice.prev')} title={t('reader.voice.prev')}>
                <Icon name="previous" size={27} />
              </button>
              <button className="play-disc voice-toggle" onClick={toggle} aria-label={playLabel} title={playLabel}>
                <Icon name={reading ? 'pause' : 'play'} size={29} />
              </button>
              <button className="icon-btn" onClick={() => step(1)} aria-label={t('reader.voice.next')} title={t('reader.voice.next')}>
                <Icon name="next" size={27} />
              </button>
              <button
                className={`icon-btn ${sleep ? 'on' : ''}`}
                onClick={() => setOptionsOpen(true)}
                aria-label={t('voice.options')}
                title={sleep ? `${t('voice.options')} · ${t('voice.options.sleep')}` : t('voice.options')}
              >
                <Icon name="sliders" size={20} />
              </button>
            </div>
          </div>
        )}
      </div>
      {optionsOpen && <VoiceOptions chapter={chapter} onClose={closeOptions} />}
      {castOpen &&
        (getSettings().voiceEngine === 'mix' ? (
          <MixCast chapter={chapter} said={said} onClose={() => setCastOpen(false)} onPause={() => setState('pause')} />
        ) : getSettings().voiceEngine === 'eleven' && dubActive() ? (
          <ElevenCast chapter={chapter} said={said} onClose={() => setCastOpen(false)} onPause={() => setState('pause')} />
        ) : getSettings().voiceEngine !== 'device' && magpieReady(chapter.targetLang) ? (
          <MagpieCast chapter={chapter} said={said} onClose={() => setCastOpen(false)} onPause={() => setState('pause')} />
        ) : (
          <CastDialog
            chapter={chapter}
            said={said}
            voices={voices.current}
            onClose={() => setCastOpen(false)}
            onPause={() => setState('pause')}
          />
        ))}
    </>
  );
}

/**
 * The characters of the series and their voices: each can be given another
 * voice, a higher or lower pitch, or another gender, and heard at once.
 */
function CastDialog({
  chapter,
  said,
  voices: given,
  onClose,
  onPause,
}: {
  chapter: Chapter;
  said?: SaidNow;
  voices: VoiceInfo[];
  onClose: () => void;
  onPause: () => void;
}) {
  const t = useT();
  const [voices, setVoices] = useState(given);
  const [cast, setCast] = useState(() => castOf(chapter.title));
  const refresh = () => setCast(castOf(chapter.title));
  useEffect(() => {
    onPause();
    if (given.length === 0) void loadVoices().then((all) => setVoices(voicesFor(all, chapter.targetLang)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const hear = (key: string, gender: 'male' | 'female' | undefined, label: string) => {
    unlockSpeech();
    stopSpeaking();
    const pick = voiceForSpeaker(chapter.title, key, gender, voices);
    refresh();
    const sample = t('reader.voice.sample', { name: label });
    void speak(sample, chapter.targetLang, pick, getSettings().voiceRate, new AbortController().signal);
  };
  const genderLabel = (g?: string) => (g === 'female' ? 'F' : g === 'male' ? t('reader.voice.man.short') : '?');
  const members = cast.filter((m) => !isNarrator(m.label));
  return (
    <Sheet
      title={t('reader.voice.cast.title')}
      onClose={onClose}
      actions={
        members.length > 0 && (
          <button
            className="btn"
            onClick={() => {
              resetVoices(chapter.title);
              refresh();
            }}
          >
            <Icon name="refresh" size={19} /> {t('reader.voice.cast.reset')}
          </button>
        )
      }
    >
      {said && (
        <SaidLine
          chapter={chapter}
          bubble={said.bubble}
          onChange={(to) => {
            said.onChange(to);
            refresh();
          }}
        />
      )}
      {members.length === 0 && <p className="muted">{t('reader.voice.cast.empty')}</p>}
      <ul className="cast-list">
        {members.map((m) => (
          <li key={m.key}>
            <span className="voice-dot" aria-hidden="true">
              {initial(m.label)}
            </span>
            <span className="cast-name" title={m.label}>
              {asName(m.label)}
            </span>
            <button
              className="chip"
              title={t('reader.voice.cast.gender')}
              onClick={() => {
                const next = m.gender === 'female' ? 'male' : m.gender === 'male' ? undefined : 'female';
                updateMember(chapter.title, m.key, { gender: next, told: next !== undefined, voice: undefined, pitch: undefined });
                refresh();
              }}
            >
              {genderLabel(m.gender)}
            </button>
            <select
              value={m.voice ?? ''}
              aria-label={t('reader.voice.cast.voice')}
              onChange={(e) => {
                updateMember(chapter.title, m.key, { voice: e.target.value || undefined, pitch: m.pitch ?? 1 });
                refresh();
              }}
            >
              <option value="">{t('reader.voice.cast.auto')}</option>
              {voices.map((v) => (
                <option key={v.voice.name} value={v.voice.name}>
                  {v.voice.name.replace(/\s*\(.*\)\s*$/, '')}
                  {v.gender ? ` (${genderLabel(v.gender)})` : ''}
                </option>
              ))}
            </select>
            <Range
              min={0.6}
              max={1.5}
              step={0.05}
              value={m.pitch ?? 1}
              aria-label={t('reader.voice.cast.pitch')}
              onChange={(e) => {
                updateMember(chapter.title, m.key, { pitch: Number(e.target.value), voice: m.voice ?? voiceForSpeaker(chapter.title, m.key, m.gender, voices).voice?.name });
                refresh();
              }}
            />
            <button className="icon-btn" onClick={() => hear(m.key, m.gender, m.label)} aria-label={t('reader.voice.cast.hear')} title={t('reader.voice.cast.hear')}>
              <Icon name="voice" size={18} />
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">{t('reader.voice.cast.hint')}</p>
    </Sheet>
  );
}
