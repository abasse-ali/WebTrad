import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { MessageKey, Translate } from '../i18n';
import { useNearViewport } from '../hooks';
import { INTERRUPTED } from '../lib/db';
import { coatsOf, layoutBubble, piecesOf, placesOf, type BubbleLayout, type LayoutOptions } from '../lib/layout';
import { shownAt } from '../lib/seams';
import type { Box } from '../lib/text';
import type { Bubble, Page } from '../lib/types';
import { Icon } from './Icon';

const pct = (v: number, total: number) => `${(v / total) * 100}%`;

const short = (v: number) => Math.round(v * 100) / 100;

/** The lines of a text, drawn as the exported pages draw them (layout.ts, drawLayouts). */
function Lettering({ l }: { l: BubbleLayout }) {
  const id = useId();
  const { x, y, w, h } = l.area;
  const places = placesOf(l);
  // (Read from right to left, a line starts at its right.)
  const anchor = l.align === 'center' ? 'middle' : (l.align === 'left') === l.rtl ? 'end' : 'start';
  return (
    <g
      transform={`translate(${short(x + w / 2)} ${short(y + h / 2)})${l.rotation ? ` rotate(${short(l.rotation)})` : ''}`}
      fontFamily={l.family}
      fontWeight={l.weight}
      fontSize={l.fontSize}
      textAnchor={anchor}
      direction={l.rtl ? 'rtl' : undefined}
      strokeLinejoin="round"
      wordSpacing={l.apart ? short(l.apart * l.fontSize) : undefined}
    >
      {/* What a finger touches. */}
      <rect className="tb-touch" x={-w / 2} y={-h / 2} width={w} height={h} />
      {l.fade && (
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={-l.fontSize * l.cap} y2="0">
          <stop offset="0" stopColor={l.fade[0]} />
          <stop offset="1" stopColor={l.fade[1]} />
        </linearGradient>
      )}
      {coatsOf(l).map((coat, k) => {
        const color = coat.fade ? `url(#${id})` : coat.color;
        return (
          <g key={k} fill={coat.filled ? color : 'none'} stroke={coat.width > 0 ? color : undefined} strokeWidth={coat.width > 0 ? short(coat.width) : undefined} opacity={coat.alpha}>
            {l.lines.map((line, i) => (
              <text key={i} transform={`matrix(${l.stretch} 0 ${-l.slant} 1 ${short(places[i].x + coat.x)} ${short(places[i].y + coat.y)})`}>
                {piecesOf(line).map((piece, j) => (j === 0 ? piece : <tspan key={j} dx={short(-l.thin * l.fontSize)}>{piece}</tspan>))}
              </text>
            ))}
          </g>
        );
      })}
    </g>
  );
}

function TranslatedLayer({
  page,
  bubbles,
  tint,
  opts,
  selectedId,
  onSelect,
}: {
  page: Page;
  bubbles: Bubble[];
  /** The colours of the page: over its erased places too, under its texts. */
  tint: ReactNode;
  opts: LayoutOptions;
  selectedId?: string;
  onSelect?: (bubbleId: string) => void;
}) {
  const W = page.width;
  const H = page.height;
  const cq = (v: number) => `${(v / W) * 100}cqw`;
  const laid = bubbles.flatMap((b) => {
    const l = layoutBubble(b, page, opts);
    return l ? [{ id: b.id, l }] : [];
  });
  const touched = (id: string) =>
    onSelect &&
    ((e: { stopPropagation(): void }) => {
      e.stopPropagation();
      onSelect(id);
    });
  return (
    <div className="tb-layer">
      {laid.map(({ id, l }) => (
        <div key={id} className={`tb ${selectedId === id ? 'selected' : ''}`} onClick={touched(id)}>
          <div
            className="tb-erase"
            style={{
              left: pct(l.erase.x, W),
              top: pct(l.erase.y, H),
              width: pct(l.erase.w, W),
              height: pct(l.erase.h, H),
              background: l.patch ? `center / 100% 100% no-repeat url("${l.patch}")` : l.fill,
              borderRadius: cq(l.radius),
              transform: l.eraseRotation ? `rotate(${l.eraseRotation}deg)` : undefined,
              boxShadow: l.eraseRotation || l.softErase ? `0 0 ${cq(l.fontSize * 0.5)} ${cq(l.fontSize * 0.2)} ${l.fill}` : undefined,
            }}
          />
          {l.bubbleOutline && (
            <svg className="tb-grown" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
              <polygon
                points={l.bubbleOutline.points.join(' ')}
                fill={l.fill}
                stroke={l.bubbleOutline.rim}
                strokeWidth={l.bubbleOutline.width}
                strokeLinejoin="round"
              />
            </svg>
          )}
        </div>
      ))}
      {tint}
      {/* Every text over every erased place: two texts close to each other are not hidden by the other's. */}
      <svg className="tb-texts" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {laid.map(({ id, l }) => (
          <g key={id} data-text={id} onClick={touched(id)}>
            <Lettering l={l} />
          </g>
        ))}
      </svg>
    </div>
  );
}

