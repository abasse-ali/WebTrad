import { useState } from 'react';
import { useT } from '../i18n';
import { NARRATOR, castOf, genderOfLabel, isNarrator, rememberSpeakers, roleOf } from '../lib/cast';
import type { Bubble, Chapter } from '../lib/types';
import { asName } from './Cover';

/** What the reader says of a bubble: who says it. */
export type SaidTo = Pick<Bubble, 'speaker' | 'gender' | 'kind' | 'told' | 'chorus'>;

/** The line being said, and what to do when the reader says who says it. */
export interface SaidNow {
  bubble: Bubble;
  onChange: (to: SaidTo) => void;
}

const OTHER = '+';

/**
 * Who says a bubble, chosen among the characters of the series, the
 * narrator, someone, or a name the AI never found. The voice follows it, and
 * nothing the AI answers later changes it (`told`).
 */
export function SaidBy({ chapter, bubble, onChange }: { chapter: Chapter } & SaidNow) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [gender, setGender] = useState<'male' | 'female'>('male');
  const role = roleOf(chapter.title, bubble);
  const members = castOf(chapter.title).filter((m) => m.key !== NARRATOR && !isNarrator(m.label));
  const known = role.key === NARRATOR || role.unknown || members.some((m) => m.key === role.key);

  const give = (to: SaidTo) => onChange({ chorus: undefined, ...to, told: true });
  /** A box said by a character is what they think. */
  const say = (speaker: string, g?: 'male' | 'female') => give({ speaker, gender: g, kind: bubble.kind === 'thought' || bubble.kind === 'narration' ? 'thought' : 'dialogue' });
  const add = () => {
    const label = name.replace(/\s+/g, ' ').trim();
    if (!label || isNarrator(label)) return;
    rememberSpeakers(chapter.title, [{ ...bubble, speaker: label, gender, chorus: undefined }]);
    say(label, gender);
    setAdding(false);
    setName('');
  };

  return (
    <>
      <select
        value={adding ? OTHER : role.key}
        aria-label={t('voice.said.by')}
        onChange={(e) => {
          const to = e.target.value;
          setAdding(to === OTHER);
          if (to === NARRATOR) give({ speaker: 'narrator', gender: undefined, kind: 'narration' });
          else if (to.startsWith('?')) give({ speaker: undefined, gender: (to.slice(1) || undefined) as Bubble['gender'], kind: 'dialogue' });
          else if (to !== OTHER) {
            const m = members.find((x) => x.key === to);
            if (m) say(m.label, m.gender);
          }
        }}
      >
        <option value={NARRATOR}>{t('reader.voice.narrator')}</option>
        {!known && <option value={role.key}>{asName(role.label ?? role.key)}</option>}
        {members.map((m) => (
          <option key={m.key} value={m.key}>
            {asName(m.label)}
          </option>
        ))}
        {role.key === '?' && <option value="?">{t('reader.voice.someone')}</option>}
        <option value="?male">{t('voice.said.man')}</option>
        <option value="?female">{t('voice.said.woman')}</option>
        <option value={OTHER}>{t('voice.said.other')}</option>
      </select>
      {adding && (
        <form
          className="said-new"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            value={name}
            autoFocus
            placeholder={t('voice.said.name')}
            aria-label={t('voice.said.name')}
            autoCapitalize="words"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => {
              setName(e.target.value);
              const told = genderOfLabel(e.target.value);
              if (told) setGender(told);
            }}
          />
          <button type="button" className="chip" title={t('reader.voice.cast.gender')} onClick={() => setGender(gender === 'male' ? 'female' : 'male')}>
            {t(gender === 'male' ? 'reader.voice.man' : 'reader.voice.woman')}
          </button>
          <button className="btn small primary" disabled={!name.trim()}>
            {t('voice.said.add')}
          </button>
        </form>
      )}
    </>
  );
}

/** At the top of the list of voices: the line the voice was saying, and who says it. */
export function SaidLine({ chapter, bubble, onChange }: { chapter: Chapter } & SaidNow) {
  const t = useT();
  return (
    <div className="said-line">
      <p>«&nbsp;{bubble.translation.replace(/\s+/g, ' ').trim().replace(/ (?=[?!:;»])/g, '\u00a0')}&nbsp;»</p>
      <div className="field">
        <span>{t('voice.said.by')}</span>
        <SaidBy chapter={chapter} bubble={bubble} onChange={onChange} />
        <small className="muted">{t('voice.said.hint')}</small>
      </div>
    </div>
  );
}
