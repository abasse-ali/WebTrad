import { useEffect, useState, type ReactNode } from 'react';
import { formatBytes, useT, type Translate } from '../i18n';
import { useStorageEstimate } from '../hooks';
import { clearAll } from '../lib/db';
import { displayName } from '../lib/languages';
import { clearLayoutCache } from '../lib/layout';
import { isNativeApp } from '../lib/native';
import { clearAllPositions } from '../lib/progress';
import { LLM_PRESETS, updateSettings, useSettings } from '../lib/settings';
import { paletteOf, PALETTES } from '../lib/tintpalettes';
import { builtinAvailability, hasBuiltinTranslator } from '../lib/translate/chrome';
import type { FontId, LetterCase, OcrEngine, ProviderId, Settings, ThemeId } from '../lib/types';
import { checkNow, installNow, type UpdateStatus } from '../lib/update';
import { AiSettings } from './AiSettings';
import { BackupPanel } from './BackupPanel';
import { Icon, type IconName } from './Icon';
import { LangSelect } from './LangSelect';
import { Range } from './Range';
import { VoiceSettings } from './VoiceSettings';

const PROVIDERS: ProviderId[] = ['auto', 'chrome', 'google', 'mymemory', 'llm'];

/** The AI does something here: it reads the pages, or translates them. */
const usesAi = (s: Settings) => s.provider === 'llm' || s.ocrEngine === 'vision';

interface Section {
  id: string;
  icon: IconName;
  title: Parameters<Translate>[0];
  /** What is chosen there, in a word or two. */
  value?: (s: Settings, t: Translate) => string | undefined;
  page: () => ReactNode;
}

/** The pages of the settings, in the groups they are listed in ("#/settings/<id>"). */
const GROUPS: Section[][] = [
  [
    { id: 'languages', icon: 'globe', title: 'settings.languages', value: (s) => displayName(s.targetLang, s.uiLang), page: () => <LanguagesPage /> },
    { id: 'translation', icon: 'translate', title: 'settings.translation', value: (s, t) => t(`settings.provider.${s.provider}.short`), page: () => <TranslationPage /> },
    { id: 'text', icon: 'scan', title: 'settings.ocr', value: (s, t) => t(`settings.ocrEngine.${s.ocrEngine}.short`), page: () => <TextPage /> },
    {
      id: 'ai',
      icon: 'chip',
      title: 'settings.llm',
      value: (s) => LLM_PRESETS.find((p) => p.id === s.llm.preset)?.label.replace(/\s*\(.*\)$/, ''),
      page: () => <AiSettings />,
    },
  ],
  [
    { id: 'voice', icon: 'voice', title: 'settings.voice', value: (s, t) => t(`settings.voice.engine.${s.voiceEngine}.short`), page: () => <VoiceSettings /> },
    { id: 'reader', icon: 'book', title: 'settings.reader', value: (s, t) => t(`settings.font.${s.font}`), page: () => <ReaderPage /> },
    { id: 'import', icon: 'link', title: 'settings.import', page: () => <ImportPage /> },
  ],
  [{ id: 'storage', icon: 'drive', title: 'settings.storage', page: () => <StoragePage /> }],
];

/** The settings: a list of pages, each with a few choices. */
export function SettingsPage({ page }: { page?: string }) {
  const t = useT();
  const s = useSettings();
  const storage = useStorageEstimate([]);
  const section = GROUPS.flat().find((x) => x.id === page);

  if (section) {
    return (
      <div className="settings settings-page">
        <div className="screen-bar">
          <a className="round-btn" href="#/settings" aria-label={t('settings.title')}>
            <Icon name="back" size={22} />
          </a>
        </div>
        <h1>{t(section.title)}</h1>
        {section.page()}
      </div>
    );
  }

  return (
    <div className="settings">
      <header className="screen-head">
        <h1>{t('settings.title')}</h1>
      </header>
      <AppCard />
      <section className="panel">
        <h2>{t('settings.theme')}</h2>
        <div className="segmented" role="group" aria-label={t('settings.theme')}>
          {(['auto', 'light', 'dark'] as ThemeId[]).map((id) => (
            <button key={id} className={s.theme === id ? 'active' : ''} aria-pressed={s.theme === id} onClick={() => updateSettings({ theme: id })}>
              {t(`settings.theme.${id}`)}
            </button>
          ))}
        </div>
      </section>
      {GROUPS.map((group) => (
        <ul className="list" key={group[0].id}>
          {group
            .filter((x) => x.id !== 'ai' || usesAi(s))
            .map((x) => (
              <li key={x.id}>
                <SettingsLink
                  href={`#/settings/${x.id}`}
                  icon={x.icon}
                  name={t(x.title)}
                  value={x.id === 'storage' && storage ? formatBytes(storage.usage) : x.value?.(s, t)}
                />
              </li>
            ))}
          {group[0].id === 'storage' && (
            <li>
              <SettingsLink href="#/log" icon="list" name={t('log.title')} />
            </li>
          )}
        </ul>
      ))}
      <p className="muted small center">{t('settings.about.text')}</p>
    </div>
  );
}

