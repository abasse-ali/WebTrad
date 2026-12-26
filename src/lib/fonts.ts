/** The font of the translations: they are laid out with its measures, so shown only once it is there. */
import { clearLayoutCache } from './layout';

let loaded = false;
let loading: Promise<void> | undefined;

/** Whether it is there: the texts then come with the first image of the reader. */
export const fontsLoaded = (): boolean => loaded;

export function fontsReady(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  loading ??= (async () => {
    try {
      await Promise.all([document.fonts.load('700 20px "Comic Neue"'), document.fonts.ready]);
    } catch {
      /* fonts are a nicety, never block on them */
    }
    clearLayoutCache();
    loaded = true;
  })();
  return loading;
}
