import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from './i18n';
import { useSettings } from './lib/settings';
import { depthOf, useRoute } from './router';
import { AddSheet, type AddTab } from './components/AddSheet';
import { Icon } from './components/Icon';
import { Library } from './components/Library';
import { LogPage } from './components/LogPage';
import { BatchStatus, QuickStatus } from './components/QuickImport';
import { NewChapter } from './components/NewChapter';
import { Reader } from './components/Reader';
import { SeriesPage } from './components/SeriesPage';
import { SettingsPage } from './components/SettingsPage';

export function App() {
  const route = useRoute();
  const t = useT();
  const { uiLang } = useSettings();
  /** "Add a comic", opened from any screen by the "+" of the bar. */
  const [adding, setAdding] = useState<AddTab | null>(null);

  useEffect(() => {
    document.documentElement.lang = uiLang;
  }, [uiLang]);

  const screen =
    route.name === 'reader'
      ? `reader:${route.id}`
      : route.name === 'series'
        ? `series:${route.key}`
        : route.name === 'settings'
          ? `settings:${route.page ?? ''}`
          : route.name;
  // Every screen starts at its top, another chapter included (the reader then
  // moves to the place where that chapter was left). Gone back to, or found
  // again by its tab, a screen is where it was left.
  const depth = depthOf(route);
  const shown = useRef({ screen, depth });
  const left = useRef(new Map<string, number>());
  useEffect(() => {
    const note = () => left.current.set(shown.current.screen, window.scrollY);
    window.addEventListener('scroll', note, { passive: true });
    return () => window.removeEventListener('scroll', note);
  }, []);
  useLayoutEffect(() => {
    const back = depth < shown.current.depth || (depth === 0 && shown.current.depth === 0);
    shown.current = { screen, depth };
    window.scrollTo(0, back ? (left.current.get(screen) ?? 0) : 0);
    setAdding(null);
    // (The depth goes with the screen.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  if (route.name === 'reader') {
    return (
      <>
        <Reader key={route.id} id={route.id} />
        <QuickStatus />
        <BatchStatus />
      </>
    );
  }

  const tab = route.name === 'settings' || route.name === 'log' ? 'settings' : 'library';
  const tabs = [
    { id: 'library', href: '#/', icon: 'library', label: t('nav.library') },
    { id: 'settings', href: '#/settings', icon: 'settings', label: t('nav.settings') },
  ] as const;

  return (
    <div className="app">
      {/* Keyed: each screen comes in, instead of replacing the other at once. */}
      <main className={`content screen-${route.name}`} key={screen}>
        {route.name === 'library' && <Library onAdd={setAdding} />}
        {route.name === 'series' && <SeriesPage seriesKey={route.key} />}
        {route.name === 'new' && <NewChapter key={route.key} initialUrl={route.url} handoff={route.handoff} />}
        {route.name === 'settings' && <SettingsPage page={route.page} />}
        {route.name === 'log' && <LogPage />}
      </main>
      <QuickStatus />
      <BatchStatus />
      <div className="dock">
        <nav className="dock-tabs" aria-label="WebTrad">
          {tabs.map((x) => (
            <a
              key={x.id}
              href={x.href}
              className={tab === x.id ? 'active' : ''}
              aria-current={tab === x.id ? 'page' : undefined}
              // The tab already on screen: back to the top, as in every iPhone app.
              onClick={() => screen.replace(/:$/, '') === x.id && window.scrollTo({ top: 0, behavior: 'smooth' })}
            >
              <Icon name={x.icon} size={24} />
              <span>{x.label}</span>
            </a>
          ))}
        </nav>
        <button className="dock-add" onClick={() => setAdding('url')} aria-label={t('add.title')} title={t('add.title')}>
          <Icon name="plus" size={27} />
        </button>
      </div>
      {adding && <AddSheet initialTab={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}