function SettingsLink({ href, icon, name, value }: { href: string; icon: IconName; name: string; value?: string }) {
  return (
    <a className="list-row go-row settings-link" href={href}>
      <Icon name={icon} size={23} />
      <span>{name}</span>
      <span className="settings-value">{value}</span>
      <Icon name="forward" size={18} />
    </a>
  );
}

/** The app and its version and, on the iPhone, looking for a new one without a computer. */
function AppCard() {
  const t = useT();
  const [state, setState] = useState<UpdateStatus | 'checking' | 'error' | 'busy'>();
  const check = () => {
    setState('checking');
    checkNow().then(setState, () => setState('error'));
  };
  return (
    <div className="app-card main">
      <img src="./icon.svg" alt="" />
      <div className="list-text">
        <strong>WebTrad</strong>
        <small>
          {t('update.version')} {__WEB_BUILD__ || __APP_BUILD__}
        </small>
        {state && state !== 'checking' && <small role="status">{t(`update.${state}`)}</small>}
        {isNativeApp() &&
          (state === 'ready' ? (
            <button className="btn primary small" onClick={() => void installNow().then((ok) => !ok && setState('busy'))}>
              {t('update.install')}
            </button>
          ) : (
            <button className="btn small" disabled={state === 'checking'} onClick={check}>
              {state === 'checking' && <span className="spinner" aria-hidden="true" />} {t('update.check')}
            </button>
          ))}
      </div>
    </div>
  );
}

/** The way to the AI's own page, from what makes use of it. */
function AiLink() {
  const t = useT();
  const s = useSettings();
  if (!usesAi(s)) return null;
  return (
    <ul className="list">
      <li>
        <SettingsLink href="#/settings/ai" icon="chip" name={t('settings.llm')} value={LLM_PRESETS.find((p) => p.id === s.llm.preset)?.label.replace(/\s*\(.*\)$/, '')} />
      </li>
    </ul>
  );
}

function LanguagesPage() {
  const t = useT();
  const s = useSettings();
  return (
    <section className="panel">
      <label className="field">
        <span>{t('settings.defaultTarget')}</span>
        <LangSelect kind="target" value={s.targetLang} onChange={(v) => updateSettings({ targetLang: v })} />
      </label>
      <label className="field">
        <span>{t('settings.defaultSource')}</span>
        <LangSelect kind="source" value={s.sourceLang} onChange={(v) => updateSettings({ sourceLang: v })} />
      </label>
      <label className="field">
        <span>{t('settings.uiLang')}</span>
        <select value={s.uiLang} onChange={(e) => updateSettings({ uiLang: e.target.value as 'fr' | 'en' })}>
          <option value="fr">Français</option>
          <option value="en">English</option>
        </select>
      </label>
    </section>
  );
}

