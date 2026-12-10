import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useT } from '../i18n';
import { castOf, isNarrator, resetVoices, updateMember, type CastMember } from '../lib/cast';
import { NARRATOR, accountCredits, accountVoices, forgetAccountVoices, sampleAudio, voiceOf } from '../lib/dub';
import {
  addLibraryVoice,
  designVoices,
  keepDesignedVoice,
  searchLibrary,
  type Credits,
  type DesignedVoice,
  type ElevenVoice,
  type LibraryVoice,
} from '../lib/eleven';
import { getSettings } from '../lib/settings';
import { decode, playEffect, unlockStage } from '../lib/stage';
import type { Chapter } from '../lib/types';
import { Icon } from './Icon';

type Member = CastMember & { key: string };

function hueOf(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/** One player for every sample heard in these dialogs (the previous one stops). */
let player: HTMLAudioElement | null = null;
function hearUrl(url: string): void {
  player?.pause();
  player = new Audio(url);
  void player.play().catch(() => undefined);
}

/**
 * The characters of the series and their ElevenLabs voices: each can be given
 * a voice of the account, of ElevenLabs' library, or one made from a
 * description, and heard at once.
 */
export function ElevenCast({ chapter, onClose, onPause }: { chapter: Chapter; onClose: () => void; onPause: () => void }) {
  const t = useT();
  const [cast, setCast] = useState<Member[]>(() => castOf(chapter.title));
  const [credits, setCredits] = useState<Credits | undefined>();
  const [picking, setPicking] = useState<Member | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => setCast(castOf(chapter.title));

  useEffect(() => {
    onPause();
    void accountCredits(true).then(setCredits);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const narrator: Member = cast.find((m) => m.key === NARRATOR) ?? { key: NARRATOR, label: t('reader.voice.narrator'), seen: 0 };
  const members = [narrator, ...cast.filter((m) => m.key !== NARRATOR && !isNarrator(m.label))];

  const hear = async (m: Member) => {
    unlockStage();
    setError(null);
    setBusy(m.key);
    try {
      const voice = m.eleven ?? (await voiceOf(chapter.title, m.key === NARRATOR ? { kind: 'narration' } : { speaker: m.label, gender: m.gender, kind: 'dialogue' }));
      refresh();
      if (!voice) throw new Error(t('eleven.noVoices'));
      const bytes = await sampleAudio(voice.id, t('reader.voice.sample', { name: m.key === NARRATOR ? t('reader.voice.narrator') : m.label }), chapter.targetLang);
      playEffect(await decode(`sample:${voice.id}:${m.key}`, bytes));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const genderLabel = (g?: string) => (g === 'female' ? 'F' : g === 'male' ? 'H' : '?');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal cast-dialog" role="dialog" aria-modal="true" aria-label={t('reader.voice.cast.title')} onClick={(e) => e.stopPropagation()}>
        <h2>{t('reader.voice.cast.title')}</h2>
        <ul className="cast-list eleven-cast">
          {members.map((m) => (
            <li key={m.key} style={{ '--hue': hueOf(m.key) } as CSSProperties}>
              <span className="voice-dot" />
              <span className="cast-name" title={m.label}>
                {m.key === NARRATOR ? t('reader.voice.narrator') : m.label}
                {m.voiceDesc && <small className="muted cast-desc">{m.voiceDesc}</small>}
              </span>
              {m.key !== NARRATOR ? (
                <button
                  className="chip"
                  title={t('reader.voice.cast.gender')}
                  onClick={() => {
                    const next = m.gender === 'female' ? 'male' : m.gender === 'male' ? undefined : 'female';
                    updateMember(chapter.title, m.key, { gender: next, eleven: m.eleven?.chosen ? m.eleven : undefined }, m.label);
                    refresh();
                  }}
                >
                  {genderLabel(m.gender)}
                </button>
              ) : (
                <span />
              )}
              <span className="eleven-voice">{m.eleven ? `${m.eleven.name}${m.eleven.chosen ? '' : ` · ${t('reader.voice.cast.auto')}`}` : t('reader.voice.cast.auto')}</span>
              <span className="eleven-actions">
                <button className="btn small" onClick={() => setPicking(m)}>
                  {t('eleven.change')}
                </button>
                <button className="icon-btn" onClick={() => void hear(m)} disabled={busy !== null} aria-label={t('reader.voice.cast.hear')} title={t('reader.voice.cast.hear')}>
                  {busy === m.key ? <span className="spinner" aria-hidden="true" /> : <Icon name="voice" size={16} />}
                </button>
              </span>
            </li>
          ))}
        </ul>
        {members.length === 1 && <p className="muted small">{t('reader.voice.cast.empty')}</p>}
        {error && <p className="error small">{error}</p>}
        {credits && (
          <p className="muted small">
            {t('eleven.credits', { left: credits.left.toLocaleString(), limit: credits.limit.toLocaleString() })} ·{' '}
            {t('eleven.slots', { used: credits.voiceSlotsUsed, limit: credits.voiceLimit })}
          </p>
        )}
        <p className="muted small">{t('eleven.cast.hint')}</p>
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
      {picking && (
        <VoicePicker
          chapter={chapter}
          member={picking}
          credits={credits}
          onClose={() => setPicking(null)}
          onChosen={(voice) => {
            updateMember(chapter.title, picking.key, { eleven: { ...voice, chosen: true } }, picking.key === NARRATOR ? 'Narrateur' : picking.label);
            setPicking(null);
            refresh();
            void accountCredits(true).then(setCredits);
          }}
        />
      )}
    </div>
  );
}

type Tab = 'mine' | 'library' | 'design';

const AGES: Record<string, string> = { child: 'young', teen: 'young', 'young adult': 'young', adult: 'middle_aged', old: 'old' };

export function VoicePicker({
  chapter,
  member,
  credits,
  onClose,
  onChosen,
}: {
  chapter: Chapter;
  member: Member;
  credits?: Credits;
  onClose: () => void;
  onChosen: (voice: { id: string; name: string }) => void;
}) {
  const t = useT();
  const key = getSettings().eleven.apiKey.trim();
  const name = member.key === NARRATOR ? t('reader.voice.narrator') : member.label;
  const [tab, setTab] = useState<Tab>('mine');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Mine.
  const [mine, setMine] = useState<ElevenVoice[] | null>(null);
  // Library.
  const [search, setSearch] = useState('');
  const [gender, setGender] = useState(member.gender ?? '');
  const [age, setAge] = useState(member.age ? (AGES[member.age.toLowerCase()] ?? '') : '');
  const [sameLanguage, setSameLanguage] = useState(true);
  const [found, setFound] = useState<LibraryVoice[] | null>(null);
  // Design.
  const [description, setDescription] = useState(
    member.voiceDesc ??
      (member.key === NARRATOR
        ? 'Calm, warm narrator voice, clear diction, anime dub'
        : `${member.gender === 'female' ? 'Woman' : member.gender === 'male' ? 'Man' : 'Character'}${member.age ? `, ${member.age}` : ''}, anime dub voice, expressive`),
  );
  const [designs, setDesigns] = useState<DesignedVoice[] | null>(null);
  const slotsFull = credits ? credits.voiceSlotsUsed >= credits.voiceLimit && credits.voiceLimit > 0 : false;
  const loaded = useRef(false);

  const run = async (job: () => Promise<void>) => {
    setError(null);
    setLoading(true);
    try {
      await job();
    } catch (err) {
      const e = err as Error & { code?: string };
      setError(e.code === 'slots' ? t('eleven.slotsFull') : e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'mine' && !loaded.current) {
      loaded.current = true;
      void run(async () => setMine(await accountVoices(true)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const lookUp = () =>
    run(async () =>
      setFound(
        await searchLibrary(key, {
          search,
          gender: gender || undefined,
          age: age || undefined,
          language: sameLanguage ? chapter.targetLang.split(/[-_]/)[0] : undefined,
        }),
      ),
    );

  const labels = (v: ElevenVoice) => [v.gender, v.age?.replace('_', ' '), v.accent, v.description].filter(Boolean).join(' · ');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal cast-dialog voice-picker" role="dialog" aria-modal="true" aria-label={t('eleven.pick.title', { name })} onClick={(e) => e.stopPropagation()}>
        <h2>{t('eleven.pick.title', { name })}</h2>
        <div className="tabs" role="tablist">
          {(['mine', 'library', 'design'] as Tab[]).map((x) => (
            <button key={x} role="tab" aria-selected={tab === x} className={tab === x ? 'active' : ''} onClick={() => setTab(x)}>
              {t(`eleven.tab.${x}`)}
            </button>
          ))}
        </div>

        {tab === 'mine' && (
          <ul className="voice-results">
            {mine?.map((v) => (
              <li key={v.id} className="list-row">
                <span className="list-text">
                  <strong>{v.name}</strong>
                  <small>{labels(v)}</small>
                </span>
                {v.previewUrl && (
                  <button className="icon-btn" onClick={() => hearUrl(v.previewUrl!)} aria-label={t('reader.voice.cast.hear')}>
                    <Icon name="play" size={16} />
                  </button>
                )}
                <button className="btn small primary" onClick={() => onChosen({ id: v.id, name: v.name })}>
                  {t('eleven.choose')}
                </button>
              </li>
            ))}
            {mine?.length === 0 && <p className="muted small">{t('eleven.noVoices')}</p>}
          </ul>
        )}

        {tab === 'library' && (
          <>
            <div className="voice-filters">
              <input value={search} placeholder={t('eleven.lib.search')} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void lookUp()} />
              <select value={gender} onChange={(e) => setGender(e.target.value)} aria-label={t('reader.voice.cast.gender')}>
                <option value="">{t('eleven.lib.anyGender')}</option>
                <option value="female">{t('reader.voice.woman')}</option>
                <option value="male">{t('reader.voice.man')}</option>
              </select>
              <select value={age} onChange={(e) => setAge(e.target.value)} aria-label={t('eleven.lib.age')}>
                <option value="">{t('eleven.lib.anyAge')}</option>
                <option value="young">{t('eleven.lib.young')}</option>
                <option value="middle_aged">{t('eleven.lib.middle')}</option>
                <option value="old">{t('eleven.lib.old')}</option>
              </select>
              <label className="row small">
                <input type="checkbox" checked={sameLanguage} onChange={(e) => setSameLanguage(e.target.checked)} /> {t('eleven.lib.sameLanguage')}
              </label>
              <button className="btn small primary" onClick={() => void lookUp()} disabled={loading}>
                <Icon name="search" size={14} /> {t('eleven.lib.go')}
              </button>
            </div>
            {slotsFull && <p className="muted small">{t('eleven.slotsFull')}</p>}
            <ul className="voice-results">
              {found?.map((v) => (
                <li key={`${v.publicOwnerId}/${v.id}`} className="list-row">
                  <span className="list-text">
                    <strong>{v.name}</strong>
                    <small>{labels(v)}</small>
                  </span>
                  {v.previewUrl && (
                    <button className="icon-btn" onClick={() => hearUrl(v.previewUrl!)} aria-label={t('reader.voice.cast.hear')}>
                      <Icon name="play" size={16} />
                    </button>
                  )}
                  <button
                    className="btn small primary"
                    disabled={loading}
                    onClick={() =>
                      void run(async () => {
                        const id = await addLibraryVoice(key, v, `${v.name} (${name})`);
                        forgetAccountVoices();
                        onChosen({ id, name: v.name });
                      })
                    }
                  >
                    {t('eleven.lib.add')}
                  </button>
                </li>
              ))}
              {found?.length === 0 && <p className="muted small">{t('eleven.lib.none')}</p>}
            </ul>
          </>
        )}

        {tab === 'design' && (
          <>
            <label className="field">
              <span>{t('eleven.design.describe')}</span>
              <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <p className="muted small">{t('eleven.design.hint')}</p>
            <button className="btn primary" disabled={loading || description.trim().length < 10} onClick={() => void run(async () => setDesigns((await designVoices(key, description)).previews))}>
              <Icon name="sparkles" size={16} /> {t('eleven.design.go')}
            </button>
            <ul className="voice-results">
              {designs?.map((d, i) => (
                <li key={d.generatedId} className="list-row">
                  <span className="list-text">
                    <strong>{t('eleven.design.option', { n: i + 1 })}</strong>
                  </span>
                  <button className="icon-btn" onClick={() => hearUrl(d.sample)} aria-label={t('reader.voice.cast.hear')}>
                    <Icon name="play" size={16} />
                  </button>
                  <button
                    className="btn small primary"
                    disabled={loading}
                    onClick={() =>
                      void run(async () => {
                        const id = await keepDesignedVoice(key, `${name} (WebTrad)`, description, d.generatedId);
                        forgetAccountVoices();
                        onChosen({ id, name: `${name} (WebTrad)` });
                      })
                    }
                  >
                    {t('eleven.design.keep')}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {loading && (
          <p className="muted small">
            <span className="spinner" aria-hidden="true" /> {t('common.loading')}
          </p>
        )}
        {error && <p className="error small">{error}</p>}
        <div className="sheet-actions">
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
