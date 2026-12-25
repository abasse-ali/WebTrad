import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { MessageKey } from '../i18n';
import { useT } from '../i18n';
import { castOf, isNarrator, resetVoices, roleOf, updateMember } from '../lib/cast';
import { logInfo } from '../lib/log';
import { bringNext, makeReady } from '../lib/batch';
import { glideTime, glideTo, stopGliding } from '../lib/glide';
import { keepVoice } from '../lib/keepalive';
import { playingAt, playingState, sayingTime, showPlaying } from '../lib/nowplaying';
import { ensureText, isRunning, needsText, textLanguage } from '../lib/pipeline';
import { savePosition } from '../lib/progress';
import { keepScreenOn } from '../lib/screen';
import { seriesOf } from '../lib/series';
import { getSettings, updateSettings, useSettings } from '../lib/settings';
import { bubbleAt, ensureSpeakers, needsSpeakers, readable } from '../lib/speakers';
import { ensureDirection, needsDirection } from '../lib/direction';
import { accountCredits, dubActive, estimateCost, googleLine, googleReady, isMainCharacter, lineAudio, magpieLine, magpieReady, soundAudio, soundsActive } from '../lib/dub';
import { GoogleError, MONTH_LIMIT } from '../lib/google';
import { ElevenError } from '../lib/eleven';
import { MagpieError } from '../lib/magpie';
import { mixDevicePick, mixProvider, naturalVoices } from '../lib/mix';
import { MagpieCast } from './MagpieCast';
import { MixCast } from './MixCast';
import { AMBIENCES, SOUNDS, clipKey, nextAmbience, pageAmbience } from '../lib/sfx';
import { applyVolumes, currentAmbience, decode, playEffect, playTogether, setAmbience, stopStage, unlockStage } from '../lib/stage';
import { getSleep, noteTouch, readOn, setSleep, sleepDue, unattended, useSleep } from '../lib/voicerun';
import { logWarn } from '../lib/log';
import { navigate } from '../router';
import { ElevenCast } from './ElevenCast';
import type { Bubble, Chapter, Page } from '../lib/types';
import {
  loadVoices,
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
import { Icon } from './Icon';
import { VoiceOptions } from './VoiceOptions';

/** Rates of the voices offered by the − and + buttons. */
const RATES = [0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];
/** Silence between two bubbles (ms). */
const GAP_MS = 280;
/** How long a page without text stays at the reading place before the next one. */
const PICTURE_MS = 1500;
/** Lines made ahead of the one being said, and pages whose texts and speakers are found ahead. */
const LINES_AHEAD = 4;
const PAGES_AHEAD = 2;
/** How long the end of a chapter shows before the next one opens. */
const NEXT_MS = 2500;

/** The voices made on a server. */
type Server = 'eleven' | 'magpie' | 'google';

type Position = { page: number; item: number };

/** A colour of its own for each character (the chip in the bar, the frame on the page). */
function hueOf(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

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
    const google = googleReady();
    const fx = soundsActive();
    const staged = engine !== 'device' && (dub || magpie || google || fx.sfx || fx.ambience);
    if (staged) applyVolumes();
    // A voice that failed for good (credits spent, key refused) is left for the next one.
    let elevenOff = false;
    let magpieOff = false;
    let googleOff = false;
    const mix = engine === 'mix';
    /** Who says a line: ElevenLabs, NVIDIA's voices, Google's, or the device's. */
    const providerFor = (b: Bubble): Server | 'device' => {
      const nv = magpie && !magpieOff;
      // The three sources (and Google's four voices): each character's own (mix.ts).
      if (mix) return mixProvider(chapter.title, b, { eleven: dub && !elevenOff, magpie: nv, google: google && !googleOff, lang: chapter.targetLang, device: voices.current });
      if (engine === 'eleven' && dub && !elevenOff) {
        // Credits saved: ElevenLabs for the main characters, NVIDIA for the others and the narration.
        if (getSettings().eleven.mixNvidia && nv && !isMainCharacter(chapter.title, b)) return 'magpie';
        return 'eleven';
      }
      return engine !== 'device' && nv ? 'magpie' : 'device';
    };
    const audioFor = (prov: Server, p: Page, b: Bubble, s?: AbortSignal) =>
      prov === 'eleven' ? lineAudio(chapter, p, b, s) : prov === 'google' ? googleLine(chapter, p, b, s) : magpieLine(chapter, p, b, s);
    // Started from what is on screen: once the texts of that page are read, from the first one shown.
    let aim = pos.current === null;
    let { page, item } = pos.current ?? fromScreen();
    if (dub && (engine === 'eleven' || mix)) {
      // What the rest of the chapter costs, against the credits left.
      void accountCredits().then((c) => {
        if (!c || signal.aborted) return;
        const need = estimateCost(pagesRef.current, page, (b) => providerFor(b) === 'eleven');
        if (need > c.left) setNotice(t(magpie ? 'reader.voice.credits.lowNvidia' : 'reader.voice.credits.low', { need, left: c.left }));
      });
    }
    const sayWithDevice = async (b: Bubble) => {
      const text = spokenText(b.translation, chapter.targetLang, chapter.title);
      // With the three sources, the device's natural voices only (not the robotic ones).
      const natural = mix ? naturalVoices(voices.current) : [];
      const pick =
        (mix ? mixDevicePick(chapter.title, b, voices.current) : undefined) ??
        voiceForSpeaker(chapter.title, speakerOfBubble(b, chapter.title), b.gender, natural.length > 0 ? natural : voices.current, b.speaker);
      await speak(text, chapter.targetLang, prosody(text, b.kind, pick), getSettings().voiceRate, signal);
    };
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
    /** The ambience asked for last (it may still be being made), and the calm pages since the last fight. */
    let scene: string | null = currentAmbience();
    /** Pages whose direction failed, already said on screen. */
    const warned = new Set<string>();
    let calm = 0;
    /** The ambience of the page: kept when the page says nothing of it; the combat music goes on through a pause in a fight. */
    const ambienceOf = (p: Page) => {
      if (!fx.ambience) return;
      const next = nextAmbience(scene, pageAmbience(p.direction), calm);
      calm = next.calm;
      const id = next.id;
      if (id === undefined || id === (scene ?? 'none')) return;
      if (id === 'none') {
        scene = null;
        return setAmbience(null);
      }
      scene = id;
      void soundAudio('ambience', id).then(async (bytes) => {
        if (!bytes || signal.aborted || scene !== id) return;
        setAmbience(id, await decode(clipKey('ambience', id), bytes), AMBIENCES[id]?.gain ?? 1);
      });
    };
    /** The others saying a bubble with several tails, each as a line of their own. */
    const chorusOf = (b: Bubble): Bubble[] => (b.chorus ?? []).map((speaker) => ({ ...b, speaker, gender: undefined, chorus: undefined }));
    /** Pages made ready ahead, as they came out (the copies in hand follow a moment later). */
    const ready = new Map<string, Page>();
    const pageAt = (i: number): Page | undefined => {
      const p = pagesRef.current[i];
      return p && (ready.get(p.id) ?? p);
    };
    /** Sounds and the next lines made ahead, while this one is said: those of page `index` from `from`, then those of the pages after it. */
    const prepare = (index: number, from: number) => {
      let left = LINES_AHEAD;
      for (let i = index; left > 0; i++) {
        const p = pageAt(i);
        if (!p || p.status !== 'done' || (i > index && (needsText(p, chapter) || (staged && needsDirection(p))))) return;
        if (fx.sfx) for (const cue of p.direction?.sounds ?? []) void soundAudio('sfx', cue.sound);
        const lines = readable(p.bubbles, chapter.layout).slice(i === index ? from : 0);
        for (const b of lines.slice(0, left)) {
          left--;
          for (const part of [b, ...chorusOf(b)]) {
            const prov = providerFor(part);
            if (prov !== 'device') void audioFor(prov, p, part).catch(() => undefined);
          }
        }
      }
    };
    /** The next pages made ready while this one is read, one after the other: their texts, who says them. */
    let aheadTo = 0;
    let looking = false;
    const lookAhead = async (index: number) => {
      aheadTo = index + PAGES_AHEAD;
      if (looking) return;
      looking = true;
      try {
        for (let i = index + 1; i <= aheadTo && !signal.aborted; i++) {
          let p = pageAt(i);
          if (!p || p.status !== 'done') return;
          const near = { prev: pageAt(i - 1), next: pageAt(i + 1) };
          if (needsText(p, chapter)) p = await ensureText(p, chapter, lang, near);
          if (signal.aborted) return;
          if (staged ? needsDirection(p) : needsSpeakers(p)) p = await (staged ? ensureDirection : ensureSpeakers)(p, chapter, undefined, near);
          ready.set(p.id, p);
        }
      } catch {
        /* made when its turn comes */
      } finally {
        looking = false;
      }
    };
    /** How fast a line is played: NVIDIA's at the reading speed (ElevenLabs and Google make it at that speed). */
    const rateOf = (prov: Server) => (prov === 'magpie' ? Math.min(1.25, Math.max(0.85, getSettings().voiceRate)) : 1);
    /** The lines of the others saying the bubble with its speaker (those that could be made). */
    const chorusLines = async (p: Page, b: Bubble) => {
      const parts = await Promise.all(
        chorusOf(b).map(async (part) => {
          const prov = providerFor(part);
          // The device's voices cannot speak at once: the speaker alone says it.
          if (prov === 'device') return undefined;
          try {
            const line = await audioFor(prov, p, part, signal);
            return line ? { buffer: await decode(line.key, line.bytes), rate: rateOf(prov) } : undefined;
          } catch {
            return undefined;
          }
        }),
      );
      return parts.filter((x): x is { buffer: AudioBuffer; rate: number } => x !== undefined);
    };
    /**
     * Says a line with a voice made on a server, with the others of a bubble
     * with several tails at the same time; false when that voice could not say it.
     */
    const sayWith = async (prov: Server, p: Page, b: Bubble): Promise<boolean> => {
      const [line, others] = await Promise.all([audioFor(prov, p, b, signal), chorusLines(p, b)]);
      if (!line) return false;
      await playTogether([{ buffer: await decode(line.key, line.bytes), rate: rateOf(prov) }, ...others], signal);
      return true;
    };
    /** The page said before, with who says what in it. */
    let last: Page | undefined;
    /** Pages gone through, and those passed because they are not translated. */
    let passed = 0;
    let skipped = 0;
    while (page < pagesRef.current.length) {
      // The next chapter is brought while the last part of this one is read.
      if (getSettings().voiceChain !== false && getSleep() !== 'chapter' && pagesRef.current.length - page <= Math.max(4, pagesRef.current.length * 0.4)) {
        void bringFollowing().catch(() => undefined);
      }
      let p = pagesRef.current[page];
      // A page still being translated: its turn comes once it is done. Not
      // when nothing translates it (the chapter stopped): reading went no
      // further, waiting for it forever.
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
      // The pages around it: sites cut a webtoon anywhere, a bubble or the one who says it can be past the cut.
      const around = { prev: last ?? pageAt(page - 1), next: pageAt(page + 1) };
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
        try {
          p = await ensureDirection(p, chapter, signal, around);
        } catch {
          if (signal.aborted) return;
        }
        // The AI could not say who speaks: said on screen (why is in the log).
        const missed = p.direction?.missed;
        if (missed && !warned.has(p.id)) {
          warned.add(p.id);
          setNotice(t('reader.voice.direction.missed', { page: p.index + 1, error: missed.error.slice(0, 90) }));
        }
      } else if (!staged && needsSpeakers(p)) {
        setStatus(t('reader.voice.cast'));
        try {
          p = await ensureSpeakers(p, chapter, signal, around);
        } catch {
          if (signal.aborted) return;
        }
      }
      setStatus(null);
      if (signal.aborted) return;
      ready.set(p.id, p);
      // The next pages are prepared while this one is read.
      void lookAhead(page);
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
        pos.current = { page, item };
        // The sleep timer: the voice stops here, and the phone can go to sleep.
        if (sleepDue()) {
          setSleep(null);
          setNotice(t('reader.voice.slept'));
          setState('pause');
          return;
        }
        const b = items[item];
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
          prepare(page, item + 1);
          let said = false;
          try {
            said = await sayWith(prov, p, b);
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
            if (err instanceof GoogleError && (err.code === 'auth' || err.code === 'quota' || err.code === 'limit')) {
              googleOff = true;
              const notice = err.code === 'limit' ? 'reader.voice.google.limit' : err.code === 'quota' ? 'reader.voice.google.quota' : 'reader.voice.google.auth';
              setNotice(t(notice, { error: err.message.slice(0, 90), limit: MONTH_LIMIT.toLocaleString() }));
            }
            logWarn('voix', `Voix ${prov === 'eleven' ? 'ElevenLabs' : prov === 'google' ? 'Google' : 'NVIDIA'} indisponible : ${(err as Error).message.slice(0, 140)}`);
            // The next voice of the chain says this line.
            const again = providerFor(b);
            if (again !== 'device' && again !== prov) said = await sayWith(again, p, b).catch(() => false);
          } finally {
            clearTimeout(slow);
            setStatus(null);
          }
          if (signal.aborted) return;
          if (!said) await sayWithDevice(b);
        } else await sayWithDevice(b);
        if (signal.aborted) return;
        await new Promise((r) => setTimeout(r, GAP_MS));
        if (signal.aborted) return;
      }
      await playCues(p, '');
      if (signal.aborted) return;
      passed++;
      if (p.status !== 'done') skipped++;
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
    if (line) playingAt(line.at, length, rate);
  }, [now, rate]);

  const rateIndex = RATES.reduce((best, r, i) => (Math.abs(r - rate) < Math.abs(RATES[best] - rate) ? i : best), 3);
  const changeRate = (by: number) => updateSettings({ voiceRate: RATES[Math.min(RATES.length - 1, Math.max(0, rateIndex + by))] });

  /** The name a character is shown under (a description named later shows the name). */
  const nameOf = (label: string) => castOf(chapter.title).find((m) => m.key === roleOf(chapter.title, { speaker: label }).key)?.label ?? label;
  const one = now
    ? now.key && !now.key.startsWith('?')
      ? nameOf(now.bubble.speaker!)
      : now.key === '?female'
        ? t('reader.voice.woman')
        : now.key === '?male'
          ? t('reader.voice.man')
          : now.key === '?'
            ? t('reader.voice.someone')
            : t('reader.voice.narrator')
    : null;
  // A bubble with several tails: everyone saying it.
  const who = now && one ? [one, ...(now.bubble.chorus ?? []).map(nameOf)].join(' & ') : one;
  const hue = now ? hueOf(now.key) : 0;

  if (!speechAvailable()) {
    return (
      <div className="auto-bar voice-bar" role="group">
        <span className="voice-who">{t('reader.voice.none')}</span>
        <button className="icon-btn" onClick={onClose} aria-label={t('reader.voice.close')}>
          <Icon name="close" size={18} />
        </button>
      </div>
    );
  }

  return (
    <>
      {now && state === 'play' && <div ref={mark} className="voice-mark" style={{ '--hue': hue } as CSSProperties} aria-hidden="true" />}
      <div className="voice-panel">
        {notice && (
          <button className="voice-notice" onClick={() => setNotice(null)} title={t('common.close')}>
            {notice}
          </button>
        )}
        {(status || who) && (
          <button className="voice-who" style={{ '--hue': hue } as CSSProperties} onClick={() => setCastOpen(true)} title={t('reader.voice.cast.title')}>
            {status ?? (
              <>
                <span className="voice-dot" /> {who}
              </>
            )}
          </button>
        )}
        <div className={`auto-bar voice-bar ${state === 'play' ? 'playing' : ''}`} role="group" aria-label={t('reader.voice.on')}>
          <button className="icon-btn" onClick={() => changeRate(-1)} disabled={rateIndex <= 0} aria-label={t('reader.auto.slower')} title={t('reader.auto.slower')}>
            <Icon name="minus" size={18} />
          </button>
          <span className="auto-speed" aria-label={t('reader.voice.speed', { rate: RATES[rateIndex] })}>
            ×{RATES[rateIndex]}
          </span>
          <button className="icon-btn" onClick={() => changeRate(1)} disabled={rateIndex >= RATES.length - 1} aria-label={t('reader.auto.faster')} title={t('reader.auto.faster')}>
            <Icon name="plus" size={18} />
          </button>
          <button className="icon-btn" onClick={() => step(-1)} aria-label={t('reader.voice.prev')} title={t('reader.voice.prev')}>
            <Icon name="back" size={18} />
          </button>
          <button className="icon-btn main" onClick={toggle} aria-label={state === 'play' ? t('reader.auto.pause') : t('reader.voice.play')} title={state === 'play' ? t('reader.auto.pause') : t('reader.voice.play')}>
            <Icon name={state === 'play' ? 'pause' : 'play'} size={18} />
          </button>
          <button className="icon-btn" onClick={() => step(1)} aria-label={t('reader.voice.next')} title={t('reader.voice.next')}>
            <Icon name="forward" size={18} />
          </button>
          <button className="icon-btn" onClick={() => setCastOpen(true)} aria-label={t('reader.voice.cast.title')} title={t('reader.voice.cast.title')}>
            <Icon name="users" size={18} />
          </button>
          <button
            className={`icon-btn ${sleep ? 'on' : ''}`}
            onClick={() => setOptionsOpen(true)}
            aria-label={t('voice.options')}
            title={sleep ? `${t('voice.options')} · ${t('voice.options.sleep')}` : t('voice.options')}
          >
            <Icon name="sliders" size={18} />
          </button>
          <button className="icon-btn" onClick={onClose} aria-label={t('reader.voice.close')} title={t('reader.voice.close')}>
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>
      {optionsOpen && <VoiceOptions chapter={chapter} onClose={closeOptions} />}
      {castOpen &&
        (getSettings().voiceEngine === 'mix' ? (
          <MixCast chapter={chapter} onClose={() => setCastOpen(false)} onPause={() => setState('pause')} />
        ) : getSettings().voiceEngine === 'eleven' && dubActive() ? (
          <ElevenCast chapter={chapter} onClose={() => setCastOpen(false)} onPause={() => setState('pause')} />
        ) : getSettings().voiceEngine !== 'device' && magpieReady(chapter.targetLang) ? (
          <MagpieCast chapter={chapter} onClose={() => setCastOpen(false)} onPause={() => setState('pause')} />
        ) : (
          <CastDialog
            chapter={chapter}
            voices={voices.current}
            onClose={() => setCastOpen(false)}
            onPause={() => setState('pause')}
            t={t}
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
  voices: initial,
  onClose,
  onPause,
  t,
}: {
  chapter: Chapter;
  voices: VoiceInfo[];
  onClose: () => void;
  onPause: () => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
}) {
  const [voices, setVoices] = useState(initial);
  const [cast, setCast] = useState(() => castOf(chapter.title));
  const refresh = () => setCast(castOf(chapter.title));
  useEffect(() => {
    onPause();
    if (initial.length === 0) void loadVoices().then((all) => setVoices(voicesFor(all, chapter.targetLang)));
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
  const genderLabel = (g?: string) => (g === 'female' ? 'F' : g === 'male' ? 'H' : '?');
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal cast-dialog" role="dialog" aria-modal="true" aria-label={t('reader.voice.cast.title')} onClick={(e) => e.stopPropagation()}>
        <h2>{t('reader.voice.cast.title')}</h2>
        {cast.length === 0 ? (
          <p className="muted">{t('reader.voice.cast.empty')}</p>
        ) : (
          <ul className="cast-list">
            {cast
              .filter((m) => !isNarrator(m.label))
              .map((m) => (
                <li key={m.key} style={{ '--hue': hueOf(m.key) } as CSSProperties}>
                  <span className="voice-dot" />
                  <span className="cast-name" title={m.label}>
                    {m.label}
                  </span>
                  <button
                    className="chip"
                    title={t('reader.voice.cast.gender')}
                    onClick={() => {
                      const next = m.gender === 'female' ? 'male' : m.gender === 'male' ? undefined : 'female';
                      updateMember(chapter.title, m.key, { gender: next, voice: undefined, pitch: undefined });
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
                  <input
                    type="range"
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
                    <Icon name="voice" size={16} />
                  </button>
                </li>
              ))}
          </ul>
        )}
        <p className="muted small">{t('reader.voice.cast.hint')}</p>
        <div className="sheet-actions">
          <button
            className="btn ghost"
            onClick={() => {
              resetVoices(chapter.title);
              refresh();
            }}
          >
            <Icon name="refresh" size={16} /> {t('reader.voice.cast.reset')}
          </button>
          <span className="spacer" />
          <button className="btn primary" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