function TranslationPage() {
  const t = useT();
  const s = useSettings();
  const [builtin, setBuiltin] = useState<string>('…');

  useEffect(() => {
    if (!hasBuiltinTranslator()) {
      setBuiltin(t('settings.builtinMissing'));
      return;
    }
    let alive = true;
    setBuiltin('…');
    // With auto-detection the pair is only known per chapter: probe a common one.
    const source = s.sourceLang === 'auto' ? (s.targetLang === 'en' ? 'ko' : 'en') : s.sourceLang;
    void builtinAvailability(source, s.targetLang).then((a) => {
      if (!alive) return;
      setBuiltin(
        a === 'unavailable'
          ? t('settings.builtinPair', { source: displayName(source, s.uiLang), target: displayName(s.targetLang, s.uiLang) })
          : t(`settings.builtin.${a}`),
      );
    });
    return () => {
      alive = false;
    };
  }, [s.sourceLang, s.targetLang, s.uiLang, t]);

  return (
    <>
      <section className="panel">
        <fieldset className="choices">
          <legend>{t('settings.provider')}</legend>
          {/* (No iPhone has the translator of Chrome and Edge.) */}
          {PROVIDERS.filter((p) => p !== 'chrome' || s.provider === p || !isNativeApp()).map((p) => (
            <label key={p} className={`choice ${s.provider === p ? 'active' : ''}`}>
              <input type="radio" name="provider" checked={s.provider === p} onChange={() => updateSettings({ provider: p })} />
              <span>
                <strong>{t(`settings.provider.${p}`)}</strong>
                <small>{t(`settings.provider.${p}.desc`)}</small>
                {p === 'chrome' && <small className="status">{builtin}</small>}
              </span>
            </label>
          ))}
        </fieldset>
        {(s.provider === 'mymemory' || s.provider === 'google' || s.provider === 'auto') && (
          <label className="field">
            <span>{t('settings.email')}</span>
            <input type="email" value={s.myMemoryEmail} placeholder="nom@example.com" onChange={(e) => updateSettings({ myMemoryEmail: e.target.value })} />
          </label>
        )}
      </section>
      <AiLink />
    </>
  );
}

