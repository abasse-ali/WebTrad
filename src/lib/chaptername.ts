/** What a chapter is called next to the name of its series: "Chapitre 12", or "Volume 3" for a whole volume. */
import type { Translate } from '../i18n';
import { seriesOf } from './series';

/** The title itself when it has no number. */
export function chapterName(t: Translate, title: string): string {
  const { number, volume } = seriesOf(title);
  return number === null ? title : numberName(t, number, volume);
}

export const numberName = (t: Translate, number: number, volume?: boolean): string => t(volume ? 'library.series.volume' : 'library.series.chapter', { number });
