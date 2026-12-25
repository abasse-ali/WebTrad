import { useT } from '../i18n';
import { dismissBatch, stopBatch, useBatch } from '../lib/batch';
import { dismissQuickImport, useQuickImport } from '../lib/quick';
import { navigate } from '../router';
import { Icon } from './Icon';

/** Progress of a quick import, shown over any screen; over the pages of a chapter (`quiet`), only what went wrong. */
export function QuickStatus({ quiet = false }: { quiet?: boolean }) {
  const t = useT();
  const state = useQuickImport();
  if (!state || (quiet && !state.error)) return null;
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

/** Progress of "download the rest of the series", over the library: the reader says it in its title, not over the pages. */
export function BatchStatus() {
  const t = useT();
  const state = useBatch();
  if (!state) return null;
  return (
    <div className={`quick-status batch-status ${state.error ? 'error' : ''}`} role={state.error ? 'alert' : 'status'}>
      {state.running && <span className="spinner" aria-hidden="true" />}
      <span className="quick-message">
        <strong>{state.series}</strong>
        <small>{state.message}</small>
      </span>
      {state.running ? (
        <button className="icon-btn" onClick={stopBatch} aria-label={t('batch.stop')} title={t('batch.stop')}>
          <Icon name="stop" size={18} />
        </button>
      ) : (
        <button className="icon-btn" onClick={dismissBatch} aria-label={t('common.close')}>
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}
