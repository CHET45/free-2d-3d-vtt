// The figurines of this page as the table knows them: their entries and plates, and the motion to where they stand: a
// glide, or the way of a path on the server's clock.

import { toDisplay } from '../../engine/table/tokens/display.ts';
import { glideFactor, wrapAngle } from '../../engine/table/tokens/math.ts';
import type { PlateData, Plates } from '../../engine/table/tokens/plates.ts';
import type { TokenDisplay } from '../../engine/table/tokens/types.ts';
import type { Table } from '../../engine/table/table.ts';
import { PAUSED } from '../../engine/table/ui/errors.ts';
import { assetUrl } from '../../shared/ids.ts';
import { t } from '../../shared/i18n.ts';
import type { Id } from '../../shared/model.ts';
import { pathRuns, placeOnPath } from '../../shared/path.ts';
import type { App2d } from '../app.ts';
import { cellsOf, discRadius } from './geom.ts';
import { BARE_COLOR, type LayerState } from './state.ts';

const NOT_NOW = t('Сейчас фигурку двигать нельзя');
/** How fast a figurine glides to a spot another page gave it (glideFactor's rate). */
const GLIDE_RATE = 14;

const samePlate = (a: PlateData | null, b: PlateData): boolean =>
  a !== null && a.name === b.name && a.subtitle === b.subtitle && a.color === b.color && a.portrait === b.portrait &&
  a.hidden === b.hidden && a.problem === b.problem &&
  a.wounds === b.wounds && a.down === b.down && a.openHp === b.openHp && a.hpShown === b.hpShown &&
  (a.hp === b.hp || (a.hp !== null && b.hp !== null && a.hp.cur === b.hp.cur && a.hp.max === b.hp.max && a.hp.temp === b.hp.temp));

export interface Figures {
  /** Reads one figurine from the table anew; `snap`: it stands there at once. */
  refresh(id: Id, snap?: boolean): void;
  syncAll(snap?: boolean): void;
  /** Something is to be drawn or moved. */
  wake(): void;
}

