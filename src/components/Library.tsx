import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useT, type MessageKey } from '../i18n';
import { useChapters } from '../hooks';
import { deleteChapter } from '../lib/db';
import { forgetResult, lookForNew, newChapter, useFresh } from '../lib/fresh';
import { cancelChapter, useJobs, type JobState } from '../lib/pipeline';
import { clearPosition, getLastRead, loadPosition, type ReadingPosition } from '../lib/progress';
import { groupBySeries, neighbours, seriesOf, type SeriesGroup } from '../lib/series';
import { useSettings } from '../lib/settings';
import type { Chapter } from '../lib/types';
import { HelpSheet, type AddTab } from './AddSheet';
import { BACKUP_LINK } from './BackupPanel';
import { Cover, CoverGlow } from './Cover';
import { CoverDialog } from './CoverDialog';
import { Icon, type IconName } from './Icon';
import { ActionSheet } from './Sheet';

type Sort = 'recent' | 'title';
const SORT_KEY = 'webtrad.librarySort';

function storedSort(): Sort {
  try {
    return localStorage.getItem(SORT_KEY) === 'title' ? 'title' : 'recent';
  } catch {
    return 'recent';
  }
}

/** The image of a manga: the one chosen or found on the site, else the top of a first page. */
export function seriesCover(items: Chapter[], current?: Chapter): string | undefined {
  return (
    (items.find((c) => c.coverChosen) ?? items.find((c) => c.seriesCover))?.seriesCover ??
    current?.cover ??
    items.find((c) => c.cover)?.cover
  );
}

/** Where a manga opens: its page when it has several chapters or a new one to import, else the reader. */
export function seriesHref(g: SeriesGroup<Chapter>): string {
  return g.items.length > 1 || newChapter(g.items) ? `#/series/${encodeURIComponent(g.key)}` : `#/read/${encodeURIComponent(g.items[0].id)}`;
}

/** Deletes chapters after one confirmation. */
export async function removeChapters(list: Chapter[], question: string): Promise<boolean> {
  if (!window.confirm(question)) return false;
  for (const c of list) {
    cancelChapter(c.id);
    await deleteChapter(c.id);
    clearPosition(c.id);
  }
  return true;
}

/** Small status shown on a cover: working, errors, finished… */
export function chapterState(
  c: Chapter,
  job: JobState | undefined,
  pos: ReadingPosition | null | undefined,
): { tone: string; key: MessageKey; vars: Record<string, number> } {
  const total = c.stats?.total ?? c.pageIds.length;
  const done = c.stats?.done ?? 0;
  if (job?.running && job.queued) return { tone: 'queued', key: 'library.queued' as const, vars: {} };
  if (job?.running) return { tone: 'busy', key: 'library.processing' as const, vars: { done: job.done, total: job.total || total } };
  if (c.stats?.errors) return { tone: 'error', key: 'library.status.error' as const, vars: {} };
  if (c.missing?.length) return { tone: 'error', key: 'missing.badge' as const, vars: { n: c.missing.length } };
  if (c.deferred) return { tone: '', key: 'library.status.deferred' as const, vars: {} };
  if (done === total && total > 0) return pos?.finished ? { tone: 'read', key: 'library.read' as const, vars: {} } : { tone: 'ok', key: 'library.status.done' as const, vars: {} };
  if (done > 0) return { tone: '', key: 'library.status.partial' as const, vars: { done, total } };
  return { tone: '', key: 'library.status.new' as const, vars: {} };
}

/** The ways to bring a first chapter in. */
const STARTS: { id: AddTab; icon: IconName; tile: string; title: MessageKey; text: MessageKey }[] = [
  { id: 'url', icon: 'link', tile: '', title: 'start.link', text: 'start.link.text' },
  { id: 'images', icon: 'image', tile: 'linear-gradient(145deg, #ff9a7b, #e8437f)', title: 'start.images', text: 'start.images.text' },
  { id: 'file', icon: 'folder', tile: 'linear-gradient(145deg, #63b8ff, #4467e0)', title: 'start.file', text: 'start.file.text' },
];

