import { useT } from '../i18n';
import { dismissBatch, stopBatch, useBatch } from '../lib/batch';
import { dismissQuickImport, useQuickImport } from '../lib/quick';
import { navigate } from '../router';
import { Icon } from './Icon';

/** Progress of a quick import, shown over any screen. */
export function QuickStatus() {
  const t = useT();
  const state = useQuickImport();
  if (!state) return null;
  return (
    <div className={`quick-status ${state.error ? 'error' : ''}`} role={state.error ? 'alert' : 'status'}>
      {!state.error && <span className="spinner" aria-hidden="true" />}
      <span className="quick-message">{state.message}</span>
      {state.error && (
        <button
          className="btn small"
          onClick={() => {
            dismissQuickImport();
            navigate(`/new?url=${encodeURIComponent(state.url)}`);
          }}
        >
          {t('quick.openImport')}
        </button>
      )}
      <button className="icon-btn" onClick={dismissQuickImport} aria-label={t(state.error ? 'common.close' : 'common.cancel')}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

/** Progress of "download the rest of the series", shown over any screen. */
export function BatchStatus() {
  const t = useT();
  const state = useBatch();
  if (!state) return null;
  return (
    <div className={`quick-status batch-status ${state.error ? 'error' : ''}`} role={state.error ? 'alert' : 'status'}>
      {state.running && <span className="spinner" aria-hidden="true" />}
      <span className="quick-message">
        <strong>{state.series}</strong> · {t('batch.count', { done: state.done })}
        {state.skipped > 0 ? ` · ${t('batch.skipped', { n: state.skipped })}` : ''}
        <br />
        {state.message}
      </span>
      {state.running ? (
        <button className="btn small" onClick={stopBatch}>
          <Icon name="stop" size={14} /> {t('batch.stop')}
        </button>
      ) : (
        <button className="icon-btn" onClick={dismissBatch} aria-label={t('common.close')}>
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}
