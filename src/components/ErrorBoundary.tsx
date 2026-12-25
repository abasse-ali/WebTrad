import { Component, type ErrorInfo, type ReactNode } from 'react';
import { translate } from '../i18n';
import { logError } from '../lib/log';
import { getSettings } from '../lib/settings';

/**
 * A screen that fails shows what to do instead of a blank page: the app
 * stayed white until it was closed, and nothing said why in the log.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logError('app', `Écran planté : ${error.message}`, {
      écran: window.location.hash.slice(0, 60),
      origine: info.componentStack?.trim().split('\n').slice(0, 3).join(' ← ').slice(0, 250),
    });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const t = (key: Parameters<typeof translate>[1]) => translate(getSettings().uiLang, key);
    const reload = (hash?: string) => {
      if (hash !== undefined) window.location.hash = hash;
      window.location.reload();
    };
    return (
      <div className="reader-missing crash" role="alert">
        <h1>{t('crash.title')}</h1>
        <p>{t('crash.text')}</p>
        <button className="btn primary" onClick={() => reload()}>
          {t('crash.reload')}
        </button>
        <button className="btn ghost" onClick={() => reload('#/')}>
          {t('crash.home')}
        </button>
      </div>
    );
  }
}
