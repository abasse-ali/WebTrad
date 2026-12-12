import { useEffect, useState, type CSSProperties } from 'react';
import { useT } from '../i18n';
import { NARRATOR, castOf, heroKey, isNarrator, resetVoices, updateMember, type CastMember } from '../lib/cast';
import { elevenKey, googleSample, magpieSample, sampleAudio, voiceOf } from '../lib/dub';
import { CHIRP_VOICES, googleKey, roleVoice, type VoiceRole } from '../lib/google';
import { SPEAKER_GENDER, nvidiaKey } from '../lib/magpie';
import { googleVoiceOf, nativeSpeakers, naturalVoices } from '../lib/mix';
import { getSettings, updateSettings } from '../lib/settings';
import { ownReference, setVoiceReference, voiceReference } from '../lib/sheets';
import { decode, playEffect, unlockStage } from '../lib/stage';
import type { Chapter } from '../lib/types';
import { loadVoices, speak, stopSpeaking, voicesFor, type VoiceInfo } from '../lib/voices';
import { VoicePicker } from './ElevenCast';
import { Icon } from './Icon';

type Member = CastMember & { key: string };

/** A voice of one of the three sources. */
type Heard = { via: 'eleven'; id?: string } | { via: 'magpie'; speaker: string } | { via: 'device'; voice: string; pitch?: number } | { via: 'google'; voice: string };

const ROLES: VoiceRole[] = ['hero', 'women', 'men'];

