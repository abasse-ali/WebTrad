import { coverUrl } from '../lib/covers';

/** The picture of a manga, or the first letter of its name. `far`: well below what is on screen. */
export function Cover({ src, name, far }: { src?: string; name: string; far?: boolean }) {
  // On screen, it comes with the screen itself: never a moment after.
  if (src) return <img src={coverUrl(src)} alt="" decoding={far ? 'async' : 'sync'} loading={far ? 'lazy' : undefined} />;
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
