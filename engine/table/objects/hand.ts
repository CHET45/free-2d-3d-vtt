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
import { APART, feetOf, feetSpots, freeSpot, reaches, reachOf } from '../../../shared/objects/feet.ts';
import { t } from '../../../shared/i18n.ts';

export const PLAYER_HAND_MODE = 'player-object-hand';
/** The same of the GM's page (gm/objects/hand.ts). */
export const HAND_MODE = 'object-hand';

/** What lies under a screen point: the figurine there (not asked for a move), else the floor under it. */
export interface HandPicker {
  token(x: number, y: number): Id | null;
  ground(x: number, y: number): Vec3 | null;
  /** Where the thing lands when put at `raw` (the scene's rule); the point itself without one. */
  landing?(id: Id, raw: Vec3): Vec3;
  /** Whether nothing this page knows of stands between two spots near each other; absent: it knows nothing. */
  open?(from: Vec3, to: Vec3): boolean;
  /** Draws how far a hand gets round a spot until the returned function is called. */
  ring?(at: Vec3, r: number): () => void;
}

/**
 * At the feet of a figurine, on the side of the point pressed or the next one free as far as this page knows; under it
 * where none is. The server looks once more (`feet` of the op): the walls of a map are its secret.
 */
function atFeet(table: Table<TableHost>, picker: HandPicker, id: Id, token: Id, press: Vec3 | null): Vec3 | null {
  const t = table.store.token(token);
  if (t === undefined) return null;
  const at: Vec3 = [t.p[0], t.p[1], t.p[2]];
  const spots = feetSpots(at, press, feetOf(table.store.charOf(token)?.look.scale));
  const lying = table.store.objects().flatMap((o) => (o.view !== 'absent' && o.id !== id && o.carrier === undefined && o.wreck === null && o.body.kind !== 'zone' ? [{ p: o.p, r: APART.thing }] : []));
  return freeSpot(spots, lying, (p) => picker.open?.(at, p) ?? true) ?? at;
}

const pickers = new WeakMap<object, HandPicker>();
/** What each page aims now. */
const aims = new WeakMap<object, string>();

/** What the aim asks for, and how it is given up. */
function askText(how: 'place' | 'throw' | 'move', touch: boolean): string {
  if (how === 'throw') return touch ? t('Коснитесь фигурки или места, куда бросить. Передумали — «Отмена»') : t('Укажите фигурку или место, куда бросить. Esc — отмена');
  if (how === 'place') return touch ? t('Коснитесь места или фигурки, которой отдать. Передумали — «Отмена»') : t('Укажите место или фигурку, которой отдать. Esc — отмена');
  return touch ? t('Коснитесь места на сцене. Передумали — «Отмена»') : t('Укажите место на сцене. Esc — отмена');
}

/** The page's picker for the player's hand; until it is set the buttons that aim do nothing but say so. */
export function setHandPicker<C extends TableHost>(table: Table<C>, picker: HandPicker | null): void {
  if (picker) pickers.set(table, picker);
  else pickers.delete(table);
}

/** `give`: the player may carry it, so a figurine pressed gets it; without that right only the floor is asked for. `move`: a thing that is not taken in hand goes there by a timed move, which takes what stands on it along. `arm`: he may carry it and no more, so it goes no further than the arm of the figurine that holds it. */
export function startPlayerHand<C extends TableHost>(table: Table<C>, id: Id, how: 'place' | 'throw' | 'move', give = how !== 'move', arm = false): void {
  const { ctx, store } = table;
  const picker = pickers.get(table);
  if (!picker) {
    table.toast(t('На этой странице вещь не переставить'));
    return;
  }
  const aim = `${how} ${id}`;
  if (ctx.input.mode() === PLAYER_HAND_MODE && aims.get(table) === aim) return ctx.input.leave(PLAYER_HAND_MODE);
  aims.set(table, aim);
  table.toast(askText(how === 'place' && !give ? 'move' : how, isTouch()));
  /** The figurine whose arm it is, as it stands now; null: the hand is not held to one. */
  const armOf = (): { p: Vec3; scale: number | undefined } | null => {
    const v = arm && how === 'place' ? store.object(id) : undefined;
    const by = v !== undefined && v.view !== 'absent' && v.carrier?.kind === 'token' ? v.carrier.id : null;
    const t = by === null ? undefined : store.token(by);
    return t === undefined ? null : { p: [t.p[0], t.p[1], t.p[2]], scale: store.charOf(t.id)?.look.scale };
  };
  const from = armOf();
  const unring = from === null ? undefined : picker.ring?.(from.p, reachOf(from.scale));
  ctx.input.enter({
    id: PLAYER_HAND_MODE, cursor: 'crosshair',
    exit: () => unring?.(),
    click(p) {
      const pressed = give ? picker.token(p.x, p.y) : null;
      const now = pressed !== null && how === 'place' ? store.object(id) : undefined;
      // put on the very one who holds it, it goes down at the feet
      const own = pressed !== null && now?.view === 'public' && now.carrier?.kind === 'token' && now.carrier.id === pressed;
      const token = own ? null : pressed;
      const at = own ? atFeet(table, picker, id, pressed, picker.ground(p.x, p.y)) : token === null ? picker.ground(p.x, p.y) : null;
      if (token === null && at === null) return true;
      const raw: Vec3 = at === null ? [0, 0, 0] : at;
      const landing = picker.landing?.(id, raw) ?? raw;
      const by = own ? null : armOf();
      const hand = by === null || token === null ? undefined : store.token(token);
      const got = by === null || (hand === undefined ? token !== null || reaches(by.p, landing, by.scale) : reaches(by.p, hand.p, by.scale, store.charOf(hand.id)?.look.scale));
      if (!got) {
        // said here at once, and the aim stays for a nearer spot
        table.toast(token === null ? t('До этого места не дотянуться: подойдите ближе или бросьте вещь') : t('До этой фигурки не дотянуться: подойдите ближе или бросьте вещь'));
        return true;
      }
      // a move keeps the way it faces: turning is a right of its own
      const ry = (): number => {
        const was = store.object(id);
        return was !== undefined && was.view !== 'absent' ? was.ry : 0;
      };
      const op: ObjectOp = token !== null ? { kind: how === 'throw' ? 'throw' : 'give', id, to: token }
        : how === 'move' ? { kind: 'move', id, to: { p: landing, ry: ry() } }
        : own ? { kind: 'place', id, at: landing, feet: true }
        : { kind: how, id, at: landing };
      ctx.input.leave(PLAYER_HAND_MODE);
      void store.objectSet(op).then((res) => { if (!res.ok) table.toast(refusalText(res)); });
      return true;
    },
  });
}
