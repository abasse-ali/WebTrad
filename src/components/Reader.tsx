import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatBytes, useT, type MessageKey } from '../i18n';
import { useChapter, useDismiss } from '../hooks';
import { chapterName } from '../lib/chaptername';
import { completeChapter, completeOnOpen, forgetMissing, gapsIn, useCompletion } from '../lib/complete';
import { deleteChapter, getPage, patchChapter, patchPage, uid } from '../lib/db';
import { downloadBlob, exportChapter, renderPage, safeName, type ExportFormat, type ExportMode } from '../lib/exporter';
import { fontsLoaded, fontsReady } from '../lib/fonts';
import { isNativeApp, volumeButtonsTurnPages } from '../lib/native';
import { useFaces } from '../lib/faces';
import { layAhead, type LayoutOptions } from '../lib/layout';
import { covered, placeText, readBox, translateAgain } from '../lib/byhand';
import { isImageUrl } from '../lib/importers';
import { forgetPageUrls, pageUrl } from '../lib/pageurls';
import { useColours, type Colours } from '../lib/colour';
import { cancelChapter, dismissReport, startChapter, stopChapter, useJob } from '../lib/pipeline';
import { clearPosition, loadPosition, placeToOpen, savePosition, setLastRead, type ReadingPosition } from '../lib/progress';
import { shownAt, twinChanges } from '../lib/seams';
import { guessNextUrl, neighbours, seriesOf } from '../lib/series';
import { chaptersNow } from '../lib/shelf';
import { quickImport, useQuickImport } from '../lib/quick';
import { batchRunning, dismissBatch, downloadRest, nextUrlOf, stopBatch, useBatch } from '../lib/batch';
import { LLM_PRESETS, getSettings, shortLabel, updateSettings, useSettings } from '../lib/settings';
import type { Box } from '../lib/text';
import type { Bubble, Chapter, Page, ReaderMode } from '../lib/types';
import { navigate } from '../router';
import { SPEED_LEVELS, clampSpeed, useAutoScroll } from '../lib/autoscroll';
import { VOLUME_STEPS, glideBy } from '../lib/glide';
import { BubbleSheet } from './BubbleSheet';
import { Cover } from './Cover';
import { Icon } from './Icon';
import { LangSelect } from './LangSelect';
import { PageView } from './PageView';
import { PaletteSheet } from './PaletteSheet';
import { ReadAloud } from './ReadAloud';
import { Range } from './Range';
import { Sheet } from './Sheet';
import { UsageMeter } from './UsageMeter';
import { unlockSpeech } from '../lib/voices';
import { unlockStage } from '../lib/stage';
import { arrived, openedByVoice } from '../lib/voicerun';
import { displayName } from '../lib/languages';

const NO_BUSY: string[] = [];
/** Scroll distance that hides the bars. */
const BAR_TRAVEL = 24;
/** Kept once the reader was told how to bring the bars back. */
const HINT_KEY = 'webtrad.barsHint';