export function Library({ onAdd }: { onAdd: (tab: AddTab) => void }) {
  const t = useT();
  const chapters = useChapters();
  const jobs = useJobs();
  const { uiLang } = useSettings();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [sort, setSort] = useState<Sort>(storedSort);
  const [coverFor, setCoverFor] = useState<{ chapters: Chapter[]; name: string } | null>(null);
  const [actionsFor, setActionsFor] = useState<SeriesGroup<Chapter> | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const hasChapters = (chapters?.length ?? 0) > 0;
  const fresh = useFresh();
  useEffect(() => {
    if (!hasChapters) return;
    void lookForNew(false);
    return forgetResult;
  }, [hasChapters]);

  // Reading positions live in localStorage (see lib/progress): read once per list.
  const positions = useMemo(() => new Map((chapters ?? []).map((c) => [c.id, loadPosition(c.id)])), [chapters]);

  const groups = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const list = (chapters ?? []).filter((c) => !q || c.title.toLocaleLowerCase().includes(q));
    const all = groupBySeries(list);
    if (sort === 'title') {
      const collator = new Intl.Collator(uiLang, { numeric: true, sensitivity: 'base' });
      all.sort((a, b) => collator.compare(a.name, b.name));
    }
    return all;
  }, [chapters, query, sort, uiLang]);

  // The chapter being read or, once it is finished, the one after it.
  const hero = useMemo(() => {
    const last = chapters?.find((c) => c.id === getLastRead());
    if (!last) return undefined;
    const ratioOf = (c: Chapter) => positions.get(c.id)?.ratio ?? 0;
    const cover = (c: Chapter) => seriesCover(groupBySeries(chapters ?? []).find((g) => g.items.some((x) => x.id === c.id))?.items ?? [c], c);
    if (!positions.get(last.id)?.finished) return { chapter: last, ratio: ratioOf(last), label: 'library.resume' as const, cover: cover(last) };
    const { next } = neighbours(chapters ?? [], last);
    if (!next || positions.get(next.id)?.finished) return undefined;
    return { chapter: next, ratio: ratioOf(next), label: 'library.upNext' as const, cover: cover(next) };
  }, [chapters, positions]);

  const changeSort = () => {
    const next: Sort = sort === 'recent' ? 'title' : 'recent';
    setSort(next);
    try {
      localStorage.setItem(SORT_KEY, next);
    } catch {
      /* ignore */
    }
  };

  if (chapters === undefined) return <p className="muted center">{t('common.loading')}</p>;

  if (!hasChapters) {
    return (
      <section className="start">
        <StartArt />
        <h1>{t('start.title')}</h1>
        <p className="muted">{t('start.text')}</p>
        <div className="start-options">
          {STARTS.map((s, i) => (
            <button key={s.id} className={`start-option ${i === 0 ? 'main' : ''}`} onClick={() => onAdd(s.id)}>
              <span className="start-icon" style={s.tile ? ({ '--tile': s.tile } as CSSProperties) : undefined}>
                <Icon name={s.icon} size={26} />
              </span>
              <span className="start-text">
                <strong>{t(s.title)}</strong>
                <span className="muted">{t(s.text)}</span>
              </span>
              <Icon name="forward" size={20} />
            </button>
          ))}
        </div>
        <div className="start-links">
          <button className="link-btn" onClick={() => setHelpOpen(true)}>
            <Icon name="help" size={19} /> {t('start.where')}
          </button>
          <a className="link-btn" href={BACKUP_LINK}>
            <Icon name="upload" size={19} /> {t('backup.start')}
          </a>
        </div>
        <p className="muted small center">
          {t('features.private')} {t('common.free')}.
        </p>
        {helpOpen && <HelpSheet onClose={() => setHelpOpen(false)} />}
      </section>
    );
  }

  const heroSeries = hero && seriesOf(hero.chapter.title);
  const news = fresh.result
    ? `${fresh.result.found.length > 0 ? t('fresh.found', { series: fresh.result.found.join(', ') }) : t('fresh.none')}${fresh.result.failed > 0 ? ` ${t('fresh.failed', { n: fresh.result.failed })}` : ''}`
    : fresh.running && fresh.total > 0
      ? t('fresh.looking', { done: fresh.done, total: fresh.total })
      : null;

  return (
    <>
      <CoverGlow src={hero?.cover} />
      <header className="screen-head">
        <div>
          <span className="brand">
            <img src="./icon.svg" alt="" width={24} height={24} /> WebTrad
          </span>
          <h1>{t('library.title')}</h1>
        </div>
        <div className="glass-group">
          <button
            className={`icon-btn ${searching ? 'on' : ''}`}
            onClick={() => (setSearching((v) => !v), setQuery(''))}
            aria-label={t('library.search')}
            aria-pressed={searching}
            title={t('library.search')}
          >
            <Icon name="search" size={21} />
          </button>
          <button className="icon-btn" disabled={fresh.running} onClick={() => void lookForNew(true)} aria-label={t('fresh.look')} title={t('fresh.look')}>
            <Icon name="refresh" size={20} className={fresh.running ? 'spin' : undefined} />
          </button>
        </div>
      </header>

      {searching && (
        <label className="search">
          <Icon name="search" size={19} />
          <input
            type="search"
            autoFocus
            enterKeyHint="search"
            value={query}
            placeholder={t('library.search')}
            aria-label={t('library.search')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}

      {news && (
        <p className="notice" role="status">
          {news}
        </p>
      )}

      {hero && heroSeries && !searching && (
        <a className="hero" href={`#/read/${encodeURIComponent(hero.chapter.id)}`}>
          <span className="hero-bg">{hero.cover && <img src={hero.cover} alt="" />}</span>
          <span className="hero-text">
            <small>{t(hero.label)}</small>
            <strong>{heroSeries.name}</strong>
            <span>{heroSeries.number !== null ? t('library.series.chapter', { number: heroSeries.number }) : hero.chapter.title}</span>
            {hero.ratio > 0.01 && (
              <span className="bar" aria-hidden="true">
                <span style={{ transform: `scaleX(${Math.max(0.04, hero.ratio)})` }} />
              </span>
            )}
            <span className="hero-go">
              <Icon name="play" size={18} /> {t(hero.label === 'library.upNext' ? 'library.open' : 'library.continue')}
            </span>
          </span>
          {hero.cover && <img className="hero-cover" src={hero.cover} alt="" />}
        </a>
      )}

      <div className="section-head">
        <h2>{t('library.mine')}</h2>
        <button className="chip" onClick={changeSort} title={t('library.sort')}>
          <Icon name="swap" size={15} /> {t(`library.sort.${sort}`)}
        </button>
      </div>

      {groups.length === 0 && <p className="muted center">{t('library.noMatch', { query: query.trim() })}</p>}
      <ul className="covers">
        {groups.map((g) => (
          <SeriesTile key={g.key} group={g} jobs={jobs} positions={positions} onMore={() => setActionsFor(g)} />
        ))}
      </ul>

      {actionsFor && (
        <ActionSheet title={actionsFor.name} onClose={() => setActionsFor(null)}>
          <a className="sheet-item" href={seriesHref(actionsFor)}>
            <Icon name={actionsFor.items.length > 1 ? 'list' : 'play'} size={21} /> {actionsFor.items.length > 1 ? t('library.openSeries') : t('library.open')}
          </a>
          <button
            className="sheet-item"
            onClick={() => {
              setCoverFor({ chapters: actionsFor.items, name: actionsFor.name });
              setActionsFor(null);
            }}
          >
            <Icon name="image" size={21} /> {t('library.changeCover')}
          </button>
          <button
            className="sheet-item danger"
            onClick={async () => {
              const list = actionsFor.items;
              const ok = await removeChapters(
                list,
                list.length > 1 ? t('library.confirmDeleteSeries', { title: actionsFor.name, count: list.length }) : t('library.confirmDelete', { title: list[0].title }),
              );
              if (ok) setActionsFor(null);
            }}
          >
            <Icon name="trash" size={21} /> {actionsFor.items.length > 1 ? t('library.deleteSeries') : t('common.delete')}
          </button>
        </ActionSheet>
      )}
      {coverFor && <CoverDialog chapters={coverFor.chapters} name={coverFor.name} onClose={() => setCoverFor(null)} />}
    </>
  );
}

/** A manga in the library: its cover, and what there is to know about it. */
function SeriesTile({
  group,
  jobs,
  positions,
  onMore,
}: {
  group: SeriesGroup<Chapter>;
  jobs: ReadonlyMap<string, JobState>;
  positions: ReadonlyMap<string, ReadingPosition | null>;
  onMore: () => void;
}) {
  const t = useT();
  const { items, name } = group;
  const latest = items[items.length - 1];
  const single = items.length === 1;
  const read = items.filter((c) => positions.get(c.id)?.finished).length;
  const pos = positions.get(latest.id);
  const ratio = single ? (pos?.finished ? 1 : (pos?.ratio ?? 0)) : read / items.length;
  const { number } = seriesOf(latest.title);
  const states = items.map((c) => chapterState(c, jobs.get(c.id), positions.get(c.id)));
  const busy = states.find((s) => s.tone === 'busy');
  const wrong = states.find((s) => s.tone === 'error');
  const parts = single
    ? [number !== null ? t('library.series.chapter', { number }) : t('library.series.count', { count: 1 }), pos?.finished ? t('library.read') : '']
    : [t('library.series.count', { count: items.length }), read < items.length ? t('library.unread', { n: items.length - read }) : t('library.read')];
  return (
    <li className="cover-item">
      <a href={seriesHref(group)} className="cover-link">
        <span className="cover-art" data-series={group.key}>
          <Cover src={seriesCover(items)} name={name} lazy />
          <span className="cover-tags">
            {newChapter(items) && <span className="tag new">{t('fresh.badge')}</span>}
            {busy ? (
              <span className="tag">
                <span className="dot" /> {t('library.busy', busy.vars)}
              </span>
            ) : (
              wrong && <span className="tag error">{t(wrong.key, wrong.vars)}</span>
            )}
          </span>
          {ratio > 0.01 && (
            <span className="bar" aria-hidden="true">
              <span style={{ transform: `scaleX(${ratio})` }} />
            </span>
          )}
        </span>
        <span className="cover-title">{name}</span>
        <span className="cover-meta">{parts.filter(Boolean).join(' · ')}</span>
      </a>
      <button className="cover-more" onClick={onMore} aria-label={`${t('reader.menu')} – ${name}`}>
        <Icon name="more" size={18} />
      </button>
    </li>
  );
}

/** Three covers fanned out, each saying hello in another language. */
function StartArt() {
  return (
    <div className="start-art" aria-hidden="true">
      <span className="art-card left">
        <span className="art-hello">안녕!</span>
      </span>
      <span className="art-card right">
        <span className="art-hello">こんにちは</span>
      </span>
      <span className="art-card middle">
        <span className="art-hello">Bonjour !</span>
      </span>
    </div>
  );
}
