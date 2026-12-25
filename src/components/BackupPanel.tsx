import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { openBackup, restoreBackup, saveBackup, type OpenedBackup } from '../lib/archive';
import { logWarn } from '../lib/log';
import { keepScreenOn } from '../lib/screen';
import { groupBySeries } from '../lib/series';
import { useSettings } from '../lib/settings';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

/** The page of the settings this panel is on (from an empty library). */
export const BACKUP_LINK = '#/settings/storage';

interface Task {
  what: 'save' | 'open' | 'restore';
  done: number;
  total: number;
}

/** The library saved to a file, and brought back from one. */
export function BackupPanel() {
  const t = useT();
  const { uiLang } = useSettings();
  const [keys, setKeys] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [opened, setOpened] = useState<OpenedBackup | null>(null);
  const [withSettings, setWithSettings] = useState(true);
  const picker = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => () => stop.current?.abort(), []);

  /** One long task: the screen stays on, it can be stopped, and what went wrong is said. */
  const run = async (what: Task['what'], work: (signal: AbortSignal, progress: (done: number, total: number) => void) => Promise<string | null>) => {
    const controller = new AbortController();
    stop.current = controller;
    const release = keepScreenOn();
    setMessage(null);
    setTask({ what, done: 0, total: 0 });
    try {
      const text = await work(controller.signal, (done, total) => setTask({ what, done, total }));
      if (text) setMessage({ ok: true, text });
    } catch (err) {
      const { name, message: reason } = err as Error;
      // The share sheet closed without choosing anything is not an error.
      if (controller.signal.aborted || /cancel/i.test(reason)) return;
      logWarn('app', `Sauvegarde (${what}) : ${name} ${reason}`);
      setMessage({ ok: false, text: reason === 'NOT_A_BACKUP' ? t('backup.notOne') : name === 'QuotaExceededError' ? t('backup.full') : t('backup.failed', { error: reason }) });
    } finally {
      release();
      setTask(null);
    }
  };

  const save = () =>
    run('save', async (signal, onProgress) => {
      const { chapters, files } = await saveBackup({ keys, signal, onProgress });
      return files > 1 ? t('backup.saved.parts', { n: chapters, files }) : t('backup.saved', { n: chapters });
    });

  const open = (files: File[]) =>
    run('open', async () => {
      const backup = await openBackup(files);
      setWithSettings(backup.settings !== undefined);
      setOpened(backup);
      return null;
    });

  const restore = (backup: OpenedBackup) =>
    run('restore', async (signal, onProgress) => {
      const { added, failed } = await restoreBackup(backup, { settings: withSettings, signal, onProgress });
      setOpened(null);
      const parts = [t('backup.done', { n: added })];
      if (failed > 0) parts.push(t('backup.done.failed', { n: failed }));
      if (withSettings && backup.settings && !backup.settings.keys) parts.push(t('backup.done.noKeys'));
      return parts.join(' ');
    }).finally(() => setOpened(null));

  const status = task && (
    <div className="task" role="status">
      <p className="muted">{task.total > 0 ? t(`backup.task.${task.what}`, { done: task.done, total: task.total }) : t('common.loading')}</p>
      <span className="bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${task.total > 0 ? task.done / task.total : 0})` }} />
      </span>
      {task.what !== 'open' && (
        <button className="btn small" onClick={() => stop.current?.abort()}>
          <Icon name="stop" size={15} /> {t('backup.stop')}
        </button>
      )}
    </div>
  );
  const missing = opened?.chapters.filter((c) => !c.there) ?? [];
  const there = (opened?.chapters.length ?? 0) - missing.length;

  return (
    <section className="panel backup">
      <h2>{t('backup.title')}</h2>
      <p className="muted">{t('backup.intro')}</p>
      <label className="check">
        <input type="checkbox" checked={keys} disabled={task !== null} onChange={(e) => setKeys(e.target.checked)} />
        <span>
          {t('backup.keys')}
          <small className="block muted">{t('backup.keys.hint')}</small>
        </span>
      </label>
      <button className="btn primary wide" disabled={task !== null} onClick={() => void save()}>
        <Icon name="download" size={19} /> {t('backup.save')}
      </button>
      <button className="btn wide" disabled={task !== null} onClick={() => picker.current?.click()}>
        <Icon name="upload" size={19} /> {t('backup.restore')}
      </button>
      <input
        ref={picker}
        type="file"
        hidden
        multiple
        accept=".zip,application/zip"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          // The same file can be chosen again.
          e.target.value = '';
          if (files.length > 0) void open(files);
        }}
      />
      {!opened && status}
      {message && (
        <p className={`notice ${message.ok ? 'ok' : 'error'}`} role="status">
          {message.text}
        </p>
      )}

      {opened && (
        <Sheet
          title={t('backup.found', { date: new Date(opened.at).toLocaleDateString(uiLang, { day: 'numeric', month: 'long', year: 'numeric' }) })}
          onClose={() => !task && setOpened(null)}
          actions={
            !task && (
              <button className="btn primary big" disabled={missing.length === 0 && !withSettings} onClick={() => void restore(opened)}>
                {t('backup.go')}
              </button>
            )
          }
        >
          {opened.incomplete && <p className="notice error">{t('backup.incomplete')}</p>}
          {missing.length > 0 ? (
            <>
              <p>{t('backup.found.new', { n: missing.length })}</p>
              <ul className="backup-series">
                {groupBySeries(missing).map((g) => (
                  <li key={g.key}>
                    <span>{g.name}</span> <span className="muted">{g.items.length}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{t('backup.found.nothing')}</p>
          )}
          {there > 0 && missing.length > 0 && <p className="muted small">{t('backup.found.there', { n: there })}</p>}
          {opened.settings && (
            <label className="check">
              <input type="checkbox" checked={withSettings} disabled={task !== null} onChange={(e) => setWithSettings(e.target.checked)} />
              <span>{t('backup.settings')}</span>
            </label>
          )}
          {status}
        </Sheet>
      )}
    </section>
  );
}
