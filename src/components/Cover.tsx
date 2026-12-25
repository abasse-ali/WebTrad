/** The picture of a manga, or the first letter of its name. */
export function Cover({ src, name, lazy }: { src?: string; name: string; lazy?: boolean }) {
  if (src) return <img src={src} alt="" loading={lazy ? 'lazy' : undefined} />;
  return (
    <span className="cover-blank" aria-hidden="true">
      {initial(name)}
    </span>
  );
}

/** The first letter of a name, in capitals. */
export function initial(name: string): string {
  return [...name.trim()][0]?.toLocaleUpperCase() ?? '?';
}
