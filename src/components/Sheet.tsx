import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { useT } from '../i18n';
import { Icon } from './Icon';

/** The sheets open, one over the other: Escape closes the last one only. */
const open: object[] = [];

/** Pulled down this far (or thrown, in pixels per millisecond), a sheet closes. */
const PULL = 110;
const THROW = 0.55;

/**
 * What opens over a screen: a sheet sliding up from the bottom, a card in the
 * middle on wide screens. Closed by its cross, a tap outside, Escape, or by
 * pulling its head down.
 */
export function Sheet({
  title,
  subtitle,
  onClose,
  actions,
  className = '',
  modal = true,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  /** The buttons it ends with, always in sight. */
  actions?: ReactNode;
  className?: string;
  /** False: nothing is dimmed, and the page behind can still be scrolled and touched. */
  modal?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const card = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const me = {};
    open.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open[open.length - 1] === me) close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      open.splice(open.indexOf(me), 1);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!modal) return;
    // The page behind does not scroll under the finger.
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
    };
  }, [modal]);

  const pull = useRef<{ y: number; at: number } | null>(null);
  const move = (y: number, settle = false) => {
    const el = card.current;
    if (!el) return;
    el.style.animation = 'none';
    el.style.transition = settle ? 'transform 0.35s var(--slide)' : 'none';
    el.style.transform = y > 0 ? `translateY(${y}px)` : '';
  };
  const onDown = (e: PointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest('button, a')) return;
    pull.current = { y: e.clientY, at: e.timeStamp };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (pull.current) move(e.clientY - pull.current.y);
  };
  const onUp = (e: PointerEvent) => {
    const from = pull.current;
    pull.current = null;
    if (!from) return;
    const y = e.clientY - from.y;
    if (y > PULL || (y > 24 && y / Math.max(1, e.timeStamp - from.at) > THROW)) close.current();
    else move(0, true);
  };

  const sheet = (
    <div className={`sheet-card ${className}`} role="dialog" aria-modal={modal} aria-label={title} ref={card}>
      <header
        className="sheet-head"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => {
          pull.current = null;
          move(0, true);
        }}
      >
        <div>
          <h2>{title}</h2>
          {subtitle && <p className="muted">{subtitle}</p>}
        </div>
        <button type="button" className="round-btn" onClick={onClose} aria-label={t('common.close')}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="sheet-body">{children}</div>
      {actions && <footer className="sheet-actions">{actions}</footer>}
    </div>
  );
  if (!modal) return sheet;
  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && close.current()}>
      {sheet}
    </div>
  );
}

/** The actions on something, in a sheet. */
export function ActionSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet title={title} onClose={onClose} className="action-card">
      <div className="action-list">{children}</div>
    </Sheet>
  );
}