function TextPage() {
  const t = useT();
  const s = useSettings();
  return (
    <>
      <section className="panel">
        <fieldset className="choices">
          <legend>{t('settings.ocrEngine')}</legend>
          {(['vision', 'tesseract'] as OcrEngine[]).map((o) => (
            <label key={o} className={`choice ${s.ocrEngine === o ? 'active' : ''}`}>
              <input type="radio" name="ocr" checked={s.ocrEngine === o} onChange={() => updateSettings({ ocrEngine: o })} />
              <span>
                <strong>{t(`settings.ocrEngine.${o}`)}</strong>
                <small>{t(`settings.ocrEngine.${o}.desc`)}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {s.ocrEngine === 'tesseract' && (
          <label className="field">
            <span>{t('settings.minConfidence', { n: s.minConfidence })}</span>
            <Range min={10} max={90} step={5} value={s.minConfidence} onChange={(e) => updateSettings({ minConfidence: Number(e.target.value) })} />
          </label>
        )}
        {s.ocrEngine === 'vision' && (
          <label className="check">
            <input type="checkbox" checked={s.longPassages === true} onChange={(e) => updateSettings({ longPassages: e.target.checked })} />
            <span>
              {t('settings.longPassages')}
              <small className="block muted">{t('settings.longPassages.hint')}</small>
            </span>
          </label>
        )}
      </section>
      <AiLink />
    </>
  );
}

/** How the translation is lettered and, on the iPhone, what its buttons do. */
function ReaderPage() {
  const t = useT();
  const s = useSettings();
  return (
    <>
      <section className="panel">
        <h2>{t('settings.render')}</h2>
        <label className="field">
          <span>{t('settings.font')}</span>
          <select
            value={s.font}
            onChange={(e) => {
              clearLayoutCache();
              updateSettings({ font: e.target.value as FontId });
            }}
          >
            {(['auto', 'comic', 'sans', 'serif'] as FontId[]).map((f) => (
              <option key={f} value={f}>
                {t(`settings.font.${f}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t('settings.letterCase')}</span>
          <select value={s.letterCase} onChange={(e) => updateSettings({ letterCase: e.target.value as LetterCase })}>
            {(['original', 'upper', 'normal'] as LetterCase[]).map((c) => (
              <option key={c} value={c}>
                {t(`settings.letterCase.${c}`)}
              </option>
            ))}
          </select>
        </label>
      </section>
      <section className="panel">
        <h2>{t('settings.colour.title')}</h2>
        <label className="check">
          <input type="checkbox" checked={s.colour === true} onChange={(e) => updateSettings({ colour: e.target.checked })} />
          <span>
            {t('settings.colour')}
            <small className="block muted">{t('settings.colour.hint')}</small>
          </span>
        </label>
        <label className="field">
          <span>{t('settings.palette')}</span>
          <select value={paletteOf(s.palette).name} onChange={(e) => updateSettings({ palette: e.target.value })}>
            {PALETTES.map(({ name }) => (
              <option key={name} value={name}>
                {t(`palette.${name}`)}
              </option>
            ))}
          </select>
          <small className="block muted">{t('settings.palette.hint')}</small>
        </label>
      </section>
      {isNativeApp() && (
        <section className="panel">
          <h2>{t('settings.device')}</h2>
          <label className="check">
            <input type="checkbox" checked={s.background} onChange={(e) => updateSettings({ background: e.target.checked })} />
            <span>
              {t('settings.background')}
              <small className="block muted">{t('settings.background.hint')}</small>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.volumeButtons !== false} onChange={(e) => updateSettings({ volumeButtons: e.target.checked })} />
            <span>
              {t('settings.volumeButtons')}
              <small className="block muted">{t('settings.volumeButtons.hint')}</small>
            </span>
          </label>
          {s.volumeButtons !== false && (
            <label className="field">
              <span>{t('settings.volumeStep')}</span>
              <select value={s.volumeStep ?? 'medium'} onChange={(e) => updateSettings({ volumeStep: e.target.value as 'short' | 'medium' | 'long' })}>
                {(['short', 'medium', 'long'] as const).map((id) => (
                  <option key={id} value={id}>
                    {t(`settings.volumeStep.${id}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
      )}
      <section className="panel">
        <h2>{t('settings.export')}</h2>
        <label className="field">
          <span>{t('settings.exportMax', { n: s.exportMaxMB > 0 ? formatBytes(s.exportMaxMB * 1_000_000) : t('settings.exportMax.none') })}</span>
          <Range min={0} max={200} step={5} value={s.exportMaxMB} onChange={(e) => updateSettings({ exportMaxMB: Number(e.target.value) })} />
        </label>
        <p className="muted">{t('settings.exportMax.desc')}</p>
      </section>
    </>
  );
}

function ImportPage() {
  const t = useT();
  const s = useSettings();
  return (
    <section className="panel">
      <label className="field">
        <span>{t('settings.corsProxy')}</span>
        <input
          value={s.corsProxy}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="https://mon-proxy.workers.dev/?url={url}&referer={referer}"
          onChange={(e) => updateSettings({ corsProxy: e.target.value })}
        />
      </label>
      <p className="muted">{t('settings.corsProxy.desc')}</p>
    </section>
  );
}

function StoragePage() {
  const t = useT();
  const [cleared, setCleared] = useState(0);
  const storage = useStorageEstimate([cleared]);
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    void navigator.storage
      ?.persisted?.()
      .then(setPersisted)
      .catch(() => undefined);
  }, [cleared]);

  const wipe = async () => {
    if (!window.confirm(t('settings.storage.confirm'))) return;
    await clearAll();
    clearAllPositions();
    setCleared((n) => n + 1);
  };

  return (
    <>
      <BackupPanel />
      <section className="panel">
        <h2>{t('settings.storage.place')}</h2>
        {storage && (
          <>
            <p className="muted">{t('settings.storage.used', { used: formatBytes(storage.usage), quota: formatBytes(storage.quota) })}</p>
            {storage.quota > 0 && (
              <span className="bar" aria-hidden="true">
                <span style={{ transform: `scaleX(${Math.min(1, Math.max(0.01, storage.usage / storage.quota))})` }} />
              </span>
            )}
          </>
        )}
        {/* An app keeps its library: only a browser may clear it. */}
        {persisted !== null && !isNativeApp() && <p className="muted">{t(persisted ? 'settings.storage.persisted' : 'settings.storage.volatile')}</p>}
        <button className="btn danger wide" onClick={() => void wipe()}>
          <Icon name="trash" size={19} /> {t('settings.storage.clear')}
        </button>
      </section>
    </>
  );
}
