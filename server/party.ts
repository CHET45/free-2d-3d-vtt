// The party goes with the table to another scene: the figurines of the players' characters that stood on the old one come
// out at the entrance of the new one. The server that leaves names them (`partyOf`), tools/run.mjs hands the list to the
// next one, which puts them on a flat map by itself: it knows the walls and the entrance. The floor of a scene of code is
// known to its pages alone, so there the list waits for the first GM's page (`waiting`, in its snapshot), which answers with
// a spot for each (`party:land`, engine/gm/party.ts). On the old scene the figurines stay as they stood.

import { isId, nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { cellsOf } from '../shared/map-cells.ts';
import type { Id, Vec3 } from '../shared/model.ts';
import type { Traveller } from '../shared/protocol.ts';
import { emptyTouched, mergeTouched, tokenAdd } from './ops.ts';
import type { OpEnv, OpResult, Touched } from './ops.ts';
import type { Walls } from './walls.ts';
import type { World } from './world.ts';

/** As many as one start is handed at most. */
const PARTY_MAX = 60;

/** Who goes along: one figurine for a character a player has, never a summoned one, whose ability stayed behind. */
export function partyOf(w: Pick<World, 'tokens' | 'char'>): Traveller[] {
  const out = new Map<Id, Traveller>();
  // of a character that stands there twice the figurine the players see
  for (const t of [...w.tokens()].sort((a, b) => Number(a.hidden) - Number(b.hidden))) {
    const c = w.char(t.char);
    if (!c?.unique || !c.owner || t.summon !== undefined || out.has(c.id)) continue;
    out.set(c.id, { char: c.id, ...(t.hidden ? { hidden: true as const } : {}), ...(t.label ? { label: t.label } : {}) });
  }
  return [...out.values()].slice(0, PARTY_MAX);
}

/** The list as the server before gave it, through another process: what does not read is left out. */
export function readParty(raw: unknown): Traveller[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, PARTY_MAX).flatMap((v: unknown): Traveller[] => {
    const { char, hidden, label } = (v ?? {}) as Partial<Record<keyof Traveller, unknown>>;
    if (typeof char !== 'string' || !isId(char)) return [];
    return [{ char, ...(hidden === true ? { hidden: true as const } : {}), ...(typeof label === 'string' && label !== '' ? { label: label.slice(0, LIMITS.label) } : {}) }];
  });
}

export interface Party {
  /** Those who still wait for a spot on the floor of a scene of code; those on the scene already are not among them. */
  waiting(): Traveller[];
  /** The spots a GM's page found. Whoever comes second, or for a character that stands there by now, changes nothing. */
  land(to: ReadonlyArray<{ char: Id; p: Vec3 }>): OpResult<{ placed: number }>;
  /** Puts them by the entrance of the flat map; what of it the GM has to know, or null. */
  enter(): { touched: Touched; problem: string | null };
}

export function openParty(o: { came: readonly Traveller[]; world: World; walls: Pick<Walls, 'arrival'>; opEnv: OpEnv }): Party {
  const { world: w } = o;
  let came = [...o.came];
  const waiting = (): Traveller[] => came.filter((x) => {
    const c = w.char(x.char);
    return c?.unique === true && !!c.owner && [...w.tokensOf(x.char)].length === 0;
  });
  const put = ({ char, hidden, label }: Traveller, p: Vec3): Touched | null => {
    const r = tokenAdd(w, { role: 'gm' }, { char, at: [p], ...(hidden ? { hidden } : {}), ...(label ? { label } : {}) }, o.opEnv);
    return r.ok ? r.touched : null;
  };
  return {
    waiting,
    land(to) {
      const touched = emptyTouched();
      let placed = 0;
      for (const x of waiting()) {
        const spot = to.find((s) => s.char === x.char);
        const did = spot ? put(x, spot.p) : null;
        if (did === null) continue;
        mergeTouched(touched, did);
        placed++;
      }
      came = [];
      return { ok: true, data: { placed }, touched };
    },
    enter() {
      const touched = emptyTouched();
      let [lost, full] = [0, 0];
      const cells = (id: Id): number => cellsOf(w.char(id)?.look.scale);
      // the hidden ones last: a gap among the others would tell of them; the large ones first, while there is room for them
      const party = waiting().sort((a, b) => Number(a.hidden === true) - Number(b.hidden === true) || cells(b.char) - cells(a.char));
      came = [];
      for (const x of party) {
        const c = w.char(x.char)!;
        // a hidden figurine of the GM moves nobody aside, as at any entry; the party's own does
        const taken = [...w.tokens()].filter((t) => !t.hidden || party.some((y) => y.char === t.char)).map((t) => ({ p: t.p, cells: cells(t.char) }));
        const p = o.walls.arrival({ role: 'player', name: c.owner!, key: nameKey(c.owner!) }, cells(c.id), taken);
        const did = p === null ? null : put(x, p);
        if (did !== null) mergeTouched(touched, did);
        else if (p === null) lost++;
        else full++;
      }
      return {
        touched,
        problem: lost > 0 ? 'Отряд не встал на эту карту: на ней стены, а вход не отмечен. Отметьте его в «Настроить карту» или поставьте фигурки сами.'
          : full > 0 ? 'Отряд встал на сцену не весь: на ней слишком много фигурок.' : null,
      };
    },
  };
}
