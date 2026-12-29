// The GM's rows of a spot's menu (engine/table/ui/map-menu.ts): a figurine put there, and the players' views brought there.

import { html } from 'lit-html';
import type { Vec3 } from '../../../shared/model.ts';
import { icon } from '../../shell/icons.ts';
import type { MapMenuDeps } from '../../table/ui/map-menu.ts';
import type { Table } from '../../table/table.ts';
import { t } from '../../../shared/i18n.ts';
import { touchPage } from '../touch-page.ts';
import { choosePlace } from './place-here.ts';

export function mapRows(table: Table, o: {
  /** The console at a section. */
  open(section: string): void;
  ring(p: Vec3): () => void;
  live(): boolean;
  /** A mark that brings the players' views to it. */
  show(p: Vec3): void;
}): NonNullable<MapMenuDeps['rows']> {
  const place = (p: Vec3): void => {
    choosePlace(table, p, o.ring);
    o.open('tokens');
    // as «Поставить фигурку» of the tools: the quick NPC's name; a tablet's keyboard would cover the list
    if (!touchPage()) requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[name="npc-name"]')?.focus());
  };
  return ({ mark, floor }, close) => html`<button type="button" class="sh-row" role="menuitem" ?disabled=${floor === null}
      title=${floor === null ? t('Здесь нет пола') : t('Откроются «Фигурки»: кого выберете, тот встанет на это место')} @click=${() => {
      close();
      if (floor) place(floor);
    }}>${icon('figure')}${t('Поставить фигурку')}</button>
    <button type="button" class="sh-row" role="menuitem" ?disabled=${!o.live()} title=${t('Метка, к которой переезжают карты всех игроков')} @click=${() => {
      close();
      o.show(mark);
    }}>${icon('eye')}${t('Показать здесь игрокам')}</button>`;
}
