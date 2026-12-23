// Numbers of hit points over the figurines, common to both clients: when a figurine's hit points
// change, «−12», «+5» or «+6 врем.» rises over its head and fades, BG3-style. Only on a screen that already knows those
// hit points (`store.hpOf`: the GM, the owner, everyone for a player character): a page that does not see a figurine's
// hit points never learns a number from it, and a hidden figurine reaches only the GM's screen at all. A snapshot (a
// load, a reconnect) shows nothing: it is not a change anyone made. The client places the numbers (3D: hp-floats.ts
// over the head; 2D: over the disc's plate) with `place`.

import type { Id } from '../../shared/model.ts';
import type { Hp } from '../../shared/view.ts';
import { hintsNow, onHints } from '../settings/hints.ts';
import type { TableHost } from './host.ts';
import { hpChange } from './state/hp-change.ts';
import type { Table } from './table.ts';

/** How long a number stays, ms (the CSS animation of `.hp-float` lasts as long). */
const LIFE_MS = 1600;
/** Pixels between two numbers of one figurine at once. */
const STACK = 20;

interface Pop { id: Id; el: HTMLDivElement; born: number; slot: number }

export interface HpPops {
  /** Drops the numbers that ended; true when a new one wants a frame to be placed. */
  tick(): boolean;
  /** Every number over the point `locate` gives (client pixels), or hidden for null; called on drawn frames. */
  place(locate: (id: Id) => [number, number] | null): void;
  dispose(): void;
}

/** `shown(id)`: the client draws that figurine now; a figurine it does not draw shows no number. */
export function mountHpPops(table: Table<TableHost>, labelLayer: HTMLElement, shown: (id: Id) => boolean): HpPops {
  const { store } = table;
  /** What this page knew of each figurine's hit points last. */
  const known = new Map<Id, Hp | null>();
  const pops: Pop[] = [];
  let on = hintsNow().hp;
  let spawned = false;
  let dead = false;

  const hpNow = (id: Id): Hp | null => {
    const t = store.token(id);
    return t ? store.hpOf({ char: t.char, token: id }) : null;
  };
  const seed = (): void => {
    known.clear();
    for (const t of store.tokens()) known.set(t.id, hpNow(t.id));
  };

  const spawn = (id: Id, kind: string, text: string): void => {
    const slot = pops.filter((p) => p.id === id).length;
    const el = document.createElement('div');
    el.className = `hp-float hp-${kind}`;
    el.textContent = text;
    el.style.setProperty('--hp-life', `${LIFE_MS}ms`);
    labelLayer.appendChild(el);
    pops.push({ id, el, born: performance.now(), slot });
    spawned = true;
  };

  const check = (id: Id): void => {
    const before = known.get(id);
    const after = hpNow(id);
    known.set(id, after);
    if (!on || before === undefined || store.phase() !== 'ready') return;
    // a figurine this page does not draw now (another level, gone) shows nothing
    if (!shown(id)) return;
    for (const p of hpChange(before, after)) spawn(id, p.kind, p.text);
  };

  const offTokens = store.on('tokens', (c) => {
    if (!c.ids) return seed();
    for (const id of c.ids) {
      if (!store.token(id)) known.delete(id);
      else check(id);
    }
  });
  const offChars = store.on('chars', (c) => {
    if (!c.ids) return seed();
    for (const charId of c.ids) for (const t of store.tokensOf(charId)) check(t.id);
  });
  const offPhase = store.on('phase', seed);
  store.wire.on('snapshot', () => {
    if (!dead) seed();
  });
  const offHints = onHints((h) => {
    on = h.hp;
  });
  seed();

  return {
    tick() {
      const now = performance.now();
      for (let i = pops.length - 1; i >= 0; i--) {
        if (now - pops[i].born < LIFE_MS) continue;
        pops[i].el.remove();
        pops.splice(i, 1);
      }
      const asked = spawned;
      spawned = false;
      return asked;
    },
    place(locate) {
      for (const p of pops) {
        const at = locate(p.id);
        p.el.hidden = at === null;
        if (!at) continue;
        p.el.style.left = `${at[0].toFixed(1)}px`;
        p.el.style.top = `${(at[1] - p.slot * STACK).toFixed(1)}px`;
      }
    },
    dispose() {
      if (dead) return;
      dead = true;
      for (const off of [offTokens, offChars, offPhase, offHints]) off();
      for (const p of pops.splice(0)) p.el.remove();
    },
  };
}
