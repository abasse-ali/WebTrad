import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { googleReady, googleSample, magpieReady, magpieSample } from '../lib/dub';
import { roleVoice } from '../lib/google';
import { nativeSpeakers } from '../lib/mix';
import { saysOf, setSays, type Say } from '../lib/pronounce';
import { seriesOf } from '../lib/series';
import { getSettings, updateSettings, useSettings } from '../lib/settings';
import { applyVolumes, decode, playEffect, unlockStage } from '../lib/stage';
import type { Chapter, ElevenSettings } from '../lib/types';
import { setSleep, sleepIn, useSleep } from '../lib/voicerun';
import { RATES, loadVoices, nearestRate, speak, stopSpeaking, unlockSpeech, voicesFor } from '../lib/voices';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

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
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const series = seriesOf(chapter.title).name || chapter.title;

  // The time left, kept up to date while the sheet is open.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!sleep || sleep === 'chapter') return;
    const timer = window.setInterval(() => tick((n) => n + 1), 10_000);
    return () => window.clearInterval(timer);
  }, [sleep]);

  const setEleven = (patch: Partial<ElevenSettings>) => {
    updateSettings({ eleven: { ...getSettings().eleven, ...patch } });
    applyVolumes();
  };
  const percent = (v: number) => `${Math.round(v * 100)} %`;

  /** Kept as it is typed; an empty line is always there to add another word. */
  const change = (i: number, patch: Partial<Say>) => {
    const next = says.map((x, j) => (j === i ? { ...x, ...patch } : x));
    if (next[next.length - 1].word.trim()) next.push({ word: '', as: '' });
    setList(next);
    setSays(chapter.title, next);
  };
  const remove = (i: number) => {
    const next = says.filter((_, j) => j !== i);
    setList(next);
    setSays(chapter.title, next);
  };

  /** Says the word as it is written there, with one of the voices that read. */
  const hear = async (i: number) => {
    const text = (says[i].as || says[i].word).trim();
    if (!text) return;
    unlockSpeech();
    unlockStage();
    stopSpeaking();
    setBusy(i);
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
          <label className="field">
            <span>{t('settings.eleven.volume.voice', { v: percent(s.eleven.voiceVolume) })}</span>
            <input type="range" min={0} max={1.5} step={0.05} value={s.eleven.voiceVolume} onChange={(e) => setEleven({ voiceVolume: Number(e.target.value) })} />
          </label>
          <label className="field">
            <span>{t('settings.eleven.volume.sfx', { v: percent(s.eleven.sfxVolume) })}</span>
            <input type="range" min={0} max={1.5} step={0.05} value={s.eleven.sfxVolume} onChange={(e) => setEleven({ sfxVolume: Number(e.target.value) })} />
          </label>
          <label className="field">
            <span>{t('settings.eleven.volume.ambience', { v: percent(s.eleven.ambienceVolume) })}</span>
            <input type="range" min={0} max={1} step={0.05} value={s.eleven.ambienceVolume} onChange={(e) => setEleven({ ambienceVolume: Number(e.target.value) })} />
          </label>
        </>
      )}

      <p className="field-label">{t('voice.options.say')}</p>
      <p className="muted small">{t('voice.options.say.hint', { series })}</p>
      <ul className="say-list">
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
            <button className="icon-btn" onClick={() => void hear(i)} disabled={busy !== null || !(x.as || x.word).trim()} aria-label={t('reader.voice.cast.hear')} title={t('reader.voice.cast.hear')}>
              {busy === i ? <span className="spinner" aria-hidden="true" /> : <Icon name="voice" size={18} />}
            </button>
            <button className="icon-btn" onClick={() => remove(i)} disabled={i === says.length - 1} aria-label={t('voice.options.say.remove')} title={t('voice.options.say.remove')}>
              <Icon name="trash" size={18} />
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="notice error">{error}</p>}

      <p className="info-box">
        <Icon name="info" size={20} />
        <span>{t('voice.options.tap')}</span>
      </p>
    </Sheet>
  );
}
