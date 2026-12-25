import { useEffect, useState } from 'react';
import { formatBytes, useT } from '../i18n';
import { clearClips, clipsSize } from '../lib/clips';
import { accountCredits, forgetAccountVoices } from '../lib/dub';
import { listTtsModels, type Credits, type ElevenModel } from '../lib/eleven';
import { checkGoogleKey, googleKey, googleLimitReached, googleUsage, MONTH_LIMIT } from '../lib/google';
import { nvidiaKey } from '../lib/magpie';
import { getSettings, updateSettings, useSettings } from '../lib/settings';
import { applyVolumes } from '../lib/stage';
import type { ElevenSettings, VoiceEngine } from '../lib/types';
import { Icon } from './Icon';

const ENGINES: VoiceEngine[] = ['mix', 'device', 'nvidia', 'eleven'];

function setEleven(patch: Partial<ElevenSettings>): void {
  updateSettings({ eleven: { ...getSettings().eleven, ...patch } });
  applyVolumes();
}

/** Reading aloud: device voices, or ElevenLabs voices with sounds and ambience. */
export function VoiceSettings() {
  const t = useT();
  const s = useSettings();
  const e = s.eleven;
  const [credits, setCredits] = useState<Credits | null>(null);
  const [models, setModels] = useState<ElevenModel[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last test of the Google key: going on, accepted, or what Google answered. */
  const [google, setGoogle] = useState<{ busy?: boolean; refused?: string } | null>(null);
  const [kept, setKept] = useState<{ count: number; bytes: number } | null>(null);

  useEffect(() => {
    void clipsSize().then(setKept);
  }, []);

  const check = async () => {
    setChecking(true);
    setError(null);
    forgetAccountVoices();
    try {
      const c = await accountCredits(true);
      setCredits(c ?? null);
      setModels(await listTtsModels(e.apiKey.trim()));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const checkGoogle = async () => {
    setGoogle({ busy: true });
    try {
      await checkGoogleKey();
      setGoogle({});
    } catch (err) {
      setGoogle({ refused: (err as Error).message.replace(/\.\s*$/, '') });
    }
  };

  const percent = (v: number) => `${Math.round(v * 100)} %`;

  const usage = googleUsage().used;
  const eleven = s.voiceEngine === 'eleven' || s.voiceEngine === 'mix';

  return (
    <>
      <section className="panel">
        <fieldset className="choices">
          <legend>{t('settings.voice.engine')}</legend>
          {ENGINES.map((id) => (
            <label key={id} className={`choice ${s.voiceEngine === id ? 'active' : ''}`}>
              <input type="radio" name="voice-engine" checked={s.voiceEngine === id} onChange={() => updateSettings({ voiceEngine: id })} />
              <span>
                <strong>{t(`settings.voice.engine.${id}`)}</strong>
                <small>{t(`settings.voice.engine.${id}.desc`)}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {s.voiceEngine === 'mix' && <p className="muted">{t('settings.voice.mix.hint')}</p>}
      </section>

      {s.voiceEngine === 'mix' && (
        <section className="panel">
          <h2>{t('settings.google.title')}</h2>
          <p className="muted">{t('settings.google.hint')}</p>
          <ol className="help-steps">
            <li>
              <span className="step-num">1</span>
              <a href="https://console.cloud.google.com/apis/library/texttospeech.googleapis.com" target="_blank" rel="noreferrer">
                {t('settings.google.step.enable')}
              </a>
            </li>
            <li>
              <span className="step-num">2</span>
              <span>
                <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">
                  {t('settings.google.step.key')}
                </a>{' '}
                {t('settings.google.step.same')}
              </span>
            </li>
          </ol>
          <label className="field">
            <span>{t('settings.google.key')}</span>
            <input
              type="password"
              value={s.google?.apiKey ?? ''}
              autoComplete="off"
              spellCheck={false}
              placeholder="AIza…"
              onChange={(ev) => {
                setGoogle(null);
                updateSettings({ google: { ...(s.google ?? {}), apiKey: ev.target.value } });
              }}
            />
          </label>
          <button className="btn wide" onClick={() => void checkGoogle()} disabled={!googleKey() || google?.busy}>
            {google?.busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="check" size={19} />} {t('settings.google.check')}
          </button>
          {google && !google.busy && (
            <p className={`notice ${google.refused === undefined ? 'ok' : 'error'}`} role="status">
              {google.refused === undefined ? t('settings.google.check.ok') : t('settings.google.check.no', { error: google.refused })}
            </p>
          )}
          {googleKey() !== '' && (
            <div className="quota">
              <span className="bar" aria-hidden="true">
                <span style={{ transform: `scaleX(${Math.min(1, Math.max(0.01, usage / MONTH_LIMIT))})` }} />
              </span>
              <p className="muted">
                {t(googleLimitReached() ? 'settings.google.usage.full' : 'settings.google.usage', {
                  used: usage.toLocaleString(s.uiLang),
                  limit: MONTH_LIMIT.toLocaleString(s.uiLang),
                })}
              </p>
            </div>
          )}
        </section>
      )}

      {s.voiceEngine !== 'device' && (
        <>
          <section className="panel">
            <h2>NVIDIA</h2>
            <label className="field">
              <span>{t('settings.nvidia.key')}</span>
              <input
                type="password"
                value={s.ttsNvidiaKey ?? ''}
                autoComplete="off"
                spellCheck={false}
                placeholder={nvidiaKey() && !s.ttsNvidiaKey ? t('settings.nvidia.key.fromAi') : 'nvapi-…'}
                onChange={(ev) => updateSettings({ ttsNvidiaKey: ev.target.value })}
              />
            </label>
            <p className="muted">{t(nvidiaKey() ? 'settings.nvidia.hint' : 'settings.nvidia.noKey')}</p>
          </section>

          <section className="panel">
            <h2>ElevenLabs</h2>
            <label className="field">
              <span>{t(eleven ? 'settings.eleven.key' : 'settings.eleven.keySounds')}</span>
              <input type="password" value={e.apiKey} autoComplete="off" spellCheck={false} placeholder="sk_…" onChange={(ev) => setEleven({ apiKey: ev.target.value })} />
            </label>
            <p className="muted">
              {t('settings.eleven.keyHelp')}{' '}
              <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer">
                elevenlabs.io
              </a>
            </p>
            <button className="btn wide" onClick={() => void check()} disabled={!e.apiKey.trim() || checking}>
              {checking ? <span className="spinner" aria-hidden="true" /> : <Icon name="check" size={19} />} {t('settings.eleven.check')}
            </button>
            {credits && (
              <p className="notice ok" role="status">
                {t('eleven.credits', { left: credits.left.toLocaleString(s.uiLang), limit: credits.limit.toLocaleString(s.uiLang) })}
                {credits.resetAt ? ` · ${t('settings.eleven.reset', { date: new Date(credits.resetAt).toLocaleDateString(s.uiLang) })}` : ''}
              </p>
            )}
            {error && <p className="notice error">{error}</p>}
            {s.voiceEngine === 'eleven' && (
              <label className="check">
                <input type="checkbox" checked={e.mixNvidia} onChange={(ev) => setEleven({ mixNvidia: ev.target.checked })} />
                <span>
                  {t('settings.eleven.mix')}
                  <small className="block muted">{t('settings.eleven.mix.hint')}</small>
                </span>
              </label>
            )}
            {eleven && (
              <>
                <label className="field">
                  <span>{t('settings.eleven.model')}</span>
                  <select value={e.model} onChange={(ev) => setEleven({ model: ev.target.value })}>
                    <option value="">{t('settings.eleven.model.auto')}</option>
                    {(models ?? (e.model ? [{ id: e.model, name: e.model }] : [])).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="muted">{t('settings.eleven.model.hint')}</p>
              </>
            )}
            <label className="field">
              <span>{t('settings.eleven.reserve', { n: e.reserve.toLocaleString(s.uiLang) })}</span>
              <input type="range" min={0} max={6000} step={250} value={e.reserve} onChange={(ev) => setEleven({ reserve: Number(ev.target.value) })} />
            </label>
            <p className="muted">{t('settings.eleven.reserve.hint')}</p>
            <p className="muted">{t('settings.eleven.costs')}</p>
          </section>

          <section className="panel">
            <h2>{t('settings.voice.sounds')}</h2>
            <label className="check">
              <input type="checkbox" checked={e.sfx} onChange={(ev) => setEleven({ sfx: ev.target.checked })} />
              <span>
                {t('settings.eleven.sfx')}
                <small className="block muted">{t('settings.eleven.sfx.hint')}</small>
              </span>
            </label>
            <label className="check">
              <input type="checkbox" checked={e.ambience} onChange={(ev) => setEleven({ ambience: ev.target.checked })} />
              <span>
                {t('settings.eleven.ambience')}
                <small className="block muted">{t('settings.eleven.ambience.hint')}</small>
              </span>
            </label>
            <label className="field">
              <span>{t('settings.eleven.volume.voice', { v: percent(e.voiceVolume) })}</span>
              <input type="range" min={0} max={1.5} step={0.05} value={e.voiceVolume} onChange={(ev) => setEleven({ voiceVolume: Number(ev.target.value) })} />
            </label>
            <label className="field">
              <span>{t('settings.eleven.volume.sfx', { v: percent(e.sfxVolume) })}</span>
              <input type="range" min={0} max={1.5} step={0.05} value={e.sfxVolume} onChange={(ev) => setEleven({ sfxVolume: Number(ev.target.value) })} />
            </label>
            <label className="field">
              <span>{t('settings.eleven.volume.ambience', { v: percent(e.ambienceVolume) })}</span>
              <input type="range" min={0} max={1} step={0.05} value={e.ambienceVolume} onChange={(ev) => setEleven({ ambienceVolume: Number(ev.target.value) })} />
            </label>
            <p className="muted">{t('settings.eleven.kept', { n: kept?.count ?? 0, size: formatBytes(kept?.bytes ?? 0) })}</p>
            <button
              className="btn wide"
              disabled={!kept?.count}
              onClick={() => {
                if (!window.confirm(t('settings.eleven.kept.confirm'))) return;
                void clearClips().then(() => clipsSize().then(setKept));
              }}
            >
              <Icon name="trash" size={19} /> {t('settings.eleven.kept.clear')}
            </button>
          </section>
        </>
      )}
    </>
  );
}
