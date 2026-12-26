import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/comic-neue/700.css';
import './styles.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { resumeInterrupted } from './lib/pipeline';
import { installLogging } from './lib/log';
import { isNativeApp } from './lib/native';
import { prepareChapter } from './lib/opening';
import { getSettings } from './lib/settings';
import { chaptersNow } from './lib/shelf';
import { startUpdates } from './lib/update';
import { parseRoute, prepareTouched } from './router';
import './lab';

// The first screen comes whole: what it shows is read first, if that does not take long.
{
  const route = parseRoute(window.location.hash);
  const read = Promise.all([chaptersNow(), route.name === 'reader' ? prepareChapter(route.id) : undefined]);
  const late = new Promise((r) => setTimeout(r, 600));
  void Promise.race([read, late])
    .catch(() => undefined)
    .then(() =>
      createRoot(document.getElementById('root')!).render(
        <StrictMode>
          <ErrorBoundary>
            <App />
          </ErrorBoundary>
        </StrictMode>,
      ),
    );
  prepareTouched();
}

{
  const s = getSettings();
  installLogging({
    version: __WEB_BUILD__ ? `${__APP_BUILD__} (n°${__WEB_BUILD__})` : __APP_BUILD__,
    plateforme: isNativeApp() ? 'app iPhone' : 'web',
    appareil: navigator.userAgent.replace(/^Mozilla\/5\.0 \(([^)]*)\).*$/, '$1').slice(0, 80),
    lecture: s.ocrEngine === 'vision' ? 'IA' : 'OCR local',
    traduction: s.provider,
    modèle: s.ocrEngine === 'vision' || s.provider === 'llm' ? `${s.llm.preset} · ${s.llm.model}` : '',
  });
}
void resumeInterrupted();
// Something to lose: the browser is asked never to clear it when space runs low.
void chaptersNow()
  .then((list) => (list.length > 0 ? navigator.storage?.persist?.() : undefined))
  .catch(() => undefined);
// Updates without a computer (iPhone app), once the app is on screen.
void startUpdates;

// Offline support: cache the app shell and the OCR engine after first use.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