function hueOf(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/**
 * The characters of the series and where their voices come from, with the
 * three sources (mix.ts): ElevenLabs, NVIDIA or the device. Each can be
 * heard, and given another voice by ear (it is kept when the voices are
 * given again); a character whose gender is changed is given a voice again.
 * The reference of the series' voices ("the anime, season 1") is told to the
 * AI when it describes how new characters sound.
 */
export function MixCast({ chapter, onClose, onPause }: { chapter: Chapter; onClose: () => void; onPause: () => void }) {
  const t = useT();
  const [cast, setCast] = useState<Member[]>(() => castOf(chapter.title));
  const [device, setDevice] = useState<VoiceInfo[]>([]);
  const [picking, setPicking] = useState<Member | null>(null);
  const [elevenOpen, setElevenOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState(() => ownReference(chapter.title));
  const refresh = () => setCast(castOf(chapter.title));
  const natives = nvidiaKey() !== '' ? nativeSpeakers(chapter.targetLang) : [];
  const hasEleven = elevenKey() !== '';
  const hasGoogle = googleKey() !== '' && getSettings().voiceEngine === 'mix';
  // Settings changed here (the voices of the roles): shown again.
  const [, setRolesShown] = useState(0);

  useEffect(() => {
    onPause();
    void loadVoices().then((all) => setDevice(naturalVoices(voicesFor(all, chapter.targetLang))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    setVoiceReference(chapter.title, reference);
    stopSpeaking();
    onClose();
  };

  const narrator: Member = cast.find((m) => m.key === NARRATOR) ?? { key: NARRATOR, label: t('reader.voice.narrator'), seen: 0 };
  const members = [narrator, ...cast.filter((m) => m.key !== NARRATOR && !isNarrator(m.label))];
  const nameOf = (m: Member) => (m.key === NARRATOR ? t('reader.voice.narrator') : m.label);
  const genderLabel = (g?: string) => (g === 'female' ? 'F' : g === 'male' ? 'H' : '?');
  const hero = heroKey(chapter.title);
  /** Google's voice of a character when it is their group's (not one chosen for them). */
  const groupVoice = (m: Member): string | undefined =>
    hasGoogle && m.key !== NARRATOR && !m.picked ? googleVoiceOf(chapter.title, { speaker: m.label, gender: m.gender, kind: 'dialogue' }) : undefined;
  const roleName = (m: Member) => t(m.key === hero ? 'mix.role.hero' : m.gender === 'female' ? 'mix.role.women' : 'mix.role.men');
  const sourceOf = (m: Member): string => {
    const group = groupVoice(m);
    if (group) return `Google · ${group} (${roleName(m)})`;
    if (m.via === 'google') return `Google${m.google ? ` · ${m.google}` : ''}`;
    if (m.via === 'eleven') return `ElevenLabs${m.eleven ? ` · ${m.eleven.name}` : ''}`;
    if (m.via === 'magpie') return `NVIDIA${m.magpie ? ` · ${m.magpie.speaker}` : ''}`;
    if (m.via === 'device') return `${t('mix.device')}${m.voice ? ` · ${m.voice.replace(/\s*\(.*$/, '')}` : ''}`;
    return t('mix.notYet');
  };

  /** Says a character's sample with a voice (the device's at once: iOS says nothing started after a wait). */
  const hear = async (busyKey: string, m: Member, voice: Heard) => {
    unlockStage();
    stopSpeaking();
    setError(null);
    setBusy(busyKey);
    const text = t('reader.voice.sample', { name: nameOf(m) });
    try {
      if (voice.via === 'device') {
        const v = device.find((x) => x.voice.name === voice.voice);
        await speak(text, chapter.targetLang, { voice: v?.voice, pitch: voice.pitch ?? 1, rate: 1, volume: 1 }, 1, new AbortController().signal);
        return;
      }
      let bytes: ArrayBuffer;
      let id: string;
      if (voice.via === 'google') {
        id = voice.voice;
        bytes = await googleSample(voice.voice, text, chapter.targetLang);
      } else if (voice.via === 'eleven') {
        const given = voice.id ? { id: voice.id } : (m.eleven ?? (await voiceOf(chapter.title, m.key === NARRATOR ? { kind: 'narration' } : { speaker: m.label, gender: m.gender, kind: 'dialogue' })));
        refresh();
        if (!given) throw new Error(t('eleven.noVoices'));
        id = given.id;
        bytes = await sampleAudio(id, text, chapter.targetLang);
      } else {
        id = voice.speaker;
        bytes = await magpieSample(voice.speaker, text, chapter.targetLang);
      }
      playEffect(await decode(`sample:${voice.via}:${id}:${m.key}`, bytes));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  /** The voice the character has now, heard. */
  const current = (m: Member): Heard | undefined => {
    const group = groupVoice(m);
    if (group) return { via: 'google', voice: group };
    if (m.via === 'google' && m.google) return { via: 'google', voice: m.google };
    if (m.via === 'eleven') return { via: 'eleven' };
    if (m.via === 'magpie' && m.magpie) return { via: 'magpie', speaker: m.magpie.speaker };
    if (m.via === 'device' && m.voice) return { via: 'device', voice: m.voice, pitch: m.pitch };
    return undefined;
  };

  /** The voice chosen by ear for a character: kept, whatever is given to the others. */
  const choose = (m: Member, patch: Partial<CastMember>) => {
    updateMember(chapter.title, m.key, { ...patch, picked: true }, m.key === NARRATOR ? 'Narrateur' : m.label);
    setElevenOpen(false);
    setPicking(null);
    refresh();
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal cast-dialog" role="dialog" aria-modal="true" aria-label={t('reader.voice.cast.title')} onClick={(e) => e.stopPropagation()}>
        <h2>{t('reader.voice.cast.title')}</h2>
        <label className="field">
          <span>{t('mix.ref')}</span>
          <input
            value={reference}
            placeholder={voiceReference(chapter.title) ?? t('mix.ref.placeholder')}
            onChange={(e) => setReference(e.target.value)}
            onBlur={() => setVoiceReference(chapter.title, reference)}
          />
          <small className="muted">{t('mix.ref.hint')}</small>
        </label>
        <h3>{t('mix.roles')}</h3>
        {hasGoogle ? (
          <>
            <ul className="cast-list eleven-cast">
              {ROLES.map((role) => {
                const voice = roleVoice(role);
                const sample: Member = { key: `role:${role}`, label: role === 'hero' ? (members.find((m) => m.key === hero)?.label ?? t('mix.role.hero')) : t(`mix.role.${role}`), seen: 0 };
                return (
                  <li key={role} style={{ '--hue': hueOf(role) } as CSSProperties}>
                    <span className="voice-dot" />
                    <span className="cast-name">{t(`mix.role.${role}`)}</span>
                    {role === 'hero' ? (
                      <select
                        className="chip"
                        style={{ width: 'auto', maxWidth: '10em' }}
                        value={members.find((m) => m.hero)?.key ?? ''}
                        aria-label={t('mix.role.hero')}
                        onChange={(e) => {
                          for (const m of members) if (m.hero) updateMember(chapter.title, m.key, { hero: undefined }, m.label);
                          const m = members.find((x) => x.key === e.target.value);
                          if (m) updateMember(chapter.title, m.key, { hero: true }, m.label);
                          refresh();
                        }}
                      >
                        <option value="">
                          {t('mix.hero.auto')}
                          {hero && !members.some((m) => m.hero) ? ` (${members.find((m) => m.key === hero)?.label ?? hero})` : ''}
                        </option>
                        {members
                          .filter((m) => m.key !== NARRATOR)
                          .map((m) => (
                            <option key={m.key} value={m.key}>
                              {m.label}
                            </option>
                          ))}
                      </select>
                    ) : (
                      <span />
                    )}
                    <span className="eleven-voice">
                      <select
                        value={voice}
                        aria-label={t(`mix.role.${role}`)}
                        onChange={(e) => {
                          const g = getSettings().google ?? { apiKey: '' };
                          updateSettings({ google: { ...g, [role]: e.target.value } });
                          setRolesShown((n) => n + 1);
                          refresh();
                        }}
                      >
                        {CHIRP_VOICES.map((v) => (
                          <option key={v.name} value={v.name}>
                            {v.name} · {v.gender === 'female' ? 'F' : 'H'} · {v.style}
                          </option>
                        ))}
                      </select>
                    </span>
                    <span className="eleven-actions">
                      <button
                        className="icon-btn"
                        onClick={() => void hear(`role:${role}`, sample, { via: 'google', voice })}
                        disabled={busy !== null}
                        aria-label={t('reader.voice.cast.hear')}
                        title={t('reader.voice.cast.hear')}
                      >
                        {busy === `role:${role}` ? <span className="spinner" aria-hidden="true" /> : <Icon name="voice" size={16} />}
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="muted small">{t('mix.roles.hint')}</p>
          </>
        ) : (
          <p className="muted small">{t('mix.roles.noKey')}</p>
        )}
        <h3>{t('reader.voice.cast.title')}</h3>
        <ul className="cast-list eleven-cast">
          {members.map((m) => {
            const now = current(m);
            return (
              <li key={m.key} style={{ '--hue': hueOf(m.key) } as CSSProperties}>
                <span className="voice-dot" />
                <span className="cast-name" title={m.label}>
                  {nameOf(m)}
                  {m.voiceDesc && <small className="muted cast-desc">{m.voiceDesc}</small>}
                </span>
                {m.key !== NARRATOR ? (
                  <button
                    className="chip"
                    title={t('reader.voice.cast.gender')}
                    onClick={() => {
                      const next = m.gender === 'female' ? 'male' : m.gender === 'male' ? undefined : 'female';
                      updateMember(chapter.title, m.key, { gender: next, via: undefined, picked: undefined }, m.label);
                      refresh();
                    }}
                  >
                    {genderLabel(m.gender)}
                  </button>
                ) : (
                  <span />
                )}
                <span className="eleven-voice">
                  {sourceOf(m)}
                  {m.picked ? ` · ${t('mix.picked')}` : ''}
                </span>
                <span className="eleven-actions">
                  <button className="btn small" onClick={() => setPicking(m)}>
                    {t('eleven.change')}
                  </button>
                  <button
                    className="icon-btn"
                    onClick={() => now && void hear(m.key, m, now)}
                    disabled={busy !== null || !now}
                    aria-label={t('reader.voice.cast.hear')}
                    title={t('reader.voice.cast.hear')}
                  >
                    {busy === m.key ? <span className="spinner" aria-hidden="true" /> : <Icon name="voice" size={16} />}
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
        {members.length === 1 && <p className="muted small">{t('reader.voice.cast.empty')}</p>}
        {error && !picking && <p className="error small">{error}</p>}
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
          <button className="btn primary" onClick={close}>
            {t('common.close')}
          </button>
        </div>
      </div>

      {picking && !elevenOpen && (
        <div className="modal-backdrop" onClick={(e) => {
            e.stopPropagation();
            setPicking(null);
          }}>
          <div className="modal cast-dialog voice-picker" role="dialog" aria-modal="true" aria-label={t('eleven.pick.title', { name: nameOf(picking) })} onClick={(e) => e.stopPropagation()}>
            <h2>{t('eleven.pick.title', { name: nameOf(picking) })}</h2>
            {picking.voiceDesc && <p className="muted small">{picking.voiceDesc}</p>}
            {googleKey() !== '' && (
              <>
                <h3>{t('mix.pick.google')}</h3>
                <ul className="voice-results">
                  {[...CHIRP_VOICES]
                    .sort((a, z) => Number(z.gender === picking.gender) - Number(a.gender === picking.gender))
                    .map((v) => (
                      <li key={v.name} className="list-row">
                        <span className="list-text">
                          <strong>{v.name}</strong>
                          <small>
                            {v.gender === 'female' ? t('reader.voice.woman') : t('reader.voice.man')} · {v.style}
                          </small>
                        </span>
                        <button className="icon-btn" disabled={busy !== null} onClick={() => void hear(`google:${v.name}`, picking, { via: 'google', voice: v.name })} aria-label={t('reader.voice.cast.hear')}>
                          {busy === `google:${v.name}` ? <span className="spinner" aria-hidden="true" /> : <Icon name="play" size={16} />}
                        </button>
                        <button className="btn small primary" onClick={() => choose(picking, { via: 'google', google: v.name })}>
                          {t('eleven.choose')}
                        </button>
                      </li>
                    ))}
                </ul>
              </>
            )}
            {hasEleven && (
              <>
                <h3>ElevenLabs</h3>
                <p className="muted small">{t('mix.pick.elevenHint')}</p>
                <button className="btn small primary" onClick={() => setElevenOpen(true)}>
                  {t('mix.pick.eleven')}
                </button>
              </>
            )}
            {natives.length > 0 && (
              <>
                <h3>NVIDIA</h3>
                <ul className="voice-results">
                  {natives.map((s) => (
                    <li key={s} className="list-row">
                      <span className="list-text">
                        <strong>{s}</strong>
                        <small>{SPEAKER_GENDER[s] === 'female' ? t('reader.voice.woman') : t('reader.voice.man')}</small>
                      </span>
                      <button className="icon-btn" disabled={busy !== null} onClick={() => void hear(`magpie:${s}`, picking, { via: 'magpie', speaker: s })} aria-label={t('reader.voice.cast.hear')}>
                        {busy === `magpie:${s}` ? <span className="spinner" aria-hidden="true" /> : <Icon name="play" size={16} />}
                      </button>
                      <button className="btn small primary" onClick={() => choose(picking, { via: 'magpie', magpie: { speaker: s, chosen: true } })}>
                        {t('eleven.choose')}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <h3>{t('mix.device')}</h3>
            <ul className="voice-results">
              {device.map((v) => (
                <li key={v.voice.voiceURI} className="list-row">
                  <span className="list-text">
                    <strong>{v.voice.name}</strong>
                    <small>{v.gender === 'female' ? t('reader.voice.woman') : v.gender === 'male' ? t('reader.voice.man') : ''}</small>
                  </span>
                  <button className="icon-btn" disabled={busy !== null} onClick={() => void hear(`device:${v.voice.name}`, picking, { via: 'device', voice: v.voice.name })} aria-label={t('reader.voice.cast.hear')}>
                    {busy === `device:${v.voice.name}` ? <span className="spinner" aria-hidden="true" /> : <Icon name="play" size={16} />}
                  </button>
                  <button className="btn small primary" onClick={() => choose(picking, { via: 'device', voice: v.voice.name, pitch: 1 })}>
                    {t('eleven.choose')}
                  </button>
                </li>
              ))}
            </ul>
            {device.length === 0 && <p className="muted small">{t('mix.pick.noDevice')}</p>}
            {error && <p className="error small">{error}</p>}
            <div className="sheet-actions">
              <span className="spacer" />
              <button className="btn" onClick={() => setPicking(null)}>
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}
      {picking && elevenOpen && (
        <div onClick={(e) => e.stopPropagation()}>
          <VoicePicker
            chapter={chapter}
            member={picking}
            onClose={() => setElevenOpen(false)}
            onChosen={(voice) => choose(picking, { via: 'eleven', eleven: { ...voice, chosen: true } })}
          />
        </div>
      )}
    </div>
  );
}
