import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { MessageKey } from '../i18n';
import { useT } from '../i18n';
import { castOf, isNarrator, resetVoices, roleOf, updateMember } from '../lib/cast';
import { logInfo } from '../lib/log';
import { ensureText, isRunning, needsText, textLanguage } from '../lib/pipeline';
import { getSettings, updateSettings, useSettings } from '../lib/settings';
import { ensureSpeakers, needsSpeakers, readable } from '../lib/speakers';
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
import { logWarn } from '../lib/log';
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

/** Rates of the voices offered by the − and + buttons. */
const RATES = [0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];
/** Silence between two bubbles (ms). */
const GAP_MS = 280;
/** How long a page without text stays at the reading place before the next one. */
const PICTURE_MS = 1500;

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
 * by the AI first (once).
 */
export function ReadAloud({ chapter, pages, onClose }: { chapter: Chapter; pages: Page[]; onClose: () => void }) {
  const t = useT();
  const settings = useSettings();
  const [state, setState] = useState<'play' | 'pause'>('play');
  const [now, setNow] = useState<{ page: Page; bubble: Bubble; key: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [castOpen, setCastOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  // The chapter and texts change while reading (pages saved, characters
  // found): reading goes on, it is not started again for that.
  const chapterRef = useRef(chapter);
  chapterRef.current = chapter;
  const tRef = useRef(t);
  tRef.current = t;
  const pos = useRef<Position | null>(null);
  const run = useRef<AbortController | null>(null);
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
    return { page: 0, item: 0 };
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

  /** A page without a bubble to read: its middle at the reading place. */
  const showPage = (p: Page) => {
    const r = document.getElementById(`page-${p.index}`)?.getBoundingClientRect();
    if (!r) return;
    setNow(null);
    window.scrollTo({ top: window.scrollY + r.top + r.height / 2 - window.innerHeight * 0.42, behavior: 'smooth' });
  };

  const scrollTo = (p: Page, b: Bubble) => {
    const r = document.getElementById(`page-${p.index}`)?.getBoundingClientRect();
    if (!r) return;
    const k = r.height / p.height;
    const cy = r.top + (b.y + b.h / 2) * k;
    window.scrollTo({ top: window.scrollY + cy - window.innerHeight * 0.42, behavior: 'smooth' });
  };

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
      const text = spokenText(b.translation);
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
    /** Sounds and the next lines made ahead, while this one is said. */
    const prepare = (p: Page, items: Bubble[], from: number) => {
      if (fx.sfx) for (const cue of p.direction?.sounds ?? []) void soundAudio('sfx', cue.sound);
      for (const b of items.slice(from, from + 2)) {
        for (const part of [b, ...chorusOf(b)]) {
          const prov = providerFor(part);
          if (prov !== 'device') void audioFor(prov, p, part).catch(() => undefined);
        }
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
    while (page < pagesRef.current.length) {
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
      const around = { prev: last ?? pagesRef.current[page - 1], next: pagesRef.current[page + 1] };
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
      // The next page is prepared while this one is read.
      const next = pagesRef.current[page + 1];
      const nextAround = { prev: p, next: pagesRef.current[page + 2] };
      if (next && needsText(next, chapter)) {
        void ensureText(next, chapter, lang, nextAround)
          .then((n) => (staged ? ensureDirection(n, chapter, undefined, nextAround) : ensureSpeakers(n, chapter, undefined, nextAround)))
          .catch(() => undefined);
      } else if (next && next.status === 'done') {
        if (staged && needsDirection(next)) void ensureDirection(next, chapter, undefined, nextAround).catch(() => undefined);
        else if (!staged && needsSpeakers(next)) void ensureSpeakers(next, chapter, undefined, nextAround).catch(() => undefined);
      }
      ambienceOf(p);
      const items = readable(p.bubbles, chapter.layout);
      prepare(p, items, item);
      // A page without text: shown for a moment as the reading goes on to
      // the next one (it stayed on the last bubble read, as if stuck).
      if (items.length === 0 && p.status === 'done') {
        pos.current = { page, item: 0 };
        showPage(p);
        await new Promise((r) => setTimeout(r, PICTURE_MS));
        if (signal.aborted) return;
      }
      for (; item < items.length; item++) {
        pos.current = { page, item };
        const b = items[item];
        const key = speakerOfBubble(b, chapter.title);
        await playCues(p, b.id);
        if (signal.aborted) return;
        setNow({ page: p, bubble: b, key });
        scrollTo(p, b);
        const prov = providerFor(b);
        if (prov !== 'device') {
          // A line not made yet takes a moment: said so after a short while.
          const slow = setTimeout(() => setStatus(t('reader.voice.making')), 900);
          prepare(p, items, item + 1);
          if (item + 1 >= items.length && next?.direction) prepare(next, readable(next.bubbles, chapter.layout), 0);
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
      last = p;
      page++;
      item = 0;
    }
    // The end of the chapter.
    pos.current = null;
    setAmbience(null);
    setNow(null);
    setState('pause');
    setStatus(t('reader.voice.end'));
  }, [fromScreen]);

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
    unlockSpeech();
    unlockStage();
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
    if (page < 0) pos.current = { page: 0, item: 0 };
    else if (page >= list.length) return;
    else pos.current = { page, item };
    if (state === 'play') void play();
    else setState('play');
  };

  const rate = settings.voiceRate;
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
          <button className="icon-btn" onClick={onClose} aria-label={t('reader.voice.close')} title={t('reader.voice.close')}>
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>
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