export function Reader({ id }: { id: string }) {
  const t = useT();
  const settings = useSettings();
  // The AI reads (or translates) the pages: its request count is shown while it works.
  const usesAi = settings.ocrEngine === 'vision' || settings.provider === 'llm';
  const provider = LLM_PRESETS.find((p) => p.id === settings.llm.preset);
  const providerName = provider ? shortLabel(provider) : 'l’IA';
  // `column`: what is shown, its first pages there from the first instant; `pages`: all of them, a moment later.
  const { chapter, column, pages, opening } = useChapter(id);
  const job = useJob(id);
  const batch = useBatch();
  const quick = useQuickImport();
  // Downloaded ahead with the rest of the series: translated now that it is opened.
  useEffect(() => {
    if (!chapter?.deferred || job?.running) return;
    void patchChapter(id, { deferred: false }).then(() => startChapter(id));
  }, [chapter?.deferred, id, job?.running]);
  const [mode, setModeState] = useState<ReaderMode>('translated');
  const [editing, setEditing] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [selection, setSelection] = useState<{ pageId: string; bubbleId: string } | null>(null);
  const [draft, setDraft] = useState<Bubble | null>(null);
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [barHidden, setBarHidden] = useState(false);
  const [current, setCurrent] = useState(0);
  const [viewOpen, setViewOpen] = useState(false);
  /** What is under way (translation, downloads), opened from the title. */
  const [nowOpen, setNowOpen] = useState(false);
  /** Automatic scrolling: off, moving, or paused with its controls still shown. */
  const [auto, setAuto] = useState<'off' | 'play' | 'pause'>('off');
  const autoRef = useRef(auto);
  autoRef.current = auto;
  /** Reading aloud, with a voice per character. A chapter opened by the voice (the one before is over) is read at once, from its start. */
  const [voiceOn, setVoiceOn] = useState(() => openedByVoice(id));
  const fromVoice = useRef(voiceOn);
  useEffect(() => arrived(id), [id]);
  const startVoice = () => {
    unlockSpeech();
    unlockStage();
    setAuto('off');
    setVoiceOn(true);
  };
  const [siblings, setSiblings] = useState<{ previous?: Chapter; next?: Chapter }>({});
  // Pages that did not come when the chapter was downloaded: asked for again when it is opened.
  const completion = useCompletion(id);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !chapter || !pages?.length) return;
    opened.current = true;
    completeOnOpen(chapter, pages).catch(() => undefined);
  }, [chapter, pages]);
  const missing = chapter?.missing;
  const gaps = useMemo(() => gapsIn(pages ?? [], missing), [pages, missing]);
  const [notice, setNotice] = useState<string | null>(null);
  const [fontsOk, setFontsOk] = useState(fontsLoaded);
  useEffect(() => void fontsReady().then(() => setFontsOk(true)), []);
  useEffect(() => () => forgetPageUrls(id), [id]);

  /** The colours given to a chapter in black and white. */
  const [paletteOpen, setPaletteOpen] = useState(false);
  const choosing = useRef(false);
  choosing.current = paletteOpen;
  const colours = useColours(chapter, pages, current, siblings.next?.id, paletteOpen);
  useEffect(() => {
    if (colours.failed) setNotice(t('reader.colour.failed'));
  }, [colours.failed, t]);

  // Keep the latest values reachable from stable callbacks (PageView is memoised).
  const latest = useRef({ pages: column, chapter, draft, selection });
  latest.current = { pages: column, chapter, draft, selection };

  const faces = useFaces();
  const opts: LayoutOptions = useMemo(
    () => ({ font: settings.font, letterCase: settings.letterCase, target: chapter?.targetLang ?? settings.targetLang, faces }),
    [settings.font, settings.letterCase, chapter?.targetLang, settings.targetLang, faces],
  );

  // --- reading position ------------------------------------------------------
  /** Where the top of the screen is in the chapter, and how much of it was read. */
  const measure = useCallback((): ReadingPosition | null => {
    const list = latest.current.pages ?? [];
    if (list.length === 0) return null;
    const rectOf = (p: Page) => document.getElementById(`page-${p.index}`)?.getBoundingClientRect();
    const first = rectOf(list[0]);
    const last = rectOf(list[list.length - 1]);
    if (!first || !last) return null;
    let page = list[list.length - 1].index;
    let offset = 1;
    for (const p of list) {
      const r = rectOf(p);
      if (r && r.bottom > 1) {
        page = p.index;
        offset = r.height > 0 ? Math.min(1, Math.max(0, -r.top / r.height)) : 0;
        break;
      }
    }
    const scrollable = last.bottom - first.top - window.innerHeight;
    const ratio = scrollable > 0 ? Math.min(1, Math.max(0, -first.top / scrollable)) : 1;
    return { page, offset, ratio, finished: last.bottom <= window.innerHeight + 48 };
  }, []);

  const scrollToPosition = useCallback((pos: { page: number; offset: number }) => {
    const r = document.getElementById(`page-${pos.page}`)?.getBoundingClientRect();
    if (r) window.scrollTo(0, window.scrollY + r.top + pos.offset * r.height);
  }, []);

  const restored = useRef(false);
  const finished = useRef(false);
  const there = Boolean(column?.length);
  useLayoutEffect(() => {
    if (restored.current) return;
    window.scrollTo(0, 0);
    if (!there) return;
    restored.current = true;
    const saved = loadPosition(id);
    finished.current = saved?.finished ?? false;
    const at = fromVoice.current ? null : opening ? opening.at : placeToOpen(saved);
    if (at) scrollToPosition(at);
    setLastRead(id);
  }, [there, id, opening, scrollToPosition]);

  // The texts of the pages to come are laid out while the reader reads: done as their page came near, it held the scrolling.
  const reached = useRef(0);
  reached.current = current;
  useEffect(() => (pages && fontsOk && mode !== 'original' ? layAhead(pages, reached.current, opts) : undefined), [pages, fontsOk, mode, opts]);

  useEffect(() => {
    let lastY = window.scrollY;
    let travelled = 0;
    let timer = 0;
    let frame = 0;
    const track = () => {
      frame = 0;
      const pos = measure();
      if (!pos) return;
      setCurrent(pos.page);
      const page = latest.current.pages?.[pos.page];
      place.current = page ? { id: page.id, offset: pos.offset } : null;
    };
    const onScroll = () => {
      const y = window.scrollY;
      const dy = y - lastY;
      lastY = y;
      // Nothing over the page while reading: the bars leave when scrolling down,
      // and only come back on a tap, or at the very top of the chapter (going
      // back up a little to read again, they covered what was read).
      travelled = dy > 0 ? travelled + dy : 0;
      if (y < 48 && dy < 0) setBarHidden(false);
      else if (travelled > BAR_TRAVEL) setBarHidden(true);
      if (!frame) frame = requestAnimationFrame(track);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!restored.current) return;
        const pos = measure();
        if (!pos) return;
        finished.current ||= pos.finished;
        savePosition(id, { ...pos, finished: finished.current });
      }, 250);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [id, measure]);

  // Missing pages found again and put above what is being read: it stays where it is.
  const place = useRef<{ id: string; offset: number } | null>(null);
  const pageIds = column?.map((p) => p.id).join();
  const were = useRef<string[]>([]);
  useLayoutEffect(() => {
    const at = place.current;
    const [before, now] = [were.current, column?.map((p) => p.id) ?? []];
    were.current = now;
    const page = at && column?.find((p) => p.id === at.id);
    if (!at || !page || !restored.current) return;
    const above = (ids: string[]) => ids.slice(0, ids.indexOf(at.id)).join();
    if (above(before) === above(now)) return;
    scrollToPosition({ page: page.index, offset: at.offset });
    setCurrent(page.index);
  }, [pageIds, scrollToPosition]);

  // Changing the layout (compare mode halves every page) must not lose the place.
  const keepPlace = useRef<ReadingPosition | null>(null);
  // Stopped, or a bubble edited: the voice then starts again from what is on screen.
  useEffect(() => {
    if (!voiceOn || editing || draft) fromVoice.current = false;
  }, [voiceOn, editing, draft]);

  const setMode = useCallback(
    (next: ReaderMode | ((m: ReaderMode) => ReaderMode)) => {
      keepPlace.current = measure();
      setModeState(next);
    },
    [measure],
  );
  useLayoutEffect(() => {
    if (keepPlace.current) scrollToPosition(keepPlace.current);
    keepPlace.current = null;
  }, [mode, scrollToPosition]);

  // Neighbouring chapters of the same series, for the end-of-chapter panel.
  const title = chapter?.title;
  useEffect(() => {
    if (title === undefined) return;
    let alive = true;
    void chaptersNow().then((all) => alive && setSiblings(neighbours(all, { id, title })));
    return () => {
      alive = false;
    };
  }, [id, title]);

  const changeSpeed = useCallback((by: number) => {
    updateSettings({ scrollSpeed: clampSpeed(clampSpeed(getSettings().scrollSpeed) + by) });
  }, []);

  // Keyboard: O toggles original, E toggles edit mode, A the automatic
  // scrolling (then Space pauses it, + and - change its speed).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'o') setMode((m) => (m === 'original' ? 'translated' : 'original'));
      if (e.key === 'e') setEditing((v) => !v);
      if (e.key === 'a') setAuto((a) => (a === 'off' ? 'play' : 'off'));
      if (e.key === 'v') setVoiceOn((v) => !v);
      if (autoRef.current === 'off') return;
      if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setAuto((a) => (a === 'play' ? 'pause' : 'play'));
      }
      if (e.key === '+' || e.key === '=') changeSpeed(1);
      if (e.key === '-') changeSpeed(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setMode, changeSpeed]);

  // iPhone app: the volume buttons turn the pages (down: further, up: back). Not while reading aloud, when they are the volume,
  // nor while a bubble is being edited.
  const volumePages = isNativeApp() && settings.volumeButtons !== false && !voiceOn && !editing;
  useEffect(() => {
    if (!volumePages) return;
    return volumeButtonsTurnPages((direction) => {
      // A share of the screen (a bit under half by default), glided softly:
      // 85 % of a screen in one jerk was too much to follow.
      const share = VOLUME_STEPS[getSettings().volumeStep ?? 'medium'] ?? VOLUME_STEPS.medium;
      const step = Math.round(window.innerHeight * share);
      glideBy(direction === 'down' ? step : -step);
    });
  }, [volumePages]);

  // The bars gone for the first time: how to have them back, said once.
  useEffect(() => {
    if (!barHidden || localStorage.getItem(HINT_KEY)) return;
    localStorage.setItem(HINT_KEY, '1');
    setNotice(t('reader.barsHint'));
  }, [barHidden, t]);

  // The rest of the series downloaded (or stopped): said in passing.
  const wasDownloading = useRef(false);
  useEffect(() => {
    if (batch && !batch.running && wasDownloading.current) {
      setNotice(batch.message);
      if (!batch.error) dismissBatch();
    }
    wasDownloading.current = batch?.running ?? false;
  }, [batch]);

  const lastDismiss = useRef(0);
  const menuRef = useDismiss<HTMLDivElement>(menuOpen, () => {
    lastDismiss.current = Date.now();
    setMenuOpen(false);
  });
  /** A tap on the artwork shows or hides the bar (not the tap that closes the menu). */
  const onTap = useCallback(() => {
    if (Date.now() - lastDismiss.current <= 400) return;
    if (choosing.current) return setPaletteOpen(false);
    // While the page scrolls on its own, a tap on the artwork pauses and resumes it.
    if (autoRef.current !== 'off') setAuto((a) => (a === 'play' ? 'pause' : 'play'));
    else setBarHidden((v) => !v);
  }, []);

  // --- bubble editing -------------------------------------------------------
  const savePageBubbles = async (pageId: string, update: (bubbles: Bubble[]) => Bubble[]) => {
    const page = await getPage(pageId);
    if (page) await patchPage(pageId, { bubbles: update(page.bubbles) });
  };
  /** Saves a changed text (deleted: `after` null), and its other part on the page around when a page break cuts it. */
  const saveBubble = async (pageId: string, before: Bubble, after: Bubble | null) => {
    await savePageBubbles(pageId, (bubbles) => (after ? bubbles.map((b) => (b.id === before.id ? after : b)) : bubbles.filter((b) => b.id !== before.id)));
    for (const c of twinChanges(latest.current.pages ?? [], pageId, before, after)) await savePageBubbles(c.pageId, c.update);
  };
  const bubbleOf = (pageId: string, bubbleId: string) => latest.current.pages?.find((p) => p.id === pageId)?.bubbles.find((b) => b.id === bubbleId);

  const onSelect = useCallback((pageId: string, bubbleId: string) => {
    const page = latest.current.pages?.find((p) => p.id === pageId);
    const bubble = page?.bubbles.find((b) => b.id === bubbleId);
    if (!bubble) return;
    setSelection({ pageId, bubbleId });
    setDraft({ ...bubble });
  }, []);

  const onGeometry = useCallback(async (pageId: string, bubbleId: string, box: Box, resized: boolean) => {
    const chapter = latest.current.chapter;
    const page = await getPage(pageId);
    const b = page?.bubbles.find((x) => x.id === bubbleId);
    if (!page || !b || !chapter) return;
    // The translation goes where the box is put; what was erased stays so.
    const from = shownAt(b);
    const moved: Bubble = resized
      ? { ...b, ...box, area: { ...box }, shape: undefined, room: undefined, offset: undefined }
      : { ...b, offset: { x: (b.offset?.x ?? 0) + box.x - from.x, y: (b.offset?.y ?? 0) + box.y - from.y } };
    await saveBubble(pageId, b, moved);
    // Put on other letters than its own (a box the AI misplaced, or too
    // small): those are taken off, and their look read.
    if (b.seam || (!resized && covered(b, box) > 0.35)) return;
    const placed = await placeText(page, b, box, chapter).catch(() => null);
    if (!placed) return;
    const { patch, patchBox, fill } = placed;
    await savePageBubbles(pageId, (bubbles) =>
      bubbles.map((x) => {
        // (Changed again meanwhile: left as it is.)
        if (x.id !== b.id || JSON.stringify([shownAt(x), x.translation]) !== JSON.stringify([shownAt(moved), moved.translation])) return x;
        return resized ? { ...x, patch, patchBox, fill } : placed;
      }),
    );
  }, []);

  const onCreate = useCallback(
    async (pageId: string, box: Box) => {
      const chapter = latest.current.chapter;
      if (!chapter) return;
      setDrawing(false);
      const bubble: Bubble = { id: uid(), ...box, original: '', translation: '' };
      await savePageBubbles(pageId, (bubbles) => [...bubbles, bubble]);
      setBusyIds((ids) => [...ids, bubble.id]);
      setNotice(t('reader.reading'));
      let made: Bubble[] = [];
      try {
        const page = await getPage(pageId);
        if (page) made = await readBox({ ...page, bubbles: page.bubbles.filter((b) => b.id !== bubble.id) }, box, chapter);
      } catch (err) {
        setNotice(t('error.generic', { message: (err as Error).message }));
      } finally {
        setBusyIds((ids) => ids.filter((x) => x !== bubble.id));
        setNotice((n) => (n === t('reader.reading') ? null : n));
      }
      // Nothing read: the reader types the translation.
      const [first = { ...bubble, fill: '#ffffff', fontSize: Math.min(box.h * 0.4, 28) }, ...others] = made;
      const next = { ...first, id: bubble.id };
      await savePageBubbles(pageId, (bubbles) =>
        // A text read again takes the place of the one that was there.
        bubbles
          .filter((b) => b.id === bubble.id || !made.some((m) => covered(m, b) > 0.6))
          .flatMap((b) => (b.id === bubble.id ? [next, ...others] : [b])),
      );
      if (others.length > 0) return;
      setSelection({ pageId, bubbleId: next.id });
      setDraft(next);
    },
    [t],
  );

  const onRetry = useCallback(
    (pageId: string) => {
      void startChapter(id, { pageIds: [pageId] });
    },
    [id],
  );

  const closeSheet = useCallback(() => {
    setDraft(null);
    setSelection(null);
  }, []);

  const saveDraft = useCallback(async () => {
    const { draft: d, selection: sel } = latest.current;
    if (!d || !sel) return;
    await saveBubble(sel.pageId, bubbleOf(sel.pageId, d.id) ?? d, d);
    closeSheet();
  }, [closeSheet]);

  const deleteDraft = async () => {
    const { draft: d, selection: sel } = latest.current;
    if (!d || !sel) return;
    await saveBubble(sel.pageId, bubbleOf(sel.pageId, d.id) ?? d, null);
    closeSheet();
  };

  const retranslateDraft = async () => {
    const { draft: d, chapter: c, selection: sel, pages: list } = latest.current;
    if (!d || !c || !sel) return;
    setBusyIds((ids) => [...ids, d.id]);
    try {
      const translation = await translateAgain(d, list?.find((p) => p.id === sel.pageId), c);
      if (translation) setDraft((cur) => (cur && cur.id === d.id ? { ...cur, translation, edited: false } : cur));
    } catch (err) {
      setNotice(t('error.generic', { message: (err as Error).message }));
    } finally {
      setBusyIds((ids) => ids.filter((x) => x !== d.id));
    }
  };

  const reocrDraft = async () => {
    const { draft: d, selection: sel, chapter: c } = latest.current;
    if (!d || !sel || !c) return;
    setBusyIds((ids) => [...ids, d.id]);
    try {
      const page = await getPage(sel.pageId);
      const place = shownAt(d);
      const read = page ? await readBox({ ...page, bubbles: page.bubbles.filter((b) => b.id !== d.id) }, place, c) : [];
      const [next] = read.sort((a, b) => covered(b, place) * b.w * b.h - covered(a, place) * a.w * a.h);
      const { hidden, fontScale, seam } = d;
      // (Cut by a page break: only its part here was read, its place stays.)
      if (next) setDraft((cur) => (cur?.id !== d.id ? cur : seam ? { ...cur, original: next.original, translation: next.translation, edited: false } : { ...next, id: d.id, hidden, fontScale }));
      else setNotice(t('reader.page.noText'));
    } catch (err) {
      setNotice(t('error.generic', { message: (err as Error).message }));
    } finally {
      setBusyIds((ids) => ids.filter((x) => x !== d.id));
    }
  };

  // --- chapter actions --------------------------------------------------------
  const [exporting, setExporting] = useState<string | null>(null);

  const [exportOpen, setExportOpen] = useState(false);

  const doExport = async (mode: ExportMode, format: ExportFormat) => {
    if (!chapter || !pages) return;
    setExportOpen(false);
    setExporting(t('reader.exporting', { done: 0, total: pages.length }));
    try {
      const result = await exportChapter(chapter, pages, {
        mode,
        format,
        onProgress: (done, total) => setExporting(t('reader.exporting', { done, total })),
      });
      setNotice(
        t('reader.exported', { size: formatBytes(result.size) }) +
          (result.untranslated > 0 ? ' ' + t('reader.exportPartial', { n: result.untranslated }) : ''),
      );
    } catch (err) {
      setNotice(t('error.generic', { message: (err as Error).message }));
    } finally {
      setExporting(null);
    }
  };

  const downloadCurrentPage = async () => {
    if (!chapter || !pages) return;
    setMenuOpen(false);
    const page = pages.find((p) => p.index === current) ?? pages[0];
    // In the Compare view the page is saved side by side too.
    const compare = mode === 'compare';
    const blob = await renderPage(page, chapter, compare ? 'compare' : 'translated');
    downloadBlob(blob, `${safeName(chapter.title)}${compare ? ' (comparer)' : ''} - ${String(page.index + 1).padStart(3, '0')}.jpg`);
  };

  const retranslateAll = () => {
    setMenuOpen(false);
    if (!pages) return;
    void startChapter(id, { pageIds: pages.filter((p) => p.bubbles.length > 0).map((p) => p.id), translateOnly: true });
  };

  const proofreadAll = () => {
    setMenuOpen(false);
    if (!pages) return;
    void startChapter(id, { pageIds: pages.filter((p) => p.status === 'done' && p.bubbles.length > 0).map((p) => p.id), proofreadOnly: true });
  };

  /** A chapter imported without translation: translated now. */
  const translateRaw = async () => {
    if (!pages) return;
    await patchChapter(id, { raw: false, sameLanguage: false });
    for (const p of pages) await patchPage(p.id, { bubbles: [], status: 'pending', error: undefined, textRead: undefined, direction: undefined });
    void startChapter(id, { pageIds: pages.map((p) => p.id) });
  };

  /** Compares the chapter with the page of the website: the pages it lacks are added. */
  const checkPages = async () => {
    setMenuOpen(false);
    const { result, added, left } = await completeChapter(id, true);
    setNotice(t(`missing.${result}`, { n: result === 'added' ? added : left }));
  };

  const reanalyseAll = async () => {
    setMenuOpen(false);
    if (!pages || !window.confirm(t('reader.reanalyseConfirm'))) return;
    await stopChapter(id);
    for (const p of pages) await patchPage(p.id, { bubbles: [], status: 'pending', error: undefined, textRead: undefined, direction: undefined });
    void startChapter(id, { pageIds: pages.map((p) => p.id) });
  };

  const removeChapter = async () => {
    setMenuOpen(false);
    if (!chapter || !window.confirm(t('library.confirmDelete', { title: chapter.title }))) return;
    cancelChapter(id);
    await deleteChapter(id);
    clearPosition(id);
    navigate('/');
  };

  const rename = async (next: string) => {
    setRenameOpen(false);
    const clean = next.trim();
    if (clean && clean !== chapter?.title) await patchChapter(id, { title: clean });
  };

  const applyLanguages = async (source: string, target: string) => {
    if (!chapter || !pages) return;
    setLangOpen(false);
    const sourceChanged = source !== chapter.sourceLang;
    await stopChapter(id);
    await patchChapter(id, { sourceLang: source, targetLang: target, autoSource: false, raw: false, sameLanguage: false });
    // A chapter read as it is has no text yet: it is read from the start.
    if (sourceChanged || chapter.raw) {
      for (const p of pages) await patchPage(p.id, { bubbles: [], status: 'pending', error: undefined, textRead: undefined, direction: undefined });
      void startChapter(id, { pageIds: pages.map((p) => p.id) });
    } else {
      void startChapter(id, { pageIds: pages.filter((p) => p.bubbles.length > 0).map((p) => p.id), translateOnly: true });
    }
  };

  /** All its pages are in the column, read or not. */
  const count = chapter?.pageIds.length ?? 0;
  const total = pages?.length ?? Math.max(count, 1);
  const laidOut = Boolean(pages) || (there && column?.length === count);
  const pending = pages ? pages.filter((p) => p.status !== 'done').length : chapter?.stats ? chapter.stats.total - chapter.stats.done : 0;
  /** Pages read without the AI, its provider reading no image that day. */
  const byDevice = pages?.filter((p) => p.status === 'done' && p.readBy === 'device').map((p) => p.id) ?? [];
  const running = job?.running ?? false;
  const report = running ? undefined : job?.report;
  const progress = running && job && job.total > 0 ? (job.done + job.failed) / job.total : 0;
  const downloading = batch?.running ? batch : null;
  // What is under way is said in a few words in the title, and in full in the
  // sheet it opens: nothing of it is put over the page.
  const doing = [
    exporting,
    running && job
      ? job.total === 0
        ? t('reader.queued')
        : job.phase === 'detect'
          ? t('reader.phase.detect')
          : job.phase === 'download'
            ? t('reader.now.prepare')
            : t('reader.now.translating', { done: job.done + job.failed, total: job.total })
      : null,
    colours.painting ? t('reader.now.colour', colours.painting) : null,
    quick && !quick.error ? t('reader.now.import') : null,
  ].filter((x) => x !== null);
  if (downloading) doing.push(doing.length > 0 ? `↓ ${downloading.chapter ?? '…'}` : t('reader.now.download', { n: downloading.chapter ?? '…' }));
  // (A chapter downloaded ahead is about to be translated: nothing to propose.)
  const hasNote = editing || (Boolean(column) && !running && !chapter?.deferred && (pending > 0 || chapter?.raw === true || report !== undefined));
  // What went wrong is said even with the bars away.
  const failure = report && /stopped|failed/.test(report.key) ? t(report.key, report.vars) : null;
  useEffect(() => {
    if (failure) setNotice(failure);
  }, [failure]);
  // What the reader is interacting with keeps the bars in place.
  const open = editing || menuOpen || viewOpen || nowOpen || langOpen || renameOpen || exportOpen || draft !== null;
  // (While its colours are chosen, the page is all there is over the sheet.)
  const hidden = (barHidden || paletteOpen) && !open;
  // The page does not move under an open menu, dialog or bubble editor.
  useAutoScroll(auto === 'play' && !open && there, settings.scrollSpeed, () => setAuto('off'));
  const speed = clampSpeed(settings.scrollSpeed);

  if (chapter === null) {
    return (
      <div className="reader-missing">
        <p>{t('reader.notFound')}</p>
        <a className="btn" href="#/">
          {t('reader.back')}
        </a>
      </div>
    );
  }

  const named = chapter && seriesOf(chapter.title);
  // Back to the page of the series when the chapter has one, else to the library.
  const seriesKey = named?.key;
  const home = seriesKey && (siblings.previous || siblings.next) ? `/series/${encodeURIComponent(`s:${seriesKey}`)}` : '/';

  // Next chapter: already in the library, or to import from the source website.
  const nextImport =
    chapter && !siblings.next
      ? (chapter.nextUrl ?? (chapter.origin && !isImageUrl(chapter.origin) ? guessNextUrl(chapter.origin) : null))
      : null;

  /** Where pages are missing: what the app does about it, and what the reader can do. */
  const hole = (after: number, interactive: boolean) => {
    const list = gaps.get(after);
    if (!list) return null;
    return (
      <div className="page-hole" role="status">
        <strong>{t('missing.here', { n: list.length })}</strong>
        <span className="muted small">
          {!completion.running ? t('missing.text') : completion.done > 0 ? t('missing.getting', { done: completion.done, total: completion.total }) : t('missing.trying')}
        </span>
        {interactive && (
          <span className="row gap">
            <button className="btn small primary" disabled={completion.running} onClick={() => void completeChapter(id).catch(() => undefined)}>
              <Icon name="refresh" size={14} className={completion.running ? 'spin' : undefined} /> {t('missing.retry')}
            </button>
            <button className="btn small ghost" disabled={completion.running} onClick={() => void forgetMissing(id)}>
              {t('missing.ignore')}
            </button>
          </span>
        )}
      </div>
    );
  };

  const renderPages = (showTranslation: boolean, interactive: boolean) =>
    column && (
      <>
        {hole(-1, interactive)}
        {column.map((p, i) => (
          <Fragment key={p.id}>
            <PageView
              page={p}
              url={pageUrl(p)}
              first={opening?.first.has(p.id) ?? false}
              showTranslation={showTranslation}
              // (Beside its translation, the original is shown as it was drawn.)
              colour={colours.on && interactive}
              interactive={interactive}
              editing={editing}
              drawing={drawing}
              opts={opts}
              fontsOk={fontsOk}
              draft={draft && selection?.pageId === p.id ? draft : null}
              selectedId={selection?.pageId === p.id ? selection.bubbleId : undefined}
              busyIds={busyIds.length && p.bubbles.some((b) => busyIds.includes(b.id)) ? busyIds : NO_BUSY}
              t={t}
              onSelect={onSelect}
              onGeometry={onGeometry}
              onCreate={onCreate}
              onRetry={onRetry}
              onTap={onTap}
            />
            {hole(i, interactive)}
          </Fragment>
        ))}
      </>
    );

  return (
    <div className={`reader mode-${mode} ${editing ? 'editing' : ''} ${hidden ? 'reading' : ''}`}>
      <div className={`reader-top ${hidden ? 'hidden' : ''} ${running ? 'running' : ''}`}>
        <header className="reader-bar">
          <button className="round-btn" onClick={() => navigate(home)} title={t('reader.back')} aria-label={t('reader.back')}>
            <Icon name="back" size={22} />
          </button>
          <button className="reader-title glass" title={doing.length > 0 ? t('reader.now.open') : chapter?.title} disabled={doing.length === 0} onClick={() => setNowOpen(true)}>
            {doing.length > 0 ? (
              <small className="doing" role="status">
                <span className="spinner" aria-hidden="true" />
                <span>{doing.join(' · ')}</span>
              </small>
            ) : (
              named && named.key && named.number !== null && <small>{named.name}</small>
            )}
            <strong>{chapter && named?.key ? chapterName(t, chapter.title) : (chapter?.title ?? '…')}</strong>
          </button>
          <div className="glass-group">
            {!editing && (
              <button
                className={`icon-btn ${voiceOn ? 'on' : ''}`}
                aria-label={voiceOn ? t('reader.voice.close') : t('reader.voice.on')}
                aria-pressed={voiceOn}
                title={voiceOn ? t('reader.voice.close') : t('reader.voice.on')}
                onClick={() => (voiceOn ? setVoiceOn(false) : startVoice())}
                disabled={!there}
              >
                <Icon name="voice" size={21} />
              </button>
            )}
            <button
              className={`icon-btn ${editing ? 'on' : ''}`}
              aria-label={editing ? t('reader.editDone') : t('reader.edit')}
              aria-pressed={editing}
              title={editing ? t('reader.editDone') : t('reader.edit')}
              onClick={() => {
                setEditing((v) => !v);
                setDrawing(false);
                if (mode === 'original') setMode('translated');
              }}
            >
              <Icon name={editing ? 'check' : 'edit'} size={20} />
            </button>
            <button
              className="icon-btn"
              // (The press on it already closed an open menu.)
              onClick={() => Date.now() - lastDismiss.current > 400 && setMenuOpen((v) => !v)}
              aria-label={t('reader.menu')}
              aria-expanded={menuOpen}
              title={t('reader.menu')}
            >
              <Icon name="more" size={22} />
            </button>
          </div>
          {menuOpen && (
            <div className="menu" role="menu" ref={menuRef}>
              <div className="menu-tiles">
                <button role="menuitem" onClick={() => (setMenuOpen(false), voiceOn ? setVoiceOn(false) : startVoice())} disabled={!there} aria-label={voiceOn ? t('reader.voice.close') : t('reader.voice.on')}>
                  <Icon name={voiceOn ? 'stop' : 'voice'} size={22} /> {t(voiceOn ? 'reader.tile.stop' : 'reader.tile.voice')}
                </button>
                <button role="menuitem" onClick={() => (setMenuOpen(false), setVoiceOn(false), setAuto(auto === 'off' ? 'play' : 'off'))} disabled={!there} aria-label={auto === 'off' ? t('reader.auto.on') : t('reader.auto.off')}>
                  <Icon name={auto === 'off' ? 'scroll' : 'stop'} size={22} /> {t(auto === 'off' ? 'reader.tile.scroll' : 'reader.tile.stop')}
                </button>
                <button role="menuitem" onClick={() => (setMenuOpen(false), setLangOpen(true))} aria-label={t('reader.languages')}>
                  <Icon name="globe" size={22} /> {t('reader.tile.languages')}
                </button>
              </div>
              <button className="sheet-item" role="menuitem" onClick={() => (setMenuOpen(false), setViewOpen(true))}>
                <Icon name="text" size={20} /> {t('reader.settings')}
              </button>
              {colours.possible && (
                <button className="sheet-item" role="menuitem" onClick={() => (setMenuOpen(false), setPaletteOpen(true), colours.set(true))}>
                  <Icon name="palette" size={20} /> {t(colours.on ? 'reader.palette' : 'reader.colour.on')}
                </button>
              )}
              {colours.on && (
                <button className="sheet-item" role="menuitem" onClick={() => (setMenuOpen(false), colours.set(false))}>
                  <Icon name="contrast" size={20} /> {t('reader.colour.off')}
                </button>
              )}
              <button className="sheet-item" role="menuitem" onClick={() => (setMenuOpen(false), setExportOpen(true))} disabled={!pages?.length}>
                <Icon name="download" size={20} /> {t('reader.export')}
              </button>
              <button className="sheet-item" role="menuitem" onClick={() => void downloadCurrentPage()} disabled={!pages?.length}>
                <Icon name="image" size={20} /> {t('reader.downloadPage')}
              </button>
              {chapter && nextUrlOf(chapter) && (
                <button className="sheet-item" role="menuitem" onClick={() => (setMenuOpen(false), void downloadRest(chapter))} disabled={batchRunning()}>
                  <Icon name="library" size={20} /> {t('batch.button')}
                </button>
              )}
              <hr />
              <button className="sheet-item" role="menuitem" onClick={retranslateAll} disabled={running}>
                <Icon name="refresh" size={20} /> {t('reader.retranslate')}
              </button>
              <button className="sheet-item" role="menuitem" onClick={proofreadAll} disabled={running}>
                <Icon name="check" size={20} /> {t('reader.proofread')}
              </button>
              {chapter?.origin && !isImageUrl(chapter.origin) && (
                <button className="sheet-item" role="menuitem" onClick={() => void checkPages()} disabled={completion.running}>
                  <Icon name="list" size={20} /> {t('missing.check')}
                </button>
              )}
              {byDevice.length > 0 && (
                <button className="sheet-item" role="menuitem" onClick={() => (setMenuOpen(false), void startChapter(id, { pageIds: byDevice }))} disabled={running}>
                  <Icon name="refresh" size={20} /> {t('reader.deviceAgain', { n: byDevice.length })}
                </button>
              )}
              <button className="sheet-item" role="menuitem" onClick={() => void reanalyseAll()}>
                <Icon name="scan" size={20} /> {t('reader.reanalyse')}
              </button>
              <hr />
              <button className="sheet-item" role="menuitem" onClick={() => (setMenuOpen(false), setRenameOpen(true))}>
                <Icon name="edit" size={20} /> {t('reader.rename')}
              </button>
              <button className="sheet-item danger" role="menuitem" onClick={() => void removeChapter()}>
                <Icon name="trash" size={20} /> {t('reader.delete')}
              </button>
            </div>
          )}
        </header>

        {hasNote && (
          <div className="reader-note glass" role="status">
            {chapter?.raw && !running && (
              <span className="row gap">
                {chapter.sameLanguage ? t('reader.raw.same', { lang: displayName(chapter.targetLang, settings.uiLang) }) : t('reader.raw')}
                {chapter.sameLanguage ? (
                  <button className="btn small ghost" onClick={() => setLangOpen(true)}>
                    <Icon name="globe" size={14} /> {t('reader.languages')}
                  </button>
                ) : (
                  <button className="btn small primary" onClick={() => void translateRaw()}>
                    <Icon name="translate" size={16} /> {t('reader.raw.translate')}
                  </button>
                )}
              </span>
            )}
            {!running && pending > 0 && (
              <button className="btn small primary" onClick={() => void startChapter(id)}>
                <Icon name="refresh" size={14} /> {t('reader.resume')} ({pending})
              </button>
            )}
            {editing && (
              <button className={`btn small ${drawing ? 'primary' : ''}`} onClick={() => setDrawing((v) => !v)}>
                <Icon name="plus" size={14} /> {drawing ? t('reader.addHint') : t('reader.addBox')}
              </button>
            )}
            {report && (
              <span className={`notice-inline ${/stopped|failed/.test(report.key) ? '' : 'plain'}`}>
                {t(report.key, report.vars)}
                <button className="icon-btn" onClick={() => dismissReport(id)} aria-label={t('common.close')}>
                  <Icon name="close" size={14} />
                </button>
              </span>
            )}
          </div>
        )}
        {running && <div className="progress" style={{ transform: `scaleX(${Math.max(0.02, progress)})` }} />}
      </div>

      <main className="pages">
        {!column && <p className="muted center">{t('common.loading')}</p>}
        {mode === 'compare' ? (
          <div className="compare">
            <div className="col">{renderPages(false, false)}</div>
            <div className="col">{renderPages(true, true)}</div>
          </div>
        ) : (
          <div className="col">{renderPages(mode === 'translated', true)}</div>
        )}
        {chapter && laidOut && there && !editing && (
          <footer className={`chapter-end ${voiceOn ? 'with-voice' : ''}`}>
            <p className="muted">{t('reader.end.title')}</p>
            <h2>{chapter.title}</h2>
            <div className="chapter-end-actions">
              {siblings.next && (
                <a className="next-up" href={`#/read/${encodeURIComponent(siblings.next.id)}`}>
                  <span className="next-cover">
                    <Cover src={siblings.next.seriesCover ?? siblings.next.cover} name={siblings.next.title} />
                  </span>
                  <span className="stack">
                    <span>{t('reader.end.next')}</span>
                    <strong>{chapterName(t, siblings.next.title)}</strong>
                  </span>
                  <span className="play-disc">
                    <Icon name="play" size={24} />
                  </span>
                </a>
              )}
              {nextImport && (
                <a
                  className="next-up"
                  href={`#/new?url=${encodeURIComponent(nextImport)}`}
                  onClick={(e) => {
                    // Like a reading app: straight to the next chapter, translated as it opens.
                    e.preventDefault();
                    void quickImport(nextImport, { raw: chapter?.raw });
                  }}
                >
                  <span className="next-cover">
                    <Cover src={chapter.seriesCover ?? chapter.cover} name={chapter.title} />
                  </span>
                  <span className="stack">
                    <span>{quick && !quick.error ? quick.message : shortUrl(nextImport)}</span>
                    <strong>{t('reader.end.import')}</strong>
                  </span>
                  <span className="play-disc">{quick && !quick.error ? <span className="spinner" aria-hidden="true" /> : <Icon name="download" size={24} />}</span>
                </a>
              )}
              {nextUrlOf(chapter) && (
                <button className="btn big" disabled={batch?.running === true} onClick={() => void downloadRest(chapter)}>
                  <Icon name="library" size={22} />
                  <span className="stack">
                    <span>{t('batch.button')}</span>
                    <small>{downloading ? downloading.message : t(chapter.raw ? 'batch.button.raw' : 'batch.button.hint')}</small>
                  </span>
                </button>
              )}
              <div className="end-links">
                {siblings.previous && (
                  <a className="btn" href={`#/read/${encodeURIComponent(siblings.previous.id)}`} aria-label={`${t('reader.end.previous')} : ${siblings.previous.title}`}>
                    <Icon name="back" size={18} /> {t('reader.end.previous.short')}
                  </a>
                )}
                <a className="btn" href="#/">
                  <Icon name="library" size={18} /> {t('reader.back')}
                </a>
              </div>
            </div>
            <p className="muted small">{t('reader.tapHint')}</p>
          </footer>
        )}
      </main>

      {there && !editing && !draft && !voiceOn && auto === 'off' && (
        <div className={`reader-foot glass ${hidden ? 'hidden' : ''}`} inert={hidden}>
          <span className="foot-count" style={{ minWidth: `${String(total).length * 2 + 1}ch` }}>
            {Math.min(current, total - 1) + 1}/{total}
          </span>
          <Range
            min={1}
            max={total}
            value={Math.min(current, total - 1) + 1}
            aria-label={t('reader.page')}
            onChange={(e) => {
              const i = Number(e.target.value) - 1;
              setCurrent(i);
              document.getElementById(`page-${column?.[i]?.index ?? i}`)?.scrollIntoView({ block: 'start' });
            }}
          />
          {!chapter?.raw && (
            <button
              className={`icon-btn ${mode === 'original' ? '' : 'on'}`}
              aria-pressed={mode !== 'original'}
              onClick={() => setMode(mode === 'original' ? 'translated' : 'original')}
              aria-label={t(mode === 'original' ? 'reader.show.translated' : 'reader.show.original')}
              title={t(mode === 'original' ? 'reader.show.translated' : 'reader.show.original')}
            >
              <Icon name="translate" size={21} />
            </button>
          )}
          <button className="icon-btn" onClick={() => setViewOpen(true)} aria-label={t('reader.settings')} title={t('reader.settings')}>
            <Icon name="text" size={22} />
          </button>
        </div>
      )}
      {notice && <Toast key={notice} text={notice} raised={!hidden || voiceOn || auto !== 'off'} onClose={() => setNotice(null)} />}
      {paletteOpen && pages && <PaletteSheet colours={colours} pages={pages} current={current} title={chapter?.title ?? ''} onClose={() => setPaletteOpen(false)} />}
      {nowOpen && <NowSheet id={id} provider={providerName} usesAi={usesAi} exporting={exporting} colours={colours} onClose={() => setNowOpen(false)} />}
      {viewOpen && (
        <ReaderSettings
          mode={mode}
          onMode={setMode}
          languages={chapter && `${chapter.sourceLang === 'auto' ? t('lang.detecting') : displayName(chapter.sourceLang, settings.uiLang)} → ${displayName(chapter.targetLang, settings.uiLang)}`}
          onLanguages={() => (setViewOpen(false), setLangOpen(true))}
          onClose={() => setViewOpen(false)}
        />
      )}

      {auto !== 'off' && !editing && !draft && (
        <div className={`auto-bar glass ${auto === 'play' ? 'playing' : ''}`} role="group" aria-label={t('reader.auto.on')}>
          <button className="icon-btn" onClick={() => changeSpeed(-1)} disabled={speed <= 1} aria-label={t('reader.auto.slower')} title={t('reader.auto.slower')}>
            <Icon name="minus" size={20} />
          </button>
          <span className="auto-speed" aria-live="polite" aria-label={t('reader.auto.speed', { level: speed })}>
            {speed}
          </span>
          <button className="icon-btn" onClick={() => changeSpeed(1)} disabled={speed >= SPEED_LEVELS} aria-label={t('reader.auto.faster')} title={t('reader.auto.faster')}>
            <Icon name="plus" size={20} />
          </button>
          <button
            className="icon-btn main"
            onClick={() => setAuto(auto === 'play' ? 'pause' : 'play')}
            aria-label={auto === 'play' ? t('reader.auto.pause') : t('reader.auto.play')}
            title={auto === 'play' ? t('reader.auto.pause') : t('reader.auto.play')}
          >
            <Icon name={auto === 'play' ? 'pause' : 'play'} size={22} />
          </button>
          <button className="icon-btn" onClick={() => setAuto('off')} aria-label={t('reader.auto.close')} title={t('reader.auto.close')}>
            <Icon name="close" size={20} />
          </button>
        </div>
      )}

      {voiceOn && chapter && pages && pages.length > 0 && !editing && !draft && (
        <ReadAloud chapter={chapter} pages={pages} fromStart={fromVoice.current} onClose={() => setVoiceOn(false)} />
      )}

      {draft && selection && chapter && (
        <BubbleSheet
          key={draft.id}
          chapter={chapter}
          draft={draft}
          page={pages?.find((p) => p.id === selection.pageId)}
          layoutOptions={opts}
          busy={busyIds.includes(draft.id)}
          t={t}
          onChange={setDraft}
          onSave={saveDraft}
          onCancel={closeSheet}
          onDelete={deleteDraft}
          onRetranslate={retranslateDraft}
          onReocr={reocrDraft}
        />
      )}

      {langOpen && chapter && <LanguageDialog source={chapter.sourceLang} target={chapter.targetLang} onApply={applyLanguages} onClose={() => setLangOpen(false)} />}
      {exportOpen && (
        <ExportDialog
          pageCount={pages?.length ?? 0}
          initialMode={mode === 'compare' ? 'compare' : 'translated'}
          onExport={(m, f) => void doExport(m, f)}
          onClose={() => setExportOpen(false)}
        />
      )}
      {renameOpen && chapter && <RenameDialog title={chapter.title} onSave={rename} onClose={() => setRenameOpen(false)} />}
    </div>
  );
}