type Drag =
  | { kind: 'move' | 'resize'; id: string; x0: number; y0: number; orig: Box; moved: boolean }
  | { kind: 'draw'; x0: number; y0: number };

function EditLayer({
  page,
  bubbles,
  drawing,
  busyIds,
  selectedId,
  onSelect,
  onGeometry,
  onCreate,
}: {
  page: Page;
  bubbles: Bubble[];
  drawing: boolean;
  busyIds: string[];
  selectedId?: string;
  onSelect: (bubbleId: string) => void;
  onGeometry: (bubbleId: string, box: Box, resized: boolean) => void;
  onCreate: (box: Box) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<{ id: string | null; box: Box } | null>(null);

  const toImage = (e: { clientX: number; clientY: number }) => {
    const r = layer.current!.getBoundingClientRect();
    return {
      x: Math.min(page.width, Math.max(0, ((e.clientX - r.left) / r.width) * page.width)),
      y: Math.min(page.height, Math.max(0, ((e.clientY - r.top) / r.height) * page.height)),
    };
  };

  const startBox = (e: ReactPointerEvent, b: Bubble, kind: 'move' | 'resize') => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toImage(e);
    drag.current = { kind, id: b.id, x0: p.x, y0: p.y, orig: shownAt(b), moved: false };
  };

  const onLayerDown = (e: ReactPointerEvent) => {
    if (!drawing) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toImage(e);
    drag.current = { kind: 'draw', x0: p.x, y0: p.y };
    setPreview({ id: null, box: { x: p.x, y: p.y, w: 0, h: 0 } });
  };

  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toImage(e);
    if (d.kind === 'draw') {
      setPreview({
        id: null,
        box: { x: Math.min(d.x0, p.x), y: Math.min(d.y0, p.y), w: Math.abs(p.x - d.x0), h: Math.abs(p.y - d.y0) },
      });
      return;
    }
    const dx = p.x - d.x0;
    const dy = p.y - d.y0;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    const box =
      d.kind === 'move'
        ? { ...d.orig, x: d.orig.x + dx, y: d.orig.y + dy }
        : { ...d.orig, w: Math.max(12, d.orig.w + dx), h: Math.max(12, d.orig.h + dy) };
    setPreview({ id: d.id, box });
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'draw') {
      if (preview && preview.box.w > 10 && preview.box.h > 10) onCreate(preview.box);
    } else if (!d.moved) {
      onSelect(d.id);
    } else if (preview?.id === d.id) {
      onGeometry(d.id, preview.box, d.kind === 'resize');
    }
    setPreview(null);
  };

  return (
    <div
      ref={layer}
      className={`edit-layer ${drawing ? 'drawing' : ''}`}
      onPointerDown={onLayerDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => {
        drag.current = null;
        setPreview(null);
      }}
    >
      {bubbles.map((b, i) => {
        const box = preview?.id === b.id ? preview.box : shownAt(b);
        return (
          <div
            key={b.id}
            className={`eb ${selectedId === b.id ? 'selected' : ''} ${busyIds.includes(b.id) ? 'busy' : ''} ${
              b.hidden ? 'muted' : ''
            }`}
            style={{ left: pct(box.x, page.width), top: pct(box.y, page.height), width: pct(box.w, page.width), height: pct(box.h, page.height) }}
            onPointerDown={(e) => startBox(e, b, 'move')}
            onPointerMove={onMove}
            onPointerUp={onUp}
          >
            <span className="eb-num">{i + 1}</span>
            <span className="eb-handle" onPointerDown={(e) => startBox(e, b, 'resize')} onPointerMove={onMove} onPointerUp={onUp} />
          </div>
        );
      })}
      {preview && preview.id === null && (
        <div
          className="eb drawing"
          style={{
            left: pct(preview.box.x, page.width),
            top: pct(preview.box.y, page.height),
            width: pct(preview.box.w, page.width),
            height: pct(preview.box.h, page.height),
          }}
        />
      )}
    </div>
  );
}

export interface PageViewProps {
  page: Page;
  /** The address of its image; undefined as long as it is not read. */
  url: string | undefined;
  /** On screen when the chapter opens. */
  first: boolean;
  showTranslation: boolean;
  /** Its colours are shown, when it is in black and white (colour.ts). */
  colour: boolean;
  interactive: boolean;
  editing: boolean;
  drawing: boolean;
  opts: LayoutOptions;
  fontsOk: boolean;
  draft: Bubble | null;
  selectedId?: string;
  busyIds: string[];
  t: Translate;
  onSelect: (pageId: string, bubbleId: string) => void;
  onGeometry: (pageId: string, bubbleId: string, box: Box, resized: boolean) => void;
  onCreate: (pageId: string, box: Box) => void;
  onRetry: (pageId: string) => void;
  /** Tap on the page itself, outside any bubble. */
  onTap?: () => void;
}

