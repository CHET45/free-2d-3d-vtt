// The player's aim for a shared or created thing: a click on a place puts it there, on a figurine puts or throws it into
// that hand (on the floor under a figurine nobody would find it). The same button again takes the aim back: a finger has no Escape.
// Ownership and visibility are checked by the server as well. Each client says what lies under a screen point
// (`setHandPicker`, as `setPlacer` gives the placing of figurines): the 3D page its ground and figurines and the scene's
// landing rule, the 2D page its map and discs.
import type { Id, Vec3 } from '../../../shared/model.ts';
import type { ObjectOp } from '../../../shared/protocol.ts';
import type { TableHost } from '../host.ts';
import type { Table } from '../table.ts';
import { isTouch } from '../../shell/phone.ts';
import { refusalText } from '../ui/errors.ts';
import { t } from '../../../shared/i18n.ts';

export const PLAYER_HAND_MODE = 'player-object-hand';

/** What lies under a screen point: the figurine there (not asked for a move), else the floor under it. */
export interface HandPicker {
  token(x: number, y: number): Id | null;
  ground(x: number, y: number): Vec3 | null;
  /** Where the thing lands when put at `raw` (the scene's rule); the point itself without one. */
  landing?(id: Id, raw: Vec3): Vec3;
}

const pickers = new WeakMap<object, HandPicker>();
/** What each page aims now. */
const aims = new WeakMap<object, string>();

/** What the aim asks for, and how it is given up. */
function askText(how: 'place' | 'throw' | 'move', touch: boolean): string {
  if (how === 'throw') return touch ? t('Коснитесь фигурки или места, куда бросить. Передумали — ещё раз «Бросить»') : t('Укажите фигурку или место, куда бросить. Esc — отмена');
  if (how === 'place') return touch ? t('Коснитесь места или фигурки, которой отдать. Передумали — ещё раз «Переставить»') : t('Укажите место или фигурку, которой отдать. Esc — отмена');
  return touch ? t('Коснитесь места на сцене. Передумали — ещё раз «Переставить»') : t('Укажите место на сцене. Esc — отмена');
}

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
  const aim = `${how} ${id}`;
  if (ctx.input.mode() === PLAYER_HAND_MODE && aims.get(table) === aim) return ctx.input.leave(PLAYER_HAND_MODE);
  aims.set(table, aim);
  table.toast(askText(how, isTouch()));
  ctx.input.enter({
    id: PLAYER_HAND_MODE, cursor: 'crosshair',
    click(p) {
      const token = how !== 'move' ? picker.token(p.x, p.y) : null;
      const at = token === null ? picker.ground(p.x, p.y) : null;
      if (token === null && at === null) return true;
      const raw: Vec3 = at === null ? [0, 0, 0] : at;
      const landing = picker.landing?.(id, raw) ?? raw;
      // a move keeps the way it faces: turning is a right of its own
      const ry = (): number => {
        const was = store.object(id);
        return was !== undefined && was.view !== 'absent' ? was.ry : 0;
      };
      const op: ObjectOp = token !== null ? { kind: how === 'throw' ? 'throw' : 'give', id, to: token }
        : how === 'move' ? { kind: 'move', id, to: { p: landing, ry: ry() } }
        : { kind: how, id, at: landing };
      ctx.input.leave(PLAYER_HAND_MODE);
      void store.objectSet(op).then((res) => { if (!res.ok) table.toast(refusalText(res)); });
      return true;
    },
  });
}
