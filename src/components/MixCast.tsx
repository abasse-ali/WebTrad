import { useEffect, useState, type CSSProperties } from 'react';
import { useT } from '../i18n';
import { NARRATOR, castOf, isNarrator, resetVoices, updateMember, type CastMember } from '../lib/cast';
import type { Chapter } from '../lib/types';
import { Icon } from './Icon';

type Member = CastMember & { key: string };

function hueOf(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/**
 * The characters of the series and where their voices come from, with the
 * three sources (mix.ts): ElevenLabs, NVIDIA or the device. A character
 * whose gender is changed is given a voice again.
 */
export function MixCast({ chapter, onClose, onPause }: { chapter: Chapter; onClose: () => void; onPause: () => void }) {
  const t = useT();
  const [cast, setCast] = useState<Member[]>(() => castOf(chapter.title));
  const refresh = () => setCast(castOf(chapter.title));

  useEffect(() => {
    onPause();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const narrator: Member = cast.find((m) => m.key === NARRATOR) ?? { key: NARRATOR, label: t('reader.voice.narrator'), seen: 0 };
  const members = [narrator, ...cast.filter((m) => m.key !== NARRATOR && !isNarrator(m.label))];
  const genderLabel = (g?: string) => (g === 'female' ? 'F' : g === 'male' ? 'H' : '?');
  const sourceOf = (m: Member): string => {
    if (m.via === 'eleven') return `ElevenLabs${m.eleven ? ` · ${m.eleven.name}` : ''}`;
    if (m.via === 'magpie') return `NVIDIA${m.magpie ? ` · ${m.magpie.speaker}` : ''}`;
    if (m.via === 'device') return `${t('mix.device')}${m.voice ? ` · ${m.voice.replace(/\s*\(.*$/, '')}` : ''}`;
    return t('mix.notYet');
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
                    updateMember(chapter.title, m.key, { gender: next, via: undefined }, m.label);
                    refresh();
                  }}
                >
                  {genderLabel(m.gender)}
                </button>
              ) : (
                <span />
              )}
              <span className="muted small">{sourceOf(m)}</span>
            </li>
          ))}
        </ul>
        {members.length === 1 && <p className="muted small">{t('reader.voice.cast.empty')}</p>}
        <p className="muted small">{t('mix.cast.hint')}</p>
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
