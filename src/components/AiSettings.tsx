import { useState } from 'react';
import { useT } from '../i18n';
import { switched } from '../lib/backup';
import { LLM_PRESETS, updateSettings, useSettings } from '../lib/settings';
import { checkVisionModel, listModels, testLlm, type ModelCheck, type ModelInfo } from '../lib/translate/llm';
import { Icon } from './Icon';
import { UsageMeter } from './UsageMeter';

/** The AI that reads and translates the pages: who provides it, its key and its model. */
export function AiSettings() {
  const t = useT();
  const s = useSettings();
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [allModels, setAllModels] = useState<ModelInfo[] | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [checks, setChecks] = useState<ModelCheck[] | null>(null);
  const [checking, setChecking] = useState<{ done: number; total: number } | null>(null);
  const preset = LLM_PRESETS.find((p) => p.id === s.llm.preset) ?? LLM_PRESETS[LLM_PRESETS.length - 1];

  const loadModels = async () => {
    setModelsError(null);
    setChecks(null);
    try {
      const list = await listModels(s.llm);
      setAllModels(list);
      if (list.length === 0) setModelsError(t('settings.llm.noModels'));
    } catch (err) {
      setAllModels(null);
      setModelsError((err as Error).message);
    }
  };
  // Where prices are known (OpenRouter), only the free models are offered.
  const priced = (allModels ?? []).some((m) => m.free !== undefined);
  const offered = (allModels ?? []).filter((m) => !priced || m.free);
  const models = allModels ? offered.map((m) => m.id) : null;
  const visionModels = offered.filter((m) => m.vision).map((m) => m.id);
  const textModels = offered.filter((m) => !m.vision).map((m) => m.id);

  /** Tries every image-reading model on a small image: which answer, read it right, and how fast. */
  const checkModels = async () => {
    const list = visionModels.slice(0, 40);
    const results: ModelCheck[] = [];
    setChecks([]);
    setChecking({ done: 0, total: list.length });
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const model = list[next++];
        results.push(await checkVisionModel(s.llm, model));
        setChecks([...results]);
        setChecking({ done: results.length, total: list.length });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setChecking(null);
  };
  const working = (checks ?? []).filter((c) => c.ok).sort((a, b) => a.ms - b.ms);
  const failed = (checks ?? []).filter((c) => !c.ok).length;
  const pickModel = (model: string) => {
    updateSettings({ llm: { ...s.llm, model } });
    setTest(null);
  };

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    let llm = s.llm;
    if (!llm.model.trim() && preset.model) {
      llm = { ...llm, model: preset.model };
      updateSettings({ llm });
    }
    try {
      const out = await testLlm(llm);
      setTest({ ok: true, text: t('settings.llm.testOk', { text: out }) });
    } catch (err) {
      setTest({ ok: false, text: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <section className="panel">
        <label className="field">
          <span>{t('settings.llm.preset')}</span>
          <select
            value={preset.id}
            onChange={(e) => {
              // The current provider's key and model are kept for later;
              // the chosen one gets back its own (or its defaults).
              updateSettings({ llm: switched(s.llm, e.target.value) });
              setTest(null);
              setAllModels(null);
              setChecks(null);
              setModelsError(null);
            }}
          >
            {LLM_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {preset.note && <p className="muted">{preset.note[s.uiLang]}</p>}
        <label className="field">
          <span className="field-row">
            {t('settings.llm.apiKey')}
            {preset.keyUrl && (
              <a className="link-btn" href={preset.keyUrl} target="_blank" rel="noreferrer">
                {t('settings.llm.getKey')}
              </a>
            )}
          </span>
          <input type="password" autoComplete="off" value={s.llm.apiKey} onChange={(e) => updateSettings({ llm: { ...s.llm, apiKey: e.target.value } })} />
        </label>
        <p className="muted">{t('settings.llm.keyNote')}</p>
        <button className="btn primary wide" onClick={() => void runTest()} disabled={testing || !s.llm.baseUrl}>
          {testing ? <span className="spinner" aria-hidden="true" /> : <Icon name="check" size={19} />} {t('common.test')}
        </button>
        {test && (
          <p className={`notice ${test.ok ? 'ok' : 'error'}`} role="status">
            {test.text}
          </p>
        )}
        <p className="muted usage-line">
          <UsageMeter detailed />
        </p>
      </section>

      <section className="panel">
        <h2>{t('settings.llm.model')}</h2>
        <label className="field">
          <span>{t('settings.llm.modelName')}</span>
          <input
            value={s.llm.model}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={preset.model}
            onChange={(e) => updateSettings({ llm: { ...s.llm, model: e.target.value } })}
            onBlur={(e) => {
              // An emptied field falls back to the provider's default model.
              if (!e.target.value.trim() && preset.model) pickModel(preset.model);
            }}
          />
        </label>
        <button className="btn wide" onClick={() => void loadModels()} disabled={!s.llm.baseUrl}>
          <Icon name="list" size={19} /> {t('settings.llm.listModels')}
        </button>
        {modelsError && <p className="notice error">{modelsError}</p>}
        {models && models.length > 0 && (
          <label className="field">
            <span>{t('settings.llm.modelsFound', { n: models.length })}</span>
            {/* A real list: iPhone Safari shows no suggestions for an empty text field. */}
            <select value={models.includes(s.llm.model) ? s.llm.model : ''} onChange={(e) => e.target.value && pickModel(e.target.value)}>
              <option value="">{t('settings.llm.pickModel')}</option>
              {visionModels.length > 0 && (
                <optgroup label={t('settings.llm.visionModels')}>
                  {visionModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </optgroup>
              )}
              {textModels.length > 0 && (
                <optgroup label={t('settings.llm.textModels')}>
                  {textModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}
        {visionModels.length > 0 && (
          <div className="model-check">
            <button className="btn wide" onClick={() => void checkModels()} disabled={checking !== null}>
              {checking ? <span className="spinner" aria-hidden="true" /> : <Icon name="sparkles" size={19} />}{' '}
              {checking ? t('settings.llm.checking', checking) : t('settings.llm.check', { n: Math.min(40, visionModels.length) })}
            </button>
            {checks && !checking && <p className="muted">{t('settings.llm.checked', { ok: working.length, failed })}</p>}
            {working.length > 0 && (
              <ul className="model-results">
                {working.map((c, i) => (
                  <li key={c.model}>
                    <button className={`choice ${s.llm.model === c.model ? 'active' : ''}`} onClick={() => pickModel(c.model)}>
                      <span>
                        <strong>
                          {c.model} {i === 0 ? `· ${t('settings.llm.fastest')}` : ''}
                        </strong>
                        <small>{(c.ms / 1000).toFixed(1)} s</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="panel">
        <h2>{t('settings.llm.proofModel')}</h2>
        <label className="field">
          <span>{t('settings.llm.modelName')}</span>
          <input
            value={s.llm.proofModel ?? ''}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={s.llm.preset === 'nvidia' ? 'auto' : preset.model || s.llm.model}
            onChange={(e) => updateSettings({ llm: { ...s.llm, proofModel: e.target.value } })}
          />
        </label>
        <p className="muted">{t('settings.llm.proofNote')}</p>
      </section>

      <section className="panel">
        <h2>{t('settings.llm.address')}</h2>
        <label className="field">
          <span>{t('settings.llm.baseUrl')}</span>
          <input
            value={s.llm.baseUrl}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder="https://…/v1"
            onChange={(e) => updateSettings({ llm: { ...s.llm, baseUrl: e.target.value } })}
          />
        </label>
      </section>
    </>
  );
}
