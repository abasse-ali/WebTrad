import { useMemo, useState } from 'react';
import { pageCount, useT } from '../i18n';
import { useOnLeave } from '../hooks';
import { downloadRest, nextUrlOf, useBatch } from '../lib/batch';
import { completeChapter } from '../lib/complete';
import { coverUrl } from '../lib/covers';
import { chapterName } from '../lib/chaptername';
import { newChapter } from '../lib/fresh';
import { isImageUrl } from '../lib/importers';
import { useJobs } from '../lib/pipeline';
import { loadPosition, usePositionChanges } from '../lib/progress';
import { quickImport } from '../lib/quick';
import { groupBySeries, seriesOf } from '../lib/series';
import { useChapters } from '../lib/shelf';
import type { Chapter } from '../lib/types';
import { navigate } from '../router';
import { Cover } from './Cover';
import { CoverDialog } from './CoverDialog';
import { Icon } from './Icon';
import { chapterState, removeChapters, seriesCover } from './Library';
import { ActionSheet } from './Sheet';

const ORDER_KEY = 'webtrad.chapterOrder';
/** The chapters whose images come with the screen; the others as they are scrolled to. */
const FIRST_ROWS = 8;

function storedOrder(): boolean {
  try {
    return localStorage.getItem(ORDER_KEY) === 'newest';
  } catch {
    return false;
  }
}

