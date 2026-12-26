// The rolls of one page: one call that every place rolling goes through — the tray «Кубики», the rows of
// the sheet, the cells of the bottom panel (they call `roll(cellRoll(…))`) — and the choice of «Кто видит бросок» kept in
// the browser. The server draws the faces; the 3D dice (engine/dice/attach.ts) throw them on `roll:throw` and the label
// over the bottom panel comes with the server's `roll` (ui/roll-toast.ts). A roll changes nothing on the table.

import type { Id } from '../../shared/model.ts';
import type { RollVis } from '../../shared/protocol.ts';
import type { Fail } from './state/outbox.ts';
import { readVis, requestOf, type Adv, type RollChar, type RollMods, type RollSpec } from './state/rolls.ts';
import type { TableStore, Wire } from './state/store.ts';
import { errorText } from './ui/errors.ts';
import { t } from '../../shared/i18n.ts';

export type RollAck = ({ ok: true; id: Id; t0: number; until: number }) | Fail;

export interface TableRolls {
  /** Rolls `spec` with the keys held (none when left out) over the tray's visibility. A refusal is told as a toast. `ask`: the GM's request it answers. */
  roll(spec: RollSpec, mods?: RollMods | null, ask?: Id): Promise<RollAck>;
  /**
   * A roll of the tray: the formula as typed, for the viewer's character (a player's selected own one, else his first);
   * the GM's are free.
   */
  free(formula: string, label: string): Promise<RollAck>;
  /** The player's character of a roll no sheet was pressed for: the selected figurine's when it is his, else his first; null for the GM. */
  mine(): Id | null;
  /** «Кто видит бросок», as the tray shows it. */
  vis(): RollVis;
  setVis(v: RollVis): void;
  /** Advantage or disadvantage of the next d20, for a hand without a keyboard; back to null with that roll. */
  next(): Adv;
  setNext(adv: Adv): void;
  onChange(fn: () => void): () => void;
  /** A character as a roll reads it: its sheet view with the numbers; null when this viewer has no sheet of it. */
  charOf(id: Id): RollChar | null;
}

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
}

/** The key of the kept choice, per role: a GM and a player sharing a browser keep their own. */
export const visKey = (role: 'player' | 'gm'): string => `dnd3d-roll-vis:${role}`;

export function createRolls(o: {
  wire: Pick<Wire, 'request'>;
  store: Pick<TableStore, 'char' | 'charOf' | 'myChars' | 'selection' | 'token' | 'tokensOf'>;
  role: 'player' | 'gm';
  prefs: Prefs;
  toast(text: string): void;
}): TableRolls {
  let vis = readVis(o.prefs.get(visKey(o.role)));
  let next: Adv = null;
  const fns = new Set<() => void>();
  const setNext = (adv: Adv): void => {
    if (adv === next) return;
    next = adv;
    for (const fn of [...fns]) fn();
  };

  function charOf(id: Id): RollChar | null {
    const c = o.store.char(id);
    return c && c.view !== 'card' && 'calc' in c && c.calc ? (c as RollChar) : null;
  }

  function mine(): Id | null {
    if (o.role === 'gm') return null;
    const own = o.store.myChars();
    const sel = o.store.selection();
    const picked = sel ? o.store.charOf(sel) : undefined;
    const c = picked && own.some((m) => m.id === picked.id) ? picked : own[0];
    return c ? c.id : null;
  }

  /** The figurine a roll of a character is for when nobody said: the selected one, else its only one on the page. */
  function figure(char: Id): Id | undefined {
    const sel = o.store.selection();
    if (sel !== null && o.store.token(sel)?.char === char) return sel;
    const all = o.store.tokensOf(char);
    return all.length === 1 ? all[0].id : undefined;
  }

  async function roll(spec: RollSpec, mods: RollMods | null = null, ask?: Id): Promise<RollAck> {
    const adv = spec.kind === 'd20' ? next : null;
    // the keys in the hand say more than the switch
    const held = adv === null || mods?.shift || mods?.ctrl ? mods : { alt: false, ...mods, shift: adv === 'adv', ctrl: adv === 'dis' };
    if (adv !== null) setNext(null);
    const res = await o.wire.request<{ id: Id; t0: number; until: number }>('roll', { ...requestOf(spec.char === null || spec.token !== undefined ? spec : { ...spec, token: figure(spec.char) }, held, vis), ...(ask === undefined ? {} : { ask }) });
    if (!res.ok && adv !== null) setNext(adv);
    if (!res.ok) {
      o.toast(ask !== undefined && res.code === 'not-found' ? t('Этой просьбы о броске уже нет: ведущий закрыл её или вы ответили с другого экрана')
        : t`Бросок не удался: ${errorText(res)}`);
    }
    return res;
  }

  return {
    roll,
    free(formula, label) {
      const about = { label, from: { kind: 'free', ref: '' }, char: mine() } as const;
      // the bare d20 of the tray takes the switch of the next d20 as a row of the sheet does
      return roll(formula === '1d20' ? { kind: 'd20', mod: 0, ...about } : { kind: 'formula', formula, ...about });
    },
    mine,
    vis: () => vis,
    setVis(v) {
      if (v === vis) return;
      vis = v;
      o.prefs.set(visKey(o.role), v);
      for (const fn of fns) fn();
    },
    next: () => next,
    setNext,
    onChange(fn) {
      fns.add(fn);
      return () => {
        fns.delete(fn);
      };
    },
    charOf,
  };
}
