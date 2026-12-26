import { Activity, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useT } from './i18n';
import { useSettings } from './lib/settings';
import { depthOf, placeOf, screenOf, useRoute, type Route } from './router';
import { AddSheet, type AddTab } from './components/AddSheet';
import { Icon } from './components/Icon';
import { Library } from './components/Library';
import { LogPage } from './components/LogPage';
import { BatchStatus, QuickStatus } from './components/QuickImport';
import { NewChapter } from './components/NewChapter';
import { Reader } from './components/Reader';
import { SeriesPage } from './components/SeriesPage';
import { SettingsPage } from './components/SettingsPage';

/** The screens of the two tabs. They are kept as they are while another one is shown, and found again at once, whole. */
const isRoot = (route: Route) => route.name === 'library' || (route.name === 'settings' && !route.page);

function Kept({ on, name, children }: { on: boolean; name: string; children: ReactNode }) {
  return (
    <Activity mode={on ? 'visible' : 'hidden'}>
      <main className={`content screen-${name}`}>{children}</main>
    </Activity>
  );
}

export function App() {
  const { route, coming } = useRoute();
  const t = useT();
  const { uiLang } = useSettings();
  /** "Add a comic", opened from any screen by the "+" of the bar. */
  const [adding, setAdding] = useState<AddTab | null>(null);

  useEffect(() => {
    document.documentElement.lang = uiLang;
  }, [uiLang]);

  const reading = route.name === 'reader';
  /** The screen under the reader: it stays there, and is gone back to. */
  const under = useRef<Exclude<Route, { name: 'reader' }>>({ name: 'library' });
  if (route.name !== 'reader') under.current = route;
  const at = under.current;

  const screen = screenOf(route);
  // Every screen starts at its top. Gone back to, or found again by its tab, a
  // screen is where it was left. (The reader goes by itself to the place where
  // the chapter was left.)
  const depth = depthOf(route);
  const was = useRef({ screen, depth });
  useLayoutEffect(() => {
    const back = depth < was.current.depth || (depth === 0 && was.current.depth === 0);
    was.current = { screen, depth };
    if (!reading) window.scrollTo(0, back ? placeOf(route) : 0);
    setAdding(null);
    // (The rest goes with the screen.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  const tab = at.name === 'settings' || at.name === 'log' ? 'settings' : 'library';
  const tabs = [
    { id: 'library', href: '#/', icon: 'library', label: t('nav.library') },
    { id: 'settings', href: '#/settings', icon: 'settings', label: t('nav.settings') },
  ] as const;
  /** The other screens: the one shown and, for a moment, the one that will replace it, drawn out of sight. */
  const others = [at, coming].filter((r) => r !== undefined && !isRoot(r)) as Route[];

  return (
    <>
      <Activity mode={reading ? 'hidden' : 'visible'}>
        <div className="app">
          <Kept on={at.name === 'library'} name="library">
            <Library onAdd={setAdding} />
          </Kept>
          <Kept on={at.name === 'settings' && !at.page} name="settings">
            <SettingsPage />
          </Kept>
          {others.map((r) => (
            <main className={`content screen-${r.name} ${r === coming ? 'coming' : ''}`} key={screenOf(r)} inert={r === coming}>
              {r.name === 'series' && <SeriesPage seriesKey={r.key} />}
              {r.name === 'new' && <NewChapter key={r.key} initialUrl={r.url} handoff={r.handoff} />}
              {r.name === 'settings' && <SettingsPage page={r.page} />}
              {r.name === 'log' && <LogPage />}
            </main>
          ))}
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
      </Activity>
      {route.name === 'reader' && (
        <>
          <Reader key={route.id} id={route.id} />
          <QuickStatus quiet />
        </>
      )}
    </>
  );
}
