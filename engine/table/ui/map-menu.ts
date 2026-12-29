// The menu of a spot of the map: a right click where no figurine stands (the token layer of either client tells of it
// through `slots.mapMenu`), or a finger held there. «Метка» for everybody, for the player whose figurine is not on the
// scene «Поставить сюда», for the GM the rows his page gives. Nothing here that has no button of its own elsewhere.

import { html, nothing } from 'lit-html';
import type { Vec3 } from '../../../shared/model.ts';
import type { CharView } from '../../../shared/view.ts';
import { icon } from '../../shell/icons.ts';
import type { MarkSwitch } from '../../net/mark-switch.ts';
import type { Table } from '../table.ts';
import { pointAnchor } from './at-point.ts';
import { enterBlock } from './parts.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

export interface MapMenuDeps {
  /** The mark tool of the page: where a point of the screen falls, and the mark there. */
  mark: Pick<MarkSwitch, 'pick' | 'put' | 'allowed'>;
  /** The floor under a point of the screen, where a figurine may stand; null: none there. */
  floor(x: number, y: number): Vec3 | null;
  /** GM: more rows; `close` shuts the menu. */
  rows?(spot: { mark: Vec3; floor: Vec3 | null }, close: () => void): Tpl;
  /**
   * The player's page: where a figurine of this character stands when it is asked for at `p`, clear of the others; null:
   * not there, or the server puts everybody by the entrance.
   */
  land?(char: CharView, p: Vec3): Vec3 | null;
}

export function mountMapMenu(table: Table, deps: MapMenuDeps): () => void {
  const { ctx, store, slots } = table;
  const { shell } = ctx.ui;
  const point = pointAnchor(ctx.ui.hud);
  const close = (): void => shell.pop.close();

  /** «Поставить сюда» of each character of this player that has no figurine on the scene. */
  const enters = (floor: Vec3 | null): Tpl => {
    const out = floor === null || !deps.land ? [] : store.myChars().flatMap((c) => {
      const at = store.canEnter(c.id) && enterBlock(table, c.id) === null ? deps.land!(c, floor) : null;
      return at === null ? [] : [{ c, at }];
    });
    return html`${out.map(({ c, at }) => html`<button type="button" class="sh-row" role="menuitem" @click=${() => {
      close();
      void table.enterScene(c.id, at);
    }}>${icon('figure')}${out.length > 1 ? t`Поставить сюда: ${c.name}` : t('Поставить сюда')}</button>`)}`;
  };

  const open = (x: number, y: number): boolean => {
    // the clean scene shows nothing over the scene
    if (shell.clean() || store.phase() !== 'ready') return false;
    const mark = deps.mark.pick(x, y);
    if (mark === null) return false;
    const floor = deps.floor(x, y);
    shell.pop.open(point.put(x, y), () => html`<h6>${t('МЕСТО НА КАРТЕ')}</h6>
      ${enters(floor)}
      ${deps.rows?.({ mark, floor }, close) ?? nothing}
      <button type="button" class="sh-row" role="menuitem" title=${t('Alt + щелчок ставит её сразу')} ?disabled=${!deps.mark.allowed()} @click=${() => {
        close();
        deps.mark.put(mark);
      }}>${icon('pin')}${t('Метка')}</button>`, { label: t('Место на карте') });
    return true;
  };

  slots.mapMenu = open;
  // after every figurine, thing and door that a held finger may mean; one that began a drag holds what it will lead
  const off = ctx.input.layer({ hold: (p) => !ctx.input.dragging() && open(p.x, p.y) }, -100);
  return () => {
    off();
    if (slots.mapMenu === open) delete slots.mapMenu;
  };
}
