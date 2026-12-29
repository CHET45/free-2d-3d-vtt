// The rolls of one page: one call that every place rolling goes through — the tray «Кубики», the rows of
// the sheet, the cells of the bottom panel (they call `roll(cellRoll(…))`) — and the choice of «Кто видит бросок» kept in
// the browser. The server draws the faces; the 3D dice (engine/dice/attach.ts) throw them on `roll:throw` and the label
// over the bottom panel comes with the server's `roll` (ui/roll-toast.ts). A roll changes nothing on the table.

import type { Id } from '../../shared/model.ts';
import type { RollEvent, RollVis } from '../../shared/protocol.ts';
import type { Fail } from './state/outbox.ts';
import type { JournalFeed } from './state/journal.ts';
import { createOnce } from './state/once.ts';
import { damageOfHit, dealtHits, readVis, requestOf, type Adv, type RollChar, type RollMods, type RollSpec } from './state/rolls.ts';
import type { TableStore, Wire } from './state/store.ts';
import { errorText } from './ui/errors.ts';
import { t } from '../../shared/i18n.ts';

export type RollAck = ({ ok: true; id: Id; t0: number; until: number }) | Fail;

export interface TableRolls {
  /** Rolls `spec` with the keys held (none when left out) over the tray's visibility. A refusal is told as a toast. `ask`: the GM's request it answers. */
  roll(spec: RollSpec, mods?: RollMods | null, ask?: Id): Promise<RollAck>;
  /** The damage this viewer may roll after the hit `e`: his own, of an attack of a sheet, not rolled yet; null for any other. */
  damageOf(e: RollEvent): RollSpec | null;
  /** Rolls it, seen by those who saw the hit unless the keys held say otherwise. */
  damage(e: RollEvent, mods?: RollMods | null): Promise<void>;
  /**
   * A roll of the tray: the formula as typed, for the viewer's character (a player's selected own one, else his first);
   * the GM's are free. `vis`: who sees this one; the tray's choice when left out.
   */
  free(formula: string, label: string, vis?: RollVis | null): Promise<RollAck>;
  /** The player's character of a roll no sheet was pressed for: the selected figurine's when it is his, else his first; null for the GM. */
  mine(): Id | null;
  /** «Кто видит бросок», as the tray shows it. */
  vis(): RollVis;
  setVis(v: RollVis): void;
  /** Advantage or disadvantage of the next d20, for a hand without a keyboard; back to null with that roll. */
  next(): Adv;
  setNext(adv: Adv): void;
  /** Another player on the page: nothing begun by the one before is his. */
  anew(): void;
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

/** What is said of one roll nobody answered: the newest words alone stay on the screen. */
const about = (req: unknown): string => `roll ${JSON.stringify(req)}`;

export function createRolls(o: {
  wire: Pick<Wire, 'request'>;
  store: Pick<TableStore, 'me' | 'char' | 'charOf' | 'myChars' | 'selection' | 'token' | 'tokensOf'>;
  role: 'player' | 'gm';
  prefs: Prefs;
  /** `about`: takes the place of the last one about the same. */
  toast(text: string, about?: string): void;
  /** Where the damage rolled before this page was opened stands, and on another page of the same viewer. */
  journal?: Pick<JournalFeed, 'entries' | 'onChange'>;
}): TableRolls {
  let vis = readVis(o.prefs.get(visKey(o.role)));
  let next: Adv = null;
  const failed = (res: Fail): string => t`Бросок не удался: ${errorText(res)}`;
  const once = createOnce(o.wire, (_event, [req], res) => o.toast(res.ok ? t`Бросок «${(req as { label: string }).label}» состоялся, он в журнале` : failed(res), about(req)));
  const fns = new Set<() => void>();
  /** One more with every other player. */
  let seat = 0;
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

  async function roll(spec: RollSpec, mods: RollMods | null = null, ask?: Id, seen: RollVis = vis): Promise<RollAck> {
    const adv = spec.kind === 'd20' ? next : null;
    // the keys in the hand say more than the switch
    const held = adv === null || mods?.shift || mods?.ctrl ? mods : { alt: false, ...mods, shift: adv === 'adv', ctrl: adv === 'dis' };
    if (adv !== null) setNext(null);
    const req = { ...requestOf(spec.char === null || spec.token !== undefined ? spec : { ...spec, token: figure(spec.char) }, held, seen), ...(ask === undefined ? {} : { ask }) };
    const again = once.unsure('roll', [req]);
    const at = seat;
    const res = await once.request<{ id: Id; t0: number; until: number }>('roll', [req], req);
    if (at !== seat) return res;
    if (!res.ok && adv !== null) setNext(adv);
    if (!res.ok) {
      o.toast(ask !== undefined && res.code === 'not-found' ? t('Этой просьбы о броске уже нет: ведущий закрыл её или вы ответили с другого экрана')
        : res.code === 'timeout' ? t('Сервер не ответил, бросок мог состояться. Бросьте ещё раз: дважды он не посчитается')
        : failed(res), again || res.code === 'timeout' ? about(req) : undefined);
    } else if (res.again) o.toast(t('Бросок уже состоялся с прошлого раза, он в журнале. Для нового нажмите ещё раз'), about(req));
    else if (again) o.toast('', about(req));
    return res;
  }

  /** The hits whose damage was rolled from here: one press, one damage. */
  const dealt = new Set<Id>();
  const told = (): void => {
    for (const fn of [...fns]) fn();
  };
  /** The same of the journal, read once after each change of it. */
  let written: Set<Id> | null = null;
  o.journal?.onChange(() => {
    const had = written;
    written = null;
    // a damage from another page: the labels of this one let go of their button
    if (had !== null && fns.size > 0 && inJournal().size !== had.size) told();
  });
  const inJournal = (): Set<Id> => (written ??= dealtHits(o.journal?.entries() ?? []));
  function damageOf(e: RollEvent): RollSpec | null {
    const me = o.store.me();
    const own = me.role === 'gm' ? e.role === 'gm' : me.role === 'player' && e.role === 'player' && e.by === me.name;
    const c = own && e.char && !dealt.has(e.id) && !inJournal().has(e.id) ? charOf(e.char.id) : null;
    return c ? damageOfHit(e, c) : null;
  }
  async function damage(e: RollEvent, mods: RollMods | null = null): Promise<void> {
    const spec = damageOf(e);
    if (!spec) return;
    dealt.add(e.id);
    told();
    const res = await roll(spec, mods?.alt || e.vis === 'all' ? mods : { shift: e.vis === 'me', ctrl: false, alt: true });
    if (res.ok) return;
    dealt.delete(e.id);
    told();
  }

  return {
    roll: (spec, mods, ask) => roll(spec, mods, ask),
    damageOf,
    damage,
    free(formula, label, seen = null) {
      const about = { label, from: { kind: 'free', ref: '' }, char: mine() } as const;
      // the bare d20 of the tray takes the switch of the next d20 as a row of the sheet does
      return roll(formula === '1d20' ? { kind: 'd20', mod: 0, ...about } : { kind: 'formula', formula, ...about }, null, undefined, seen ?? vis);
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
    anew() {
      seat++;
      once.clear();
      setNext(null);
    },
    onChange(fn) {
      fns.add(fn);
      return () => {
        fns.delete(fn);
      };
    },
    charOf,
  };
}
