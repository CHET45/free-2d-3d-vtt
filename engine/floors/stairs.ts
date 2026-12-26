// «Подняться» and «Спуститься»: while a figurine stands by stairs of a 2D map (a place with the other end,
// shared/map2d.ts `MapPlace.to`), a button over the panel of figurines sends it to the floor they lead to; the flat page
// and the raised one alike. A player's own figurine, the GM's selected one. Whether it may the server says (`stairs:go`).

import './stairs.css';
import { html, nothing, render } from 'lit-html';
import { STAIRS_REACH, stairsWay } from '../../shared/map2d.ts';
import type { MapPlace, Stairs } from '../../shared/map2d.ts';
import type { Vec3 } from '../../shared/model.ts';
import type { TokenView } from '../../shared/view.ts';
import { t } from '../../shared/i18n.ts';
import { icon } from '../shell/icons.ts';
import type { Table } from '../table/table.ts';
import { refusalText } from '../table/ui/errors.ts';
import type { Floors } from './core.ts';
import { ownFigurine } from './follow.ts';

/** Stairs side by side get a button each, never more than this. */
const MOST = 3;

export interface StairsHost {
  floors: Floors;
  /** What the viewer does not see now: a wall may be between, and behind it he is not told of stairs. */
  hidden?(x: number, z: number, floor: string | null): boolean;
  /** The view goes to a spot of the floor on the screen. */
  look(p: Vec3): void;
}

/** Once per page. `changed`: runs its argument whenever `hidden` may answer otherwise. */
export function mountStairs(table: Pick<Table, 'store' | 'role' | 'ctx'>, { floors, hidden, look }: StairsHost, changed: ReadonlyArray<(fn: () => void) => unknown> = []): void {
  const { store, ctx } = table;
  const gm = table.role === 'gm';
  const el = document.createElement('div');
  el.className = 'stairs sh-pass sh-wait';
  ctx.ui.shell.hud.above.prepend(el);
  let busy = false;
  let shown = '';

  const figurine = (): TokenView | undefined => {
    if (!gm) return ownFigurine(store);
    const id = store.selection();
    return id === null ? undefined : store.token(id);
  };
  /** The nearest first. */
  const near = (token: TokenView): Array<{ place: MapPlace; way: Stairs }> => {
    const { id: floor, y, places } = floors.now();
    const [x, , z] = token.p;
    if (!floors.here(token.p[1])) return [];
    return places.flatMap((place) => {
      const way = place.stairs ?? (place.to && stairsWay(place.to, y, floors.list()));
      const far = Math.hypot(place.at[0] - x, place.at[1] - z);
      return way === undefined || far > STAIRS_REACH || hidden?.(...place.at, floor) === true ? [] : [{ place, way, far }];
    }).sort((a, b) => a.far - b.far).slice(0, MOST);
  };

  function go(token: TokenView, place: MapPlace): void {
    if (busy) return;
    busy = true;
    void store.wire.request<{ p: Vec3 }>('stairs:go', { place: place.id, token: token.id }).then((r) => {
      busy = false;
      if (!r.ok) ctx.ui.flashHint(refusalText(r));
      else if (gm) {
        // a player's screen follows his figurine by itself (follow.ts)
        floors.show(floors.of(r.p[1]));
        look(r.p);
      }
    });
  }

  const paint = (): void => {
    const token = store.phase() === 'ready' ? figurine() : undefined;
    const rows = token ? near(token) : [];
    const key = JSON.stringify([token?.id, rows.map((r) => [r.place.id, r.place.name, r.way])]);
    if (key === shown) return;
    shown = key;
    render(token === undefined || rows.length === 0 ? nothing : html`${rows.map(({ place, way }) => html`<button type="button" class="stairs-go sh-glass" @click=${() => go(token, place)}>
      ${icon('stairs')}<b>${way === 'up' ? t('Подняться') : t('Спуститься')}</b><span>${place.name}</span></button>`)}`, el);
  };
  store.on(['phase', 'tokens', 'moves', 'chars', 'selection'], paint);
  floors.onChange(paint);
  for (const on of changed) on(paint);
  paint();
}
