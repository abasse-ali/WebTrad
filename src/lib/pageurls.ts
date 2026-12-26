/** The addresses of the images of the pages, for the reader: made once each, and given back with the chapter. */
import type { Page } from './types';

const urls = new Map<string, Map<string, string>>();

/** The address of the image of a page; undefined as long as it is not read. */
export function pageUrl({ id, chapterId, blob, hollow }: Page): string | undefined {
  if (hollow) return undefined;
  let ofChapter = urls.get(chapterId);
  if (!ofChapter) urls.set(chapterId, (ofChapter = new Map()));
  let url = ofChapter.get(id);
  if (!url) ofChapter.set(id, (url = URL.createObjectURL(blob)));
  return url;
}

export function forgetPageUrls(chapterId: string): void {
  urls.get(chapterId)?.forEach((url) => URL.revokeObjectURL(url));
  urls.delete(chapterId);
}
