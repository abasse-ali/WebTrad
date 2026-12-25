import { useEffect, useState } from 'react';
import { useT } from './i18n';
import { useSettings } from './lib/settings';
import { useRoute } from './router';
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

  // Every screen starts at its top, another chapter included (the reader
  // then moves to the place where that chapter was left).
  const screen =
    route.name === 'reader'
      ? `reader:${route.id}`
      : route.name === 'series'
        ? `series:${route.key}`
        : route.name === 'settings'
          ? `settings:${route.page ?? ''}`
          : route.name;
  useEffect(() => {
    window.scrollTo(0, 0);
    setAdding(null);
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
            <a key={x.id} href={x.href} className={tab === x.id ? 'active' : ''} aria-current={tab === x.id ? 'page' : undefined}>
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
