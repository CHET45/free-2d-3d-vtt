// The GM's part of the floors of a 2D map, on the flat page and the raised one: beside each floor over the lowest the switch that shows it to every player at
// once (request `floor:show`), and in the figurine's menu the rows that send it, or the whole group it is of, to another
// floor. What a figurine holds goes with it, as with any move of its own.

import { html } from 'lit-html';
import type { Floors } from '../floors/core.ts';
import type { FloorSwitcher } from '../floors/switcher.ts';
import { icon } from '../shell/icons.ts';
import type { Table, TableSlots } from '../table/table.ts';
import { errorText } from '../table/ui/errors.ts';
import type { Map2d } from '../../shared/map2d.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import { cellsOf, freeSpot } from '../../shared/map-cells.ts';
import { t } from '../../shared/i18n.ts';

/** What the page has of the map. */
export interface FloorsHost {
  floors: Floors;
  buttons: Pick<FloorSwitcher, 'setOpener'>;
  map: Pick<Map2d, 'grid' | 'floors'>;
  size: { w: number; h: number };
  /** The view goes to a spot of the floor on the screen. */
  look(p: Vec3): void;
}

/** Once per page, after the group: its menu gets the rows too. */
export function mountGmFloors(table: Pick<Table, 'store' | 'slots' | 'toast'>, { floors, buttons, map, size, look }: FloorsHost, group: { ids(): Id[] }): () => void {
  const { store } = table;

  buttons.setOpener({
    label: (name) => t`Показать этаж «${name}» всем игрокам`,
    title: (open) => (open
      ? t('Этот этаж есть в списке у всех игроков. Щёлкните, чтобы его снова видели только те, чей персонаж там был')
      : t('Игрок узнаёт об этаже, когда там побывал его персонаж. Щёлкните, чтобы этаж появился в списке у всех сейчас')),
    press(id, on) {
      void store.wire.request('floor:show', { id, on }).then((r) => {
        if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
      });
    },
  });

  /** To the floor's own entry where it has one, else over (or under) the spot it stands on; off the figurines there. On its floor, as by the stairs. */
  function send(ids: readonly Id[], i: number): void {
    const floor = floors.list()[i];
    if (floor === undefined) return;
    const { grid, floors: over = [] } = map;
    const entry = over.find((f) => f.id === floor.id)?.entry;
    const cellsFor = (id: Id): number => cellsOf(store.charOf(id)?.look.scale);
    const taken = store.tokens().filter((k) => floors.of(k.p[1]) === i && !ids.includes(k.id)).map((k) => ({ x: k.p[0], z: k.p[2], cells: cellsFor(k.id) }));
    let first: [number, number] | null = null;
    const going = ids.flatMap((id) => {
      const k = store.token(id);
      return k && floors.of(k.p[1]) !== i ? [k] : [];
    });
    // the whole press is one step of Ctrl+Z; the height leaves first, or the players see the figurine high over its new floor
    store.asStep(() => {
      const high = going.filter((k) => k.height);
      for (const { id } of high) store.patchToken(id, { height: 0 });
      if (high.length > 0) store.sendNow(false);
      for (const { id, p, ry } of going) {
        const cells = cellsFor(id);
        const [x, z] = freeSpot(entry?.[0] ?? p[0], entry?.[1] ?? p[2], grid, cells, size.w, size.h, (px, pz) =>
          taken.every((o) => Math.max(Math.abs(o.x - px), Math.abs(o.z - pz)) > ((o.cells + cells) / 2) * grid.step - 0.01));
        taken.push({ x, z, cells });
        first ??= [x, z];
        store.drop(id, [x, floor.y, z], ry);
      }
    });
    if (first === null) return;
    floors.show(i);
    look([first[0], floor.y, first[1]]);
  }

  const rest: TableSlots['figurineRows'] = table.slots.figurineRows;
  table.slots.figurineRows = (id, menu) => {
    const own = rest?.(id, menu) ?? html``;
    const all = floors.list();
    const token = store.token(id);
    if (all.length < 2 || !token) return own;
    const many = group.ids();
    const ids = many.length > 1 && many.includes(id) ? many : [id];
    const at = floors.of(token.p[1]);
    return html`${all.map((f, i) => (i === at ? '' : html`<button type="button" class="sh-row" role="menuitem" ?disabled=${store.phase() !== 'ready'} @click=${() => {
      menu.close();
      send(ids, i);
    }}>${icon('stairs')}${t`На этаж «${f.name || t`Этаж ${i + 1}`}»`}</button>`))}${own}`;
  };
  return () => {
    if (rest) table.slots.figurineRows = rest;
  };
}
