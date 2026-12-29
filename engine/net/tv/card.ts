// What a page for a television is before the table is there: its dress (tv.css) and the card that says why it shows no
// scene. A flat map does not load without a good link, so the card may be all there is (engine/net/scene-data.ts).

import { t } from '../../../shared/i18n.ts';
import { onTv } from '../player-key.ts';

/** The page is dressed as a television from its first moment; nothing on any other page. */
export function dressTv(): boolean {
  if (!onTv()) return false;
  document.documentElement.classList.add('tv');
  return true;
}

export interface TvCard { title: string; text: string }

export const TV_KEY_LINES = (): TvCard => ({
  title: t('Ссылка этого экрана не работает'),
  text: t`Ведущий заменил её или выключил. Откройте здесь ${`${location.host}/tv`}: на экране будет код, который ведущий впишет у себя.`,
});

/** The card over a page without a scene. */
export function showTvCard({ title, text }: TvCard): void {
  const layer = document.createElement('div');
  layer.className = 'tv-layer tv-over';
  const card = document.createElement('div');
  card.className = 'tv-card';
  card.setAttribute('role', 'alert');
  card.append(Object.assign(document.createElement('h2'), { textContent: title }), Object.assign(document.createElement('p'), { textContent: text }));
  layer.appendChild(card);
  document.body.appendChild(layer);
}
