// The player's aim for a shared or created thing: a click on a place puts it there, on a figurine throws it into that
// hand. Ownership and visibility are checked by the server as well. Each client says what lies under a screen point
// (`setHandPicker`, as `setPlacer` gives the placing of figurines): the 3D page its ground and figurines and the scene's
// landing rule, the 2D page its map and discs.
import type { Id, Vec3 } from '../../../shared/model.ts';
import type { ObjectOp } from '../../../shared/protocol.ts';
import type { TableHost } from '../host.ts';
import type { Table } from '../table.ts';
import { refusalText } from '../ui/errors.ts';
import { t } from '../../../shared/i18n.ts';

export const PLAYER_HAND_MODE = 'player-object-hand';

/** What lies under a screen point: the figurine there (asked only for a throw), else the floor under it. */
export interface HandPicker {
  token(x: number, y: number): Id | null;
  ground(x: number, y: number): Vec3 | null;
  /** Where the thing lands when put at `raw` (the scene's rule); the point itself without one. */
  landing?(id: Id, raw: Vec3): Vec3;
}

const pickers = new WeakMap<object, HandPicker>();

/** The page's picker for the player's hand; until it is set the buttons that aim do nothing but say so. */
export function setHandPicker<C extends TableHost>(table: Table<C>, picker: HandPicker | null): void {
  if (picker) pickers.set(table, picker);
  else pickers.delete(table);
}

/** `move`: a thing that is not taken in hand goes there by a timed move, which takes what stands on it along. */
export function startPlayerHand<C extends TableHost>(table: Table<C>, id: Id, how: 'place' | 'throw' | 'move'): void {
  const { ctx, store } = table;
  const picker = pickers.get(table);
  if (!picker) {
    table.toast(t('На этой странице вещь не переставить'));
    return;
  }
  table.toast(how === 'throw' ? t('Укажите фигурку или место, куда бросить. Esc — отмена') : t('Укажите место на сцене. Esc — отмена'));
  ctx.input.enter({
    id: PLAYER_HAND_MODE, cursor: 'crosshair',
    click(p) {
      const token = how === 'throw' ? picker.token(p.x, p.y) : null;
      const at = token === null ? picker.ground(p.x, p.y) : null;
      if (token === null && at === null) return true;
      const raw: Vec3 = at === null ? [0, 0, 0] : at;
      const landing = picker.landing?.(id, raw) ?? raw;
      // a move keeps the way it faces: turning is a right of its own
      const ry = (): number => {
        const was = store.object(id);
        return was !== undefined && was.view !== 'absent' ? was.ry : 0;
      };
      const op: ObjectOp = token !== null ? { kind: 'throw', id, to: token }
        : how === 'move' ? { kind: 'move', id, to: { p: landing, ry: ry() } }
        : { kind: how, id, at: landing };
      ctx.input.leave(PLAYER_HAND_MODE);
      void store.objectSet(op).then((res) => { if (!res.ok) table.toast(refusalText(res)); });
      return true;
    },
  });
}