/** "https://site.example/series/chapter-13/" → "site.example/…/chapter-13". */
function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const last = decodeURIComponent(parts.at(-1) ?? '');
    return `${u.hostname.replace(/^www\./, '')}${parts.length > 1 ? '/…/' : '/'}${last}${u.search}`.slice(0, 60);
  } catch {
    return url.slice(0, 60);
  }
}

function ExportDialog({
  pageCount,
  initialMode,
  onExport,
  onClose,
}: {
  pageCount: number;
  initialMode: ExportMode;
  onExport: (mode: ExportMode, format: ExportFormat) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [exportMode, setExportMode] = useState<ExportMode>(initialMode);
  const [format, setFormat] = useState<ExportFormat>('images');
  return (
    <Sheet
      title={t('export.title')}
      onClose={onClose}
      actions={
        <button className="btn primary big" onClick={() => onExport(exportMode, format)}>
          <Icon name="download" size={20} /> {t('export.go')}
        </button>
      }
    >
      <fieldset className="choices">
        <legend>{t('export.content')}</legend>
        {(['translated', 'compare'] as const).map((m) => (
          <label key={m} className={`choice ${exportMode === m ? 'active' : ''}`}>
            <input type="radio" name="export-mode" checked={exportMode === m} onChange={() => setExportMode(m)} />
            <span>
              <strong>{t(`export.mode.${m}`)}</strong>
              <small>{t(`export.mode.${m}.desc`)}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="choices">
        <legend>{t('export.format')}</legend>
        {(['images', 'cbz'] as const).map((f) => (
          <label key={f} className={`choice ${format === f ? 'active' : ''}`}>
            <input type="radio" name="export-format" checked={format === f} onChange={() => setFormat(f)} />
            <span>
              <strong>{t(`export.format.${f}`, { n: pageCount })}</strong>
              <small>{t(isNativeApp() ? `export.format.${f}.app` : `export.format.${f}.desc`)}</small>
            </span>
          </label>
        ))}
      </fieldset>
    </Sheet>
  );
}

function RenameDialog({ title, onSave, onClose }: { title: string; onSave: (title: string) => void; onClose: () => void }) {
  const t = useT();
  const [value, setValue] = useState(title);
  return (
    <Sheet
      title={t('reader.rename')}
      onClose={onClose}
      actions={
        <button type="submit" form="rename" className="btn primary big" disabled={!value.trim()}>
          {t('common.save')}
        </button>
      }
    >
      <form
        id="rename"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(value);
        }}
      >
        <label className="field">
          <span>{t('new.chapterTitle')}</span>
          <input value={value} autoFocus maxLength={120} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} />
        </label>
      </form>
    </Sheet>
  );
}

function LanguageDialog({
  source,
  target,
  onApply,
  onClose,
}: {
  source: string;
  target: string;
  onApply: (source: string, target: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [s, setS] = useState(source);
  const [tg, setTg] = useState(target);
  return (
    <Sheet
      title={t('reader.languages')}
      onClose={onClose}
      actions={
        <button className="btn primary big" onClick={() => onApply(s, tg)} disabled={s === source && tg === target}>
          {t('reader.applyLanguages')}
        </button>
      }
    >
      <label className="field">
        <span>{t('common.from')}</span>
        <LangSelect kind="source" value={s} onChange={setS} />
      </label>
      <label className="field">
        <span>{t('common.to')}</span>
        <LangSelect kind="target" value={tg} onChange={setTg} />
      </label>
    </Sheet>
  );
}

/** A short message at the foot of the page. It goes by itself, or on a tap. */
function Toast({ text, raised, onClose }: { text: string; raised: boolean; onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const timer = window.setTimeout(() => close.current(), Math.min(9000, 2800 + text.length * 50));
    return () => window.clearTimeout(timer);
  }, [text]);
  return (
    <div className={`reader-toast ${raised ? 'raised' : ''}`} role="status" onClick={onClose}>
      {text}
    </div>
  );
}

const PHASES: Record<string, MessageKey> = {
  detect: 'reader.phase.detect',
  ocr: 'reader.phase.ocr',
  translate: 'reader.phase.translate',
  download: 'reader.phase.download',
};

/** All that is under way, in full: the translation of the chapter, what is being downloaded. */
function NowSheet({
  id,
  provider,
  usesAi,
  exporting,
  colours,
  onClose,
}: {
  id: string;
  provider: string;
  usesAi: boolean;
  exporting: string | null;
  colours: Colours;
  onClose: () => void;
}) {
  const t = useT();
  const job = useJob(id);
  const batch = useBatch();
  const quick = useQuickImport();
  const share = job && job.total > 0 ? (job.done + job.failed) / job.total : 0;
  const percent = job?.message?.match(/\d+%/)?.[0];
  const over = !job?.running && !batch?.running && !quick && !exporting && !colours.painting;
  return (
    <Sheet title={t('reader.now')} onClose={onClose}>
      {over && <p className="muted">{t('reader.now.over')}</p>}
      {job?.running && (
        <section className="now">
          <h3>{t('reader.phase.translate')}</h3>
          <p>
            {job.total === 0
              ? t('reader.queued')
              : job.phase === 'detect'
                ? t('reader.phase.detect')
                : job.phase === 'download'
                  ? // Raw OCR engine messages ("loading tesseract core") mean nothing to a reader.
                    `${t('reader.phase.download')}${percent ? ` · ${percent}` : '…'}`
                  : t('reader.progress', { page: (job.pageIndex ?? 0) + 1, phase: t(PHASES[job.phase] ?? 'reader.phase.ocr'), done: job.done + job.failed, total: job.total })}
          </p>
          <span className="bar" aria-hidden="true">
            <span style={{ transform: `scaleX(${Math.max(0.02, share)})` }} />
          </span>
          {job.device && <p className="muted small">{t('reader.device', { provider })}</p>}
          {usesAi && job.phase !== 'download' && (
            <p className="muted small">
              <UsageMeter />
            </p>
          )}
          <button className="btn" onClick={() => cancelChapter(id)}>
            <Icon name="stop" size={16} /> {t('reader.now.stop')}
          </button>
        </section>
      )}
      {colours.painting && (
        <section className="now">
          <h3>{t('reader.now.colour.title')}</h3>
          <p>{t('reader.now.colour.text', colours.painting)}</p>
          <span className="bar" aria-hidden="true">
            <span style={{ transform: `scaleX(${Math.max(0.02, colours.painting.done / colours.painting.total)})` }} />
          </span>
          <button className="btn" onClick={() => colours.set(false)}>
            <Icon name="stop" size={16} /> {t('reader.colour.off')}
          </button>
        </section>
      )}
      {batch?.running && (
        <section className="now">
          <h3>{t('reader.now.rest')}</h3>
          <p>{batch.message}</p>
          <p className="muted small">
            {batch.series} · {t('batch.count', { done: batch.done })}
            {batch.skipped > 0 ? ` · ${t('batch.skipped', { n: batch.skipped })}` : ''}
          </p>
          <button className="btn" onClick={stopBatch}>
            <Icon name="stop" size={16} /> {t('reader.now.stopDownload')}
          </button>
        </section>
      )}
      {(exporting ?? quick?.message) && (
        <section className="now">
          <p>{exporting ?? quick?.message}</p>
        </section>
      )}
    </Sheet>
  );
}

/** The page as translated, as drawn, or both side by side. */
function ModeSwitch({ mode, onMode }: { mode: ReaderMode; onMode: (m: ReaderMode) => void }) {
  const t = useT();
  return (
    <div className="segmented" role="group" aria-label={t('reader.settings.view')}>
      {(['translated', 'original', 'compare'] as const).map((m) => (
        <button key={m} className={mode === m ? 'active' : ''} aria-pressed={mode === m} onClick={() => onMode(m)}>
          {t(`reader.mode.${m}`)}
        </button>
      ))}
    </div>
  );
}

/** "Reader settings": what the page shows, and how the translation is lettered. */
function ReaderSettings({
  mode,
  onMode,
  languages,
  onLanguages,
  onClose,
}: {
  mode: ReaderMode;
  onMode: (m: ReaderMode) => void;
  languages: string | undefined;
  onLanguages: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const settings = useSettings();
  return (
    <Sheet title={t('reader.settings')} onClose={onClose}>
      <p className="field-label">{t('reader.settings.view')}</p>
      <ModeSwitch mode={mode} onMode={onMode} />
      {languages && (
        <>
          <p className="field-label">{t('reader.languages')}</p>
          <button className="field-btn" onClick={onLanguages}>
            <Icon name="globe" size={20} /> <span>{languages}</span> <Icon name="forward" size={18} />
          </button>
        </>
      )}
      <p className="field-label">{t('reader.settings.font')}</p>
      <div className="segmented" role="group" aria-label={t('reader.settings.font')}>
        {(['auto', 'comic', 'sans', 'serif'] as const).map((f) => (
          <button
            key={f}
            className={`font-${f} ${settings.font === f ? 'active' : ''}`}
            aria-pressed={settings.font === f}
            onClick={() => updateSettings({ font: f })}
          >
            {f === 'auto' ? t('reader.settings.font.auto') : f === 'comic' ? 'Comic' : f === 'sans' ? 'Sans' : 'Serif'}
          </button>
        ))}
      </div>
      <p className="field-label">{t('reader.settings.case')}</p>
      <div className="segmented" role="group" aria-label={t('reader.settings.case')}>
        {(['original', 'upper', 'normal'] as const).map((c) => (
          <button key={c} className={settings.letterCase === c ? 'active' : ''} aria-pressed={settings.letterCase === c} onClick={() => updateSettings({ letterCase: c })}>
            {t(`reader.settings.case.${c}`)}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
