/** The picture of a manga, or the first letter of its name. */
export function Cover({ src, name, lazy }: { src?: string; name: string; lazy?: boolean }) {
  if (src) return <img src={src} alt="" loading={lazy ? 'lazy' : undefined} />;
  return (
    <span className="cover-blank" aria-hidden="true">
      {initial(name)}
    </span>
  );
}

/** A character's label shown as a name: a description of theirs too starts with a capital ("Homme masqué"). */
export function asName(label: string): string {
  return label.replace(/^\p{L}/u, (c) => c.toLocaleUpperCase());
}

/** The first letter of a name, in capitals. */
export function initial(name: string): string {
  return [...name.trim()][0]?.toLocaleUpperCase() ?? '?';
}