/** One manga: its image, "continue", and the list of its chapters. */
export function SeriesPage({ seriesKey }: { seriesKey: string }) {
  const t = useT();
  const chapters = useChapters();
  const jobs = useJobs();
  const [newestFirst, setNewestFirst] = useState(storedOrder);
  const [coverOpen, setCoverOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [actionsFor, setActionsFor] = useState<Chapter | null>(null);
  useOnLeave(() => {
    setCoverOpen(false);
    setMenuOpen(false);
    setActionsFor(null);
  });
  const batch = useBatch();
  /** What the last "Check the pages" found. */
  const [checked, setChecked] = useState<string | null>(null);

  const group = useMemo(() => groupBySeries(chapters ?? []).find((g) => g.key === seriesKey), [chapters, seriesKey]);
  const moves = usePositionChanges();
  const positions = useMemo(() => new Map((group?.items ?? []).map((c) => [c.id, loadPosition(c.id)])), [group, moves]);

  if (chapters === undefined) return <p className="muted center">{t('common.loading')}</p>;
  if (!group) {
    return (
      <div className="screen-empty">
        <p className="muted">{t('reader.notFound')}</p>
        <a className="btn primary" href="#/">
          {t('nav.library')}
        </a>
      </div>
    );
  }

  const items = newestFirst ? group.items.slice().reverse() : group.items;
  // The chapter to go on with: the one started, else the first not finished.
  const current =
    group.items.find((c) => {
      const p = positions.get(c.id);
      return p && !p.finished && (p.page > 0 || p.offset > 0);
    }) ??
    group.items.find((c) => !positions.get(c.id)?.finished) ??
    group.items[group.items.length - 1];
  const started = group.items.some((c) => positions.get(c.id));
  const read = group.items.filter((c) => positions.get(c.id)?.finished).length;
  const cover = seriesCover(group.items);
  const last = group.items[group.items.length - 1];
  const { number: currentNumber, volume } = seriesOf(current.title);
  const rest = nextUrlOf(last);

  const changeOrder = () => {
    setNewestFirst(!newestFirst);
    try {
      localStorage.setItem(ORDER_KEY, newestFirst ? 'oldest' : 'newest');
    } catch {
      /* ignore */
    }
  };

  return (
    <>
      <div className="series-top">
        <a className="round-btn" href="#/" aria-label={t('reader.back')}>
          <Icon name="back" size={22} />
        </a>
        <button className="round-btn" onClick={() => setMenuOpen(true)} aria-label={t('reader.menu')}>
          <Icon name="more" size={22} />
        </button>
      </div>
      <header className="series-head">
        <button className="series-cover" onClick={() => setCoverOpen(true)} aria-label={t('library.changeCover')}>
          <Cover src={cover} name={group.name} />
        </button>
        <h1>{group.name}</h1>
        <p className="muted">
          {t(volume ? 'library.series.count.volume' : 'library.series.count', { count: group.items.length })}
          {read > 0 && ` · ${t('library.series.read', { read })}`}
        </p>
        {read > 0 && (
          <span className="bar" aria-hidden="true">
            <span style={{ transform: `scaleX(${read / group.items.length})` }} />
          </span>
        )}
        <div className="series-actions">
          <a className="btn primary big" href={`#/read/${encodeURIComponent(current.id)}`}>
            <Icon name="play" size={20} />
            {currentNumber !== null
              ? t(`library.series.${started ? 'continue' : 'start'}${volume ? '.volume' : ''}`, { number: currentNumber })
              : t(started ? 'library.continue' : 'library.open')}
          </a>
        </div>
      </header>

      <div className="section-head">
        <h2>{t(volume ? 'library.volumes' : 'library.chapters')}</h2>
        {group.items.length > 1 && (
          <button className="chip" onClick={changeOrder}>
            <Icon name="swap" size={15} /> {newestFirst ? t('library.order.newest') : t('library.order.oldest')}
          </button>
        )}
      </div>
      {checked && (
        <p className="notice" role="status">
          {checked}
        </p>
      )}
      <ul className="list">
        {items.map((c, i) => {
          const pos = positions.get(c.id);
          const state = chapterState(c, jobs.get(c.id), pos);
          return (
            <li key={c.id} className={`list-row chapter-row ${pos?.finished ? 'done' : ''}`}>
              <a className="list-link" href={`#/read/${encodeURIComponent(c.id)}`}>
                {c.cover ? (
                  <img className="row-thumb" src={i < FIRST_ROWS ? coverUrl(c.cover) : c.cover} alt="" decoding={i < FIRST_ROWS ? 'sync' : 'async'} loading={i < FIRST_ROWS ? undefined : 'lazy'} />
                ) : (
                  <span className="row-thumb" />
                )}
                <span className="list-text">
                  <strong>{chapterName(t, c.title)}</strong>
                  <small>
                    <span className={`state ${state.tone}`}>{t(state.key, state.vars)}</span> · {pageCount(t, c.stats?.total ?? c.pageIds.length)}
                  </small>
                  {pos && !pos.finished && pos.ratio > 0.01 && (
                    <span className="bar" aria-hidden="true">
                      <span style={{ transform: `scaleX(${pos.ratio})` }} />
                    </span>
                  )}
                </span>
                {pos?.finished ? <Icon name="check" size={18} className="row-check" /> : !pos && <span className="row-unread" aria-hidden="true" />}
              </a>
              <button className="icon-btn" onClick={() => setActionsFor(c)} aria-label={`${t('reader.menu')} – ${c.title}`}>
                <Icon name="more" size={20} />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="list-after">
        {last.nextUrl && !group.items.some((c) => c.origin === last.nextUrl) && (
          <button className="btn wide" onClick={() => void quickImport(last.nextUrl!)}>
            <Icon name="download" size={19} /> {t(`${newChapter(group.items) ? 'fresh.import' : 'library.importNext'}${volume ? '.volume' : ''}`, { number: (seriesOf(last.title).number ?? 0) + 1 })}
          </button>
        )}
        {rest && (
          <button className="btn wide" disabled={batch?.running === true} onClick={() => void downloadRest(last)}>
            <Icon name="library" size={19} /> {t('batch.button')}
          </button>
        )}
      </div>

      {menuOpen && (
        <ActionSheet title={group.name} onClose={() => setMenuOpen(false)}>
          <button className="sheet-item" onClick={() => (setMenuOpen(false), setCoverOpen(true))}>
            <Icon name="image" size={21} /> {t('library.changeCover')}
          </button>
          {rest && (
            <button className="sheet-item" disabled={batch?.running === true} onClick={() => (setMenuOpen(false), void downloadRest(last))}>
              <Icon name="download" size={21} />
              <span className="stack">
                {t('batch.button')}
                <small>{t('batch.button.hint')}</small>
              </span>
            </button>
          )}
          <button
            className="sheet-item danger"
            onClick={async () => {
              const many = group.items.length > 1;
              const question = many ? t('library.confirmDeleteSeries', { title: group.name, count: group.items.length }) : t('library.confirmDelete', { title: group.items[0].title });
              if (await removeChapters(group.items, question)) navigate('/');
            }}
          >
            <Icon name="trash" size={21} /> {group.items.length > 1 ? t('library.deleteSeries') : t('common.delete')}
          </button>
        </ActionSheet>
      )}
      {actionsFor && (
        <ActionSheet title={actionsFor.title} onClose={() => setActionsFor(null)}>
          <a className="sheet-item" href={`#/read/${encodeURIComponent(actionsFor.id)}`}>
            <Icon name="play" size={21} /> {t('library.open')}
          </a>
          {actionsFor.origin && !isImageUrl(actionsFor.origin) && (
            <button
              className="sheet-item"
              onClick={() => {
                const { id } = actionsFor;
                setActionsFor(null);
                setChecked(t('missing.trying'));
                void completeChapter(id, true).then(({ result, added, left }) => setChecked(t(`missing.${result}`, { n: result === 'added' ? added : left })));
              }}
            >
              <Icon name="scan" size={21} /> {t('missing.check')}
            </button>
          )}
          <button
            className="sheet-item danger"
            onClick={async () => {
              const alone = group.items.length === 1;
              if (await removeChapters([actionsFor], t('library.confirmDelete', { title: actionsFor.title }))) {
                setActionsFor(null);
                if (alone) navigate('/');
              }
            }}
          >
            <Icon name="trash" size={21} /> {t('common.delete')}
          </button>
        </ActionSheet>
      )}
      {coverOpen && <CoverDialog chapters={group.items} name={group.name} onClose={() => setCoverOpen(false)} />}
    </>
  );
}