const STATUS_KEY: Record<string, MessageKey> = {
  pending: 'reader.page.pending',
  ocr: 'reader.page.ocr',
  translating: 'reader.page.translating',
  error: 'reader.page.error',
};

const NO_BUBBLES: Bubble[] = [];

function PageViewImpl(props: PageViewProps) {
  const { page, url, first, showTranslation, colour, interactive, editing, drawing, opts, fontsOk, draft, selectedId, busyIds, t } = props;
  const [ref, near] = useNearViewport<HTMLDivElement>(first);
  const image = useRef<HTMLImageElement>(null);
  // Decoded as soon as it comes near: left to the moment it is on screen, it came late.
  useEffect(() => {
    if (near && url) image.current?.decode().catch(() => undefined);
  }, [near, url]);
  const bubbles = draft ? page.bubbles.map((b) => (b.id === draft.id ? draft : b)) : page.bubbles;
  const working = page.status === 'ocr' || page.status === 'translating';
  const layer = colour ? page.tint?.layer : undefined;
  // Colours that come to a page already shown come softly.
  const plain = useRef(false);
  useEffect(() => {
    if (!near || !url) plain.current = false;
    else if (!layer) plain.current = true;
  });
  // In colour a page comes whole: its drawing for an instant, then its colours, it blinked.
  const there = useRef(false);
  useLayoutEffect(() => {
    const before = there.current;
    there.current = near && Boolean(url);
    if (before || !there.current || !layer || first) return;
    const box = ref.current!;
    const show = () => box.removeAttribute('data-wait');
    box.setAttribute('data-wait', '');
    const late = setTimeout(show, 500);
    void Promise.allSettled([...box.querySelectorAll('img')].map((i) => i.decode())).then(show);
    return () => {
      clearTimeout(late);
      show();
    };
  }, [near, url, layer, first, ref]);
  const lettered = showTranslation && fontsOk;
  return (
    <div
      ref={ref}
      className={`page ${layer ? 'tinted' : ''}`}
      // The reading position is tracked on the interactive column only (compare mode shows two).
      id={interactive ? `page-${page.index}` : undefined}
      data-page={page.index}
      style={{ aspectRatio: `${page.width} / ${page.height}` }}
      onClick={interactive && !editing ? props.onTap : undefined}
    >
      {near && url && (
        <>
          <img ref={image} src={url} alt="" width={page.width} height={page.height} decoding={first ? 'sync' : 'async'} draggable={false} />
          {(lettered || layer) && (
            <TranslatedLayer
              page={page}
              bubbles={lettered ? bubbles : NO_BUBBLES}
              tint={layer && <img className={plain.current ? 'tint late' : 'tint'} src={layer} alt="" decoding="sync" draggable={false} />}
              opts={opts}
              selectedId={selectedId}
              onSelect={interactive && !editing ? (id) => props.onSelect(page.id, id) : undefined}
            />
          )}
          {interactive && editing && (
            <EditLayer
              page={page}
              bubbles={bubbles}
              drawing={drawing}
              busyIds={busyIds}
              selectedId={selectedId}
              onSelect={(id) => props.onSelect(page.id, id)}
              onGeometry={(id, box, resized) => props.onGeometry(page.id, id, box, resized)}
              onCreate={(box) => props.onCreate(page.id, box)}
            />
          )}
          {interactive && page.status !== 'done' && (
            <div className={`page-chip ${page.status}`} onClick={(e) => e.stopPropagation()}>
              {working && <span className="spinner" aria-hidden="true" />}
              <span>{t(STATUS_KEY[page.status])}</span>
              {page.status === 'error' && (
                <>
                  {page.error && (
                    <small title={page.error}>
                      {page.error === INTERRUPTED ? t('reader.page.interrupted') : page.error.slice(0, 120)}
                    </small>
                  )}
                  <button className="btn small" onClick={() => props.onRetry(page.id)}>
                    <Icon name="refresh" size={14} /> {t('reader.page.retry')}
                  </button>
                </>
              )}
            </div>
          )}
          {interactive && editing && page.status === 'done' && page.bubbles.length === 0 && (
            <div className="page-chip">
              <span>{t('reader.page.noText')}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export const PageView = memo(PageViewImpl, (a, b) => {
  return (
    a.page.id === b.page.id &&
    a.page.rev === b.page.rev &&
    a.page.status === b.page.status &&
    a.url === b.url &&
    a.showTranslation === b.showTranslation &&
    a.colour === b.colour &&
    a.interactive === b.interactive &&
    a.editing === b.editing &&
    a.drawing === b.drawing &&
    a.fontsOk === b.fontsOk &&
    a.draft === b.draft &&
    a.selectedId === b.selectedId &&
    a.busyIds.join() === b.busyIds.join() &&
    a.opts.font === b.opts.font &&
    a.opts.letterCase === b.opts.letterCase &&
    a.opts.target === b.opts.target &&
    a.opts.faces === b.opts.faces &&
    a.t === b.t
  );
});
