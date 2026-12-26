import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { googleReady, googleSample, magpieReady, magpieSample } from '../lib/dub';
import { roleVoice } from '../lib/google';
import { nativeSpeakers } from '../lib/mix';
import { autoSaysOf, saysOf, setSays, type Say } from '../lib/pronounce';
import { seriesOf } from '../lib/series';
import { getSettings, updateSettings, useSettings } from '../lib/settings';
import { decode, playEffect, unlockStage } from '../lib/stage';
import type { Chapter } from '../lib/types';
import { setSleep, sleepIn, useSleep } from '../lib/voicerun';
import { RATES, loadVoices, nearestRate, speak, stopSpeaking, unlockSpeech, voicesFor } from '../lib/voices';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { Volumes } from './Volumes';

/** Minutes offered by the sleep timer. */
const MINUTES = [15, 30, 60];

/**
 * What the voice does while nobody touches the screen: on to the next
 * chapter, a sleep timer, the volumes, and how the names of the series are
 * said (a French voice reads "Youngwoo" its own way).
 */
export function VoiceOptions({ chapter, onClose }: { chapter: Chapter; onClose: () => void }) {
  const t = useT();
  const s = useSettings();
  const sleep = useSleep();
  const [says, setList] = useState<Say[]>(() => [...saysOf(chapter.title), { word: '', as: '' }]);
  const [found, setFound] = useState<Say[]>(() => autoSaysOf(chapter.title, chapter.targetLang));
  const [foundShown, setFoundShown] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const series = seriesOf(chapter.title).name || chapter.title;

  // The time left, kept up to date while the sheet is open.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!sleep || sleep === 'chapter') return;
    const timer = window.setInterval(() => tick((n) => n + 1), 10_000);
    return () => window.clearInterval(timer);
  }, [sleep]);

  /** Kept as it is typed; an empty line is always there to add another word. */
  const change = (i: number, patch: Partial<Say>) => {
    const next = says.map((x, j) => (j === i ? { ...x, ...patch } : x));
    if (next[next.length - 1].word.trim()) next.push({ word: '', as: '' });
    keep(next);
  };
  const keep = (next: Say[]) => {
    setList(next);
    setSays(chapter.title, next);
    setFound(autoSaysOf(chapter.title, chapter.targetLang));
  };
  const remove = (i: number) => keep(says.filter((_, j) => j !== i));
  /** One the app found, taken into the reader's own list to be written another way. */
  const correct = (say: Say) => {
    keep([...says.slice(0, -1), say, { word: '', as: '' }]);
    // (Its line is there once it is drawn.)
    setTimeout(() => {
      const inputs = list.current?.querySelectorAll<HTMLInputElement>('li:nth-last-child(2) input');
      inputs?.[1]?.focus();
    });
  };

  /** Says the word as it is written there, with one of the voices that read. */
  const hear = async (say: Say, id: string) => {
    const text = (say.as || say.word).trim();
    if (!text) return;
    unlockSpeech();
    unlockStage();
    stopSpeaking();
    setBusy(id);
    setError(null);
    const lang = chapter.targetLang;
    const engine = getSettings().voiceEngine;
    try {
      if (engine === 'mix' && googleReady()) {
        const voice = roleVoice('hero');
        return void playEffect(await decode(`say:${voice}:${text}`, await googleSample(voice, text, lang)));
      }
      const speaker = nativeSpeakers(lang)[0];
      if (engine !== 'device' && speaker && magpieReady(lang)) {
        return void playEffect(await decode(`say:${speaker}:${text}`, await magpieSample(speaker, text, lang)));
      }
      const [first] = voicesFor(await loadVoices(), lang);
      await speak(text, lang, { voice: first?.voice, pitch: 1, rate: 1, volume: 1 }, 1, new AbortController().signal);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const speed = nearestRate(s.voiceRate);
  const chosen = sleep === null ? 0 : sleep === 'chapter' ? -1 : sleep.minutes;
  const left = sleep && sleep !== 'chapter' ? Math.max(1, Math.ceil((sleep.until - Date.now()) / 60_000)) : 0;

  return (
    <Sheet title={t('voice.options')} onClose={onClose} className="voice-options">
      <p className="field-label">{t('voice.options.speed')}</p>
      <div className="chip-row speed-chips" role="group" aria-label={t('voice.options.speed')}>
        {RATES.map((r) => (
          <button key={r} className={`chip ${r === speed ? 'active' : ''}`} aria-pressed={r === speed} onClick={() => updateSettings({ voiceRate: r })}>
            ×{r.toLocaleString(s.uiLang)}
          </button>
        ))}
      </div>

      <label className="check">
        <input type="checkbox" checked={s.voiceChain !== false} onChange={(e) => updateSettings({ voiceChain: e.target.checked })} />
        <span>
          {t('voice.options.chain')}
          <small className="block muted">{t('voice.options.chain.hint')}</small>
        </span>
      </label>

      <p className="field-label">{t('voice.options.sleep')}</p>
      <div className="chip-row sleep-chips" role="group" aria-label={t('voice.options.sleep')}>
        <button className={`chip ${chosen === 0 ? 'active' : ''}`} aria-pressed={chosen === 0} onClick={() => setSleep(null)}>
          {t('voice.options.sleep.off')}
        </button>
        {MINUTES.map((n) => (
          <button key={n} className={`chip ${chosen === n ? 'active' : ''}`} aria-pressed={chosen === n} onClick={() => sleepIn(n)}>
            {t('voice.options.sleep.minutes', { n })}
          </button>
        ))}
        <button className={`chip ${chosen === -1 ? 'active' : ''}`} aria-pressed={chosen === -1} onClick={() => setSleep('chapter')}>
          {t('voice.options.sleep.chapter')}
        </button>
      </div>
      {left > 0 && <p className="muted small">{t('voice.options.sleep.left', { n: left })}</p>}

      {s.voiceEngine !== 'device' && (
        <>
          <p className="field-label">{t('voice.options.volumes')}</p>
          <Volumes />
        </>
      )}

      <p className="field-label">{t('voice.options.say')}</p>
      <p className="muted small">{t('voice.options.say.hint', { series })}</p>
      <ul className="say-list" ref={list}>
        {says.map((x, i) => (
          <li key={i}>
            <input
              value={x.word}
              placeholder={t('voice.options.say.word')}
              aria-label={t('voice.options.say.word')}
              autoCapitalize="words"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => change(i, { word: e.target.value })}
            />
            <input
              value={x.as}
              placeholder={t('voice.options.say.as')}
              aria-label={t('voice.options.say.as')}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => change(i, { as: e.target.value })}
            />
            <button className="icon-btn" onClick={() => void hear(x, `own:${i}`)} disabled={busy !== null || !(x.as || x.word).trim()} aria-label={t('reader.voice.cast.hear')} title={t('reader.voice.cast.hear')}>
              {busy === `own:${i}` ? <span className="spinner" aria-hidden="true" /> : <Icon name="voice" size={18} />}
            </button>
            <button className="icon-btn" onClick={() => remove(i)} disabled={i === says.length - 1} aria-label={t('voice.options.say.remove')} title={t('voice.options.say.remove')}>
              <Icon name="trash" size={18} />
            </button>
          </li>
        ))}
      </ul>
      {found.length > 0 && (
        <>
          <button className="link-btn more-toggle" onClick={() => setFoundShown((v) => !v)} aria-expanded={foundShown}>
            {t('voice.options.say.found', { n: found.length })} <Icon name="down" size={18} className={foundShown ? 'turned' : undefined} />
          </button>
          {foundShown && (
            <ul className="say-auto">
              {found.map((x) => (
                <li key={x.word}>
                  <span>
                    <strong>{x.word}</strong> <span className="muted">→ {x.as}</span>
                  </span>
                  <button className="icon-btn" onClick={() => void hear(x, x.word)} disabled={busy !== null} aria-label={`${t('reader.voice.cast.hear')} : ${x.word}`} title={t('reader.voice.cast.hear')}>
                    {busy === x.word ? <span className="spinner" aria-hidden="true" /> : <Icon name="voice" size={18} />}
                  </button>
                  <button className="icon-btn" onClick={() => correct(x)} aria-label={`${t('voice.options.say.correct')} : ${x.word}`} title={t('voice.options.say.correct')}>
                    <Icon name="edit" size={18} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && <p className="notice error">{error}</p>}

      <p className="info-box">
        <Icon name="info" size={20} />
        <span>{t('voice.options.tap')}</span>
      </p>
    </Sheet>
  );
}
