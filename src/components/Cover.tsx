import type { CSSProperties } from 'react';

/** The colours of a manga without a picture: always the same for a name. */
export function hueOf(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/** The picture of a manga, or its first letter on colours of its own. */
export function Cover({ src, name, lazy }: { src?: string; name: string; lazy?: boolean }) {
  if (src) return <img src={src} alt="" loading={lazy ? 'lazy' : undefined} />;
  return (
    <span className="cover-blank" style={{ '--hue': hueOf(name) } as CSSProperties} aria-hidden="true">
      {[...name.trim()][0]?.toLocaleUpperCase() ?? '?'}
    </span>
  );
}

/** The colours of a cover, spread behind the top of a screen. */
export function CoverGlow({ src }: { src?: string }) {
  if (!src) return null;
  return (
    <div className="cover-glow" aria-hidden="true">
      <img src={src} alt="" />
    </div>
  );
}