/** `markHand`: the one in hand, its way and read-out are to be drawn again, or gone. */
export function createFigures(table: Table<App2d>, state: LayerState, plates: Plates, markHand: () => void): Figures {
  const { ctx, store } = table;
  const { entries } = state;
  const url = (id: string) => (table.assetUrl ?? assetUrl)(id);

  const display = (id: Id): TokenDisplay | null => {
    const token = store.token(id);
    // one on another floor is not on this page, as if it were not there
    if (!token || !ctx.floors.here(token.p[1])) return null;
    const card = store.charOf(id);
    const hp = store.hpOf({ char: token.char, token: id });
    const mine = card?.view === 'sheet';
    const canMove = store.canAct(id);
    return toDisplay({
      token: {
        id, char: token.char, p: token.p, ry: token.ry, up: token.up, path: token.path, label: token.label, hidden: token.hidden,
        states: token.states, act: token.act, summon: token.summon,
      },
      card: card && { kind: card.kind, name: card.name, subtitle: card.subtitle, portrait: card.portrait, look: card.look },
      hp: hp && { cur: hp.hp, max: hp.hpMax, temp: hp.hpTemp },
      wounds: token.wounds,
      down: token.down,
      openHp: token.hp !== undefined,
      hpShown: store.hpShown(id),
      mine,
      canMove,
      blocked: mine && !canMove ? (store.settings().paused === true ? PAUSED : NOT_NOW) : null,
    });
  };

  // the disc already shows the face and the colour: the plate carries no portrait chip of its own, or the map shows every
  // figurine twice once zoomed out («в глазах двоится»); its dot is hidden by app.css
  const plateOf = (d: TokenDisplay): PlateData => ({
    name: d.name,
    subtitle: d.subtitle,
    color: d.look?.color ?? BARE_COLOR,
    portrait: null,
    hp: d.hp,
    hidden: d.hidden,
    problem: null,
    wounds: d.wounds,
    down: d.down,
    openHp: d.openHp,
    hpShown: d.hpShown,
  });

  const upsert = (d: TokenDisplay, snap: boolean): void => {
    const cells = cellsOf(d.look?.scale);
    const pic = d.portrait !== null ? url(d.portrait) : d.look?.image ? url(d.look.image) : null;
    let e = entries.get(d.id);
    if (!e) {
      e = { d, x: d.p[0], z: d.p[2], ox: 0, oz: 0, ry: d.ry, cells, r: 0, plate: null, picture: pic, height: 0 };
      entries.set(d.id, e);
    }
    e.d = d;
    const height = store.token(d.id)?.height ?? 0;
    // the ruler's read-out counts it (setFigureAt below)
    if (height !== e.height) ctx.markDirty('tools');
    e.height = height;
    e.cells = cells;
    e.r = discRadius(cells, ctx.map.grid.step);
    e.picture = pic;
    if (snap) {
      e.x = d.p[0];
      e.z = d.p[2];
      e.ox = e.oz = 0;
      e.ry = d.ry;
    }
    const plate = plateOf(d);
    if (!samePlate(e.plate, plate)) {
      e.plate = plate;
      plates.set(d.id, plate);
    }
  };

  const refresh = (id: Id, snap = false): void => {
    const d = display(id);
    if (d) upsert(d, snap || !entries.has(id));
    else if (entries.delete(id)) {
      plates.remove(id);
      // gone from this page in hand (it went under the fog, the GM took it): the drag ends with nothing to drop; one the
      // keys led has no gesture to end, which would let it go
      if (state.drag?.id === id) {
        if (state.drag.keys) store.release(id);
        state.drag = null;
        markHand();
      }
    }
    wake();
  };

  const syncAll = (snap = false): void => {
    const seen = new Set<Id>();
    for (const t of store.tokens()) {
      const d = display(t.id);
      if (!d) continue;
      upsert(d, snap || !entries.has(t.id));
      seen.add(t.id);
    }
    for (const id of [...entries.keys()]) {
      if (seen.has(id)) continue;
      entries.delete(id);
      plates.remove(id);
      if (state.drag?.id !== id) continue;
      if (state.drag.keys) store.release(id);
      state.drag = null;
      markHand();
    }
    wake();
  };

  // ── Motion: glides to the spot the table knows, the way of a path on the server's clock ──
  let ticking = false;
  const step = (dt: number): boolean => {
    let moving = false;
    const now = table.clock.now();
    for (const e of entries.values()) {
      if (state.drag?.id === e.d.id) continue;
      if (e.ox !== 0 || e.oz !== 0) {
        const k = 1 - glideFactor(dt, GLIDE_RATE);
        e.ox *= k;
        e.oz *= k;
        if (Math.hypot(e.ox, e.oz) < 0.002) e.ox = e.oz = 0;
        else moving = true;
      }
      const { path } = e.d;
      if (path && pathRuns(path, now)) {
        const at = placeOnPath(path, now, e.d.ry);
        e.x = at.p[0];
        e.z = at.p[2];
        if (typeof at.ry === 'number') e.ry = at.ry;
        moving = true;
        continue;
      }
      const [tx, tz] = [e.d.p[0], e.d.p[2]];
      const dx = tx - e.x;
      const dz = tz - e.z;
      const dr = wrapAngle(e.d.ry - e.ry);
      if (Math.abs(dx) < 0.002 && Math.abs(dz) < 0.002 && Math.abs(dr) < 0.002) {
        e.x = tx;
        e.z = tz;
        e.ry = e.d.ry;
        continue;
      }
      const k = glideFactor(dt, GLIDE_RATE);
      e.x += dx * k;
      e.z += dz * k;
      e.ry = wrapAngle(e.ry + dr * k);
      moving = true;
    }
    ctx.markDirty('tokens');
    if (!moving) ticking = false;
    return moving;
  };
  const tick = (dt: number): boolean => (state.live ? step(dt) : false);
  function wake(): void {
    ctx.markDirty('tokens');
    if (ticking || !state.live) return;
    ticking = true;
    const off = ctx.addFrame((dt) => {
      const more = tick(dt);
      if (!more) off();
      return more;
    });
  }

  return { refresh, syncAll, wake };
}
