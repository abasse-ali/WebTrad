import { useEffect, useRef, type ReactNode } from 'react';
import { useT } from '../i18n';
import { useTries, type Colours } from '../lib/colour';
import { pageUrl } from '../lib/pageurls';
import { PALETTES } from '../lib/tintpalettes';
import type { Page } from '../lib/types';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

/** The palettes a series can be read in, each shown on the page being read, which stays in sight and changes with them. */
export function PaletteSheet({ colours, pages, current, title, onClose }: { colours: Colours; pages: Page[]; current: number; title: string; onClose: () => void }) {
  const t = useT();
  const seen = useTries(pages, current, title);
  const strip = useRef<HTMLDivElement>(null);
  // The one the series has is in sight from the start.
  useEffect(() => {
    const row = strip.current!;
    const on = row.querySelector<HTMLElement>('[aria-checked="true"]');
    if (on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, []);
  const page = pages[current];
  const card = (name: string, on: boolean, choose: () => void, picture: ReactNode) => (
    <button key={name} type="button" className="palette" role="radio" aria-checked={on} onClick={choose}>
      <span className="palette-page">{picture}</span>
      <span className="palette-name">{name}</span>
    </button>
  );
  return (
    <Sheet title={t('reader.palette.title')} subtitle={t('reader.palette.hint')} onClose={onClose} className="palette-sheet" modal={false}>
      <div className="palettes" role="radiogroup" aria-label={t('reader.palette.title')} ref={strip}>
        {card(t('palette.none'), !colours.on, () => colours.set(false), page && !page.hollow && <img src={pageUrl(page)} alt="" draggable={false} />)}
        {PALETTES.map(({ name }) =>
          card(t(`palette.${name}`), colours.on && colours.palette === name, () => colours.choose(name), seen[name] && <img src={seen[name]} alt="" draggable={false} />),
        )}
      </div>
      <button type="button" className="btn" onClick={colours.others} disabled={!colours.on}>
        <Icon name="shuffle" size={18} /> {t('reader.palette.mix')}
      </button>
    </Sheet>
  );
}
