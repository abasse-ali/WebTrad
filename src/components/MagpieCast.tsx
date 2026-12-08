import { useEffect, useState, type CSSProperties } from 'react';
import { useT } from '../i18n';
import { castOf, isNarrator, resetVoices, updateMember, type CastMember } from '../lib/cast';
import { NARRATOR, magpieSample, magpieSpeakerOf } from '../lib/dub';
import { SPEAKER_GENDER, speakersFor, type MagpieVoices } from '../lib/magpie';
import { decode, playEffect, unlockStage } from '../lib/stage';
import type { Chapter } from '../lib/types';
import { Icon } from './Icon';

type Member = CastMember & { key: string };

function hueOf(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/** The characters of the series and their NVIDIA voices: each can be given another one, and heard. */
export function MagpieCast({ chapter, onClose, onPause }: { chapter: Chapter; onClose: () => void; onPause: () => void }) {
  const t = useT();
  const [cast, setCast] = useState<Member[]>(() => castOf(chapter.title));
  const [speakers, setSpeakers] = useState<MagpieVoices>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => setCast(castOf(chapter.title));

  useEffect(() => {
    onPause();
    void speakersFor(chapter.targetLang).then(setSpeakers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const narrator: Member = cast.find((m) => m.key === NARRATOR) ?? { key: NARRATOR, label: t('reader.voice.narrator'), seen: 0 };
  const members = [narrator, ...cast.filter((m) => m.key !== NARRATOR && !isNarrator(m.label))];
  const genderLabel = (g?: string) => (g === 'female' ? 'F' : g === 'male' ? 'H' : '?');

  const hear = async (m: Member) => {
    unlockStage();
    setError(null);
    setBusy(m.key);
    try {
      const speaker =
        m.magpie?.speaker ??
        (await magpieSpeakerOf(chapter.title, m.key === NARRATOR ? { kind: 'narration' } : { speaker: m.label, gender: m.gender, kind: 'dialogue' }, chapter.targetLang));
      refresh();
      if (!speaker) throw new Error(t('magpie.none'));
      const bytes = await magpieSample(speaker, t('reader.voice.sample', { name: m.key === NARRATOR ? t('reader.voice.narrator') : m.label }), chapter.targetLang);
      playEffect(await decode(`sample:magpie:${speaker}:${m.key}`, bytes));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal cast-dialog" role="dialog" aria-modal="true" aria-label={t('reader.voice.cast.title')} onClick={(e) => e.stopPropagation()}>
        <h2>{t('reader.voice.cast.title')}</h2>
        <ul className="cast-list">
          {members.map((m) => (
            <li key={m.key} style={{ '--hue': hueOf(m.key) } as CSSProperties}>
              <span className="voice-dot" />
              <span className="cast-name" title={m.label}>
                {m.key === NARRATOR ? t('reader.voice.narrator') : m.label}
              </span>
              {m.key !== NARRATOR ? (
                <button
                  className="chip"
                  title={t('reader.voice.cast.gender')}
                  onClick={() => {
                    const next = m.gender === 'female' ? 'male' : m.gender === 'male' ? undefined : 'female';
                    updateMember(chapter.title, m.key, { gender: next, magpie: m.magpie?.chosen ? m.magpie : undefined }, m.label);
                    refresh();
                  }}
                >
                  {genderLabel(m.gender)}
                </button>
              ) : (
                <span />
              )}
              <select
                value={m.magpie?.speaker ?? ''}
                aria-label={t('reader.voice.cast.voice')}
                onChange={(e) => {
                  const speaker = e.target.value;
                  updateMember(chapter.title, m.key, { magpie: speaker ? { speaker, chosen: true } : undefined }, m.key === NARRATOR ? 'Narrateur' : m.label);
                  refresh();
                }}
              >
                <option value="">{t('reader.voice.cast.auto')}</option>
                {Object.keys(speakers).map((s) => (
                  <option key={s} value={s}>
                    {s} ({genderLabel(SPEAKER_GENDER[s])}){speakers[s].length > 0 ? ` · ${t('magpie.emotions', { n: speakers[s].length })}` : ''}
                  </option>
                ))}
              </select>
              <button className="icon-btn" onClick={() => void hear(m)} disabled={busy !== null} aria-label={t('reader.voice.cast.hear')} title={t('reader.voice.cast.hear')}>
                {busy === m.key ? <span className="spinner" aria-hidden="true" /> : <Icon name="voice" size={16} />}
              </button>
            </li>
          ))}
        </ul>
        {members.length === 1 && <p className="muted small">{t('reader.voice.cast.empty')}</p>}
        {error && <p className="error small">{error}</p>}
        <p className="muted small">{t('magpie.cast.hint')}</p>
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
