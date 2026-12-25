import { useEffect, useMemo, useRef, useState } from 'react';
import { useT, type MessageKey } from '../i18n';
import {
  ImportError,
  createChapter,
  filesToImages,
  guessTitle,
  importFromHandoff,
  isImageUrl,
  urlsToImages,
  type ImportedImage,
  type MissingPage,
  type PageHandoff,
  type UrlImportResult,
} from '../lib/importers';
import { bookmarkletCode, currentAppUrl } from '../lib/bookmarklet';
import { importFromBrowser, isNativeApp } from '../lib/native';
import { browserLabels, isKnownBlocked, rememberBlocked } from '../lib/quick';
import { completeLater } from '../lib/complete';
import { startChapter } from '../lib/pipeline';
import { getSettings, updateSettings, useSettings } from '../lib/settings';
import { warmUpTranslator } from '../lib/translate';
import { navigate } from '../router';
import { Icon } from './Icon';
import { LangSelect } from './LangSelect';

function Thumb({ image, onRemove, label }: { image: ImportedImage; onRemove: () => void; label: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const u = URL.createObjectURL(image.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [image.blob]);
  return (
    <li className="thumb" title={image.name}>
      {url && <img src={url} alt="" loading="lazy" />}
      <button className="thumb-remove" onClick={onRemove} aria-label={label} title={label}>
        <Icon name="close" size={14} />
      </button>
    </li>
  );
}

export function NewChapter({ initialUrl, handoff }: { initialUrl?: string; handoff?: PageHandoff }) {
  const t = useT();
  const settings = useSettings();
  const [tab, setTab] = useState<'files' | 'urls'>(initialUrl || handoff ? 'urls' : 'files');
  const [images, setImages] = useState<ImportedImage[]>([]);
  /** Pages of the website that did not come: tried again once the chapter is made. */
  const [missing, setMissing] = useState<MissingPage[]>([]);
  const [title, setTitle] = useState('');
  const [raw, setRaw] = useState(false);
  const [source, setSource] = useState(settings.sourceLang);
  const [target, setTarget] = useState(settings.targetLang);
  // Images sent by the bookmark stay listed: on an iPhone they can be copied into the home-screen app.
  const [coverBlob, setCoverBlob] = useState<Blob | undefined>();
  const [urls, setUrls] = useState(initialUrl ?? handoff?.images.join('\n') ?? '');
  /** The website turns away automatic readers: show the bookmark that works around it. */
  const [blockedUrl, setBlockedUrl] = useState<string | null>(null);
  /** Chapter page the images came from, and the chapter it links to as "next". */
  const [link, setLink] = useState<{ origin?: string; next?: string }>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const startButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const addFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setError(null);
    setBusy(t('common.loading'));
    try {
      const found = await filesToImages(files);
      if (found.length === 0) setError(t('new.noImages'));
      setImages((prev) => [...prev, ...found]);
      if (!title && found.length > 0) {
        // Folder or archive names make good titles; loose image names don't.
        const first = files[0];
        if (first.webkitRelativePath) setTitle(guessTitle(first.webkitRelativePath));
        else if (/\.(zip|cbz)$/i.test(first.name)) setTitle(guessTitle(first.name));
      }
    } catch (err) {
      setError(t('error.generic', { message: (err as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  // Paste images from the clipboard (Ctrl+V / ⌘V).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) {
        e.preventDefault();
        void addFiles(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const abort = useRef<AbortController | null>(null);

  /** Runs one link import and adds what it found (null: the reader gave up). */
  const runImport = async (
    load: (signal: AbortSignal) => Promise<(UrlImportResult & { page?: string }) | null>,
    pageUrl: string | undefined,
    fallbackTitle: string,
    auto: boolean,
  ) => {
    setError(null);
    setBlockedUrl(null);
    setBusy(t('new.readingPage'));
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    try {
      const found = await load(controller.signal);
      if (controller.signal.aborted || !found) return;
      const page = found.page ?? pageUrl;
      if (found.images.length === 0) setError(t('new.noImages'));
      setImages((prev) => [...prev, ...found.images]);
      setMissing(found.missing ?? []);
      if (found.coverBlob) setCoverBlob((prev) => prev ?? found.coverBlob);
      setTitle((prev) => prev || found.title || fallbackTitle);
      if (found.images.length > 0 && page) setLink((prev) => ({ origin: prev.origin ?? page, next: found.nextUrl ?? prev.next }));
      // Opened on a link: everything is ready, show the button that starts the translation.
      if (found.images.length > 0 && auto) {
        requestAnimationFrame(() => startButton.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ImportError && err.code === 'PAGE_BLOCKED') {
        rememberBlocked(err.url);
        if (isNativeApp()) {
          // The iPhone app has its own browser, which the website lets in.
          setBusy(null);
          void openBrowser(err.url);
          return;
        }
        setBlockedUrl(err.url);
        setError(t('new.pageBlocked', { host: hostOf(err.url) }));
      } else if (err instanceof ImportError) {
        setError(t(err.code === 'PAGE_UNREACHABLE' ? 'new.pageUnreachable' : 'new.imageUnreachable', { url: err.url }));
      } else {
        setError(t('error.generic', { message: (err as Error).message }));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  };

  const onProgress = (done: number, total: number) => setBusy(t('new.fetching', { done, total }));

  /** iPhone app: browse to the chapter in the in-app browser, then "Get pages". */
  const openBrowser = (url?: string) =>
    runImport(
      () => {
        setBusy(t('browser.opened'));
        return importFromBrowser(url, browserLabels(t), onProgress, Boolean(url));
      },
      url,
      url ? guessTitle(url) : '',
      true,
    );

  const fetchUrls = (text = urls, auto = false) => {
    const lines = text.split(/\s+/).filter((l) => /^https?:\/\//i.test(l));
    if (lines.length === 0) return;
    // A website known to turn readers away: straight to the in-app browser.
    const page = lines.find((l) => !isImageUrl(l));
    if (isNativeApp() && page && isKnownBlocked(page)) return openBrowser(page);
    return runImport(
      (signal) => urlsToImages(lines, getSettings().corsProxy, onProgress, signal, () => setBusy(t('new.readingPage'))),
      lines.find((l) => !isImageUrl(l)),
      guessTitle(lines[0]),
      auto,
    );
  };

  // Opened on a chapter link ("import the next chapter") or by the WebTrad
  // bookmark: fetch right away. Downloads still running when the screen is
  // left are dropped.
  useEffect(() => {
    if (handoff) {
      void runImport(
        (signal) => importFromHandoff(handoff, getSettings().corsProxy, onProgress, signal),
        handoff.page,
        handoff.page ? guessTitle(handoff.page) : '',
        true,
      );
    } else if (initialUrl) void fetchUrls(initialUrl, true);
    return () => abort.current?.abort();
  }, []);

  const start = async () => {
    if (images.length === 0) return;
    // Must run inside the click: lets the browser download its translation model.
    if (!raw) warmUpTranslator(source, target);
    setBusy(t('common.loading'));
    setError(null);
    try {
      // Only the target is remembered: the source stays on automatic detection.
      updateSettings({ targetLang: target });
      const chapter = await createChapter({
        title: title || guessTitle(images[0].name),
        images,
        sourceLang: source,
        targetLang: target,
        origin: link.origin,
        nextUrl: link.next,
        coverBlob,
        missing,
        raw,
      });
      if (missing.length > 0) completeLater(chapter.id);
      if (!raw) void startChapter(chapter.id);
      navigate(`/read/${encodeURIComponent(chapter.id)}`);
    } catch (err) {
      const message = (err as Error).message;
      setError(message === 'NO_IMAGES' ? t('new.noImages') : t('error.generic', { message }));
      setBusy(null);
    }
  };

  const engineLabel = useMemo(() => {
    const key = `settings.provider.${settings.provider}` as MessageKey;
    return settings.ocrEngine === 'vision' ? `${t('settings.ocrEngine.vision')} · ${settings.llm.model}` : t(key);
  }, [settings.provider, settings.ocrEngine, settings.llm.model, t]);

  return (
    <div className="new-chapter">
      <div className="screen-bar">
        <a className="round-btn" href="#/" aria-label={t('reader.back')}>
          <Icon name="back" size={22} />
        </a>
      </div>
      <h1>{t('new.title')}</h1>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'files'} className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')}>
          <Icon name="image" size={18} /> {t('new.tab.files')}
        </button>
        <button role="tab" aria-selected={tab === 'urls'} className={tab === 'urls' ? 'active' : ''} onClick={() => setTab('urls')}>
          <Icon name="link" size={18} /> {t('new.tab.urls')}
        </button>
      </div>

      {tab === 'files' ? (
        <div
          className={`dropzone ${dragging ? 'dragging' : ''}`}
          onClick={() => fileInput.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
          role="button"
          tabIndex={0}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void addFiles([...e.dataTransfer.files]);
          }}
        >
          <Icon name="upload" size={36} />
          <strong>{t('new.drop')}</strong>
          <span className="muted small">{t('new.dropHint')}</span>
          <button
            className="btn small"
            onClick={(e) => {
              e.stopPropagation();
              folderInput.current?.click();
            }}
          >
            <Icon name="folder" size={16} /> {t('new.folder')}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*,.zip,.cbz"
            multiple
            hidden
            onChange={(e) => {
              void addFiles([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
          <input
            ref={folderInput}
            type="file"
            multiple
            hidden
            {...({ webkitdirectory: '' } as Record<string, string>)}
            onChange={(e) => {
              void addFiles([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
        </div>
      ) : (
        <div className="urls">
          <label htmlFor="urls">{t('new.urlsLabel')}</label>
          <textarea
            id="urls"
            rows={5}
            placeholder="https://…"
            value={urls}
            onChange={(e) => setUrls(e.target.value)}
            spellCheck={false}
          />
          <p className="muted small">{t('new.urlsHint')}</p>
          <div className="row gap">
            <button className="btn" onClick={() => void fetchUrls()} disabled={!urls.trim() || busy !== null}>
              <Icon name="download" size={18} /> {t('new.fetch')}
            </button>
            {isNativeApp() && (
              <button
                className="btn primary"
                disabled={busy !== null}
                onClick={() => void openBrowser(urls.split(/\s+/).find((l) => /^https?:\/\//i.test(l)))}
              >
                <Icon name="globe" size={18} /> {t('browser.open')}
              </button>
            )}
          </div>
          {isNativeApp() && <p className="muted small">{t('browser.hint')}</p>}
        </div>
      )}

      {busy && (
        <p className="notice" role="status">
          {busy}
        </p>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {tab === 'urls' && !isNativeApp() && <BookmarkHelp open={blockedUrl !== null} pageUrl={blockedUrl} />}

      {missing.length > 0 && images.length > 0 && <p className="notice">{t('missing.import', { n: missing.length, total: images.length + missing.length })}</p>}

      {images.length > 0 && (
        <section className="selection">
          <div className="section-head">
            <h2>{images.length === 1 ? t('new.image') : t('new.images', { n: images.length })}</h2>
            <button
              className="chip"
              onClick={() => {
                setImages([]);
                setMissing([]);
                setLink({});
              }}
            >
              {t('new.clear')}
            </button>
          </div>
          <ul className="thumbs">
            {images.map((img, i) => (
              <Thumb
                key={`${img.name}-${i}`}
                image={img}
                label={t('new.remove')}
                onRemove={() => setImages((prev) => prev.filter((_, k) => k !== i))}
              />
            ))}
          </ul>
        </section>
      )}

      <section className="panel">
        <label className="field">
          <span>{t('new.chapterTitle')}</span>
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={t('new.titlePlaceholder')} />
        </label>
        <div className="lang-row">
          <label className="field">
            <span>{t('common.from')}</span>
            <LangSelect kind="source" value={source} onChange={setSource} />
          </label>
          <Icon name="back" className="lang-arrow" />
          <label className="field">
            <span>{t('common.to')}</span>
            <LangSelect kind="target" value={target} onChange={setTarget} />
          </label>
        </div>
        <p className="muted">
          {t('new.engine', { engine: engineLabel })} · <a href="#/settings/translation">{t('nav.settings')}</a>
        </p>
        <label className="check">
          <input type="checkbox" checked={raw} onChange={(e) => setRaw(e.target.checked)} />
          <span>
            {t('new.raw')}
            <small className="block muted">{t('new.raw.hint')}</small>
          </span>
        </label>
        <button ref={startButton} className="btn primary big wide" disabled={images.length === 0 || busy !== null} onClick={() => void start()}>
          <Icon name={raw ? 'play' : 'translate'} /> {t(raw ? 'new.startRaw' : 'new.start')}
        </button>
      </section>
    </div>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** How to import from a website that turns away automatic readers: the WebTrad bookmark. */
function BookmarkHelp({ open, pageUrl }: { open: boolean; pageUrl: string | null }) {
  const t = useT();
  const code = useMemo(() => bookmarkletCode(currentAppUrl()), []);
  const link = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(open);
  useEffect(() => {
    if (open) setExpanded(true);
  }, [open]);
  // React refuses "javascript:" links in JSX: the address is set by hand.
  useEffect(() => {
    link.current?.setAttribute('href', code);
  }, [code, expanded]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      window.prompt(t('bookmark.copyPrompt'), code);
    }
  };

  return (
    <details className="bookmark-help" open={expanded} onToggle={(e) => setExpanded((e.target as HTMLDetailsElement).open)}>
      <summary>{t('bookmark.title')}</summary>
      <p>{t('bookmark.intro')}</p>
      {pageUrl && (
        <p>
          <a className="btn small" href={pageUrl} target="_blank" rel="noreferrer">
            <Icon name="link" size={14} /> {t('bookmark.openPage', { host: hostOf(pageUrl) })}
          </a>
        </p>
      )}
      <div className="row gap">
        <a ref={link} className="btn primary small bookmarklet" onClick={(e) => e.preventDefault()} draggable>
          <Icon name="download" size={14} /> WebTrad
        </a>
        <button className="btn small" onClick={() => void copy()}>
          <Icon name={copied ? 'check' : 'copy'} size={16} /> {copied ? t('bookmark.copied') : t('bookmark.copy')}
        </button>
      </div>
      <p className="muted small">{t('bookmark.desktop')}</p>
      <ol className="small">
        <li>{t('bookmark.ios.1')}</li>
        <li>{t('bookmark.ios.2')}</li>
        <li>{t('bookmark.ios.3')}</li>
        <li>{t('bookmark.ios.4')}</li>
      </ol>
      <p className="muted small">{t('bookmark.pwa')}</p>
    </details>
  );
}

