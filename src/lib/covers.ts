/**
 * The covers are kept as text in the records of the chapters. Shown as such,
 * each place they appear in decoded them again, and they came a moment after
 * the screen: each is made once into a file held in memory, that every
 * screen shows at once.
 */
const urls = new Map<string, string>();

/** The address to show an image kept as text. */
export function coverUrl(src: string | undefined): string | undefined {
  if (!src?.startsWith('data:')) return src;
  let url = urls.get(src);
  if (!url) {
    const comma = src.indexOf(',');
    const type = src.slice(5, comma).split(';')[0];
    try {
      const text = atob(src.slice(comma + 1));
      const bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
      url = URL.createObjectURL(new Blob([bytes], { type }));
    } catch {
      url = src;
    }
    urls.set(src, url);
  }
  return url;
}
