// The party goes with the table to another scene: the figurines of the players' characters that stood on the old one come
// out at the entrance of the new one. The server that leaves names them (`partyOf`), tools/run.mjs hands the list to the
// next one, which puts them on a flat map by itself: it knows the walls and the entrance. The floor of a scene of code is
// known to its pages alone, so there the list waits (`waiting`, in the snapshot) for pages that answer with spots
// (`party:land`, engine/net/party.ts): a player's page puts his own figurines and nobody else's, as the button «Выйти на
// сцену» would, and by the entrance where the server knows it; the GM's page puts all who are left. A player's page is
// not told of those the GM hides. On the old scene the figurines stay as they stood.

import { isId, nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { cellsOf } from '../shared/map-cells.ts';
import type { Id, Vec3 } from '../shared/model.ts';
import type { TokenAddReq, Traveller } from '../shared/protocol.ts';
import { owns } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { emptyTouched, mergeTouched, tokenAdd, tokenPatch } from './ops.ts';
import type { OpEnv, OpResult, Touched } from './ops.ts';
import type { Walls } from './walls.ts';
import type { World } from './world.ts';

/** As many as one start is handed at most. */
const PARTY_MAX = 60;
/** A player's page puts his figurines round the entrance: this far from it at most, and on its floor, metres. */
const AROUND = 5;
const LEVEL = 1;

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
  /** Those `a` may know of who still wait for a spot on the floor of a scene of code; whoever has stood on it is not among them. */
  waiting(a: Actor): Traveller[];
  /**
   * The spots a page found. Whoever comes second, or for a character that stands there by now, changes nothing; nor does
   * a player for a character that is not his, and he is not told whether it waits. `entry`: where the scene is entered,
   * null: not known here; `enter`: how a player puts a figurine of his on the scene.
   */
  land(a: Actor, to: ReadonlyArray<{ char: Id; p: Vec3 }>, o: { entry: Vec3 | null; enter(req: TokenAddReq): OpResult<{ ids: Id[] }> }): OpResult<{ placed: number }>;
  /** The character stands on the scene: taken off again, he does not come back by himself. */
  stood(char: Id): void;
  /** Puts them by the entrance of the flat map; what of it the GM has to know, or null. */
  enter(): { touched: Touched; problem: string | null };
}

export function openParty(o: { came: readonly Traveller[]; world: World; walls: Pick<Walls, 'arrival'>; opEnv: OpEnv; /** One of them stands on the scene now. */ stands?(char: Id): void }): Party {
  const { world: w } = o;
  let came = [...o.came];
  const waiting = (a: Actor): Traveller[] => {
    // one who stood there and was taken off again does not come back by himself
    came = came.filter((x) => {
      const c = w.char(x.char);
      return c?.unique === true && !!c.owner && [...w.tokensOf(x.char)].length === 0;
    });
    if (a.role === 'gm') return [...came];
    return a.role === 'player' ? came.filter((x) => !x.hidden).map(({ char }) => ({ char })) : [];
  };
  const put = ({ char, hidden, label }: Traveller, p: Vec3): Touched | null => {
    const r = tokenAdd(w, { role: 'gm' }, { char, at: [p], ...(hidden ? { hidden } : {}), ...(label ? { label } : {}) }, o.opEnv);
    return r.ok ? r.touched : null;
  };
  const stood = (char: Id): void => {
    if (!came.some((x) => x.char === char)) return;
    came = came.filter((x) => x.char !== char);
    o.stands?.(char);
  };
  const near = ([x, y, z]: Vec3, entry: Vec3): boolean => Math.hypot(x - entry[0], z - entry[2]) <= AROUND && Math.abs(y - entry[1]) <= LEVEL;
  return {
    waiting,
    stood,
    land(a, to, { entry, enter }) {
      const known = new Set(waiting(a).map((x) => x.char));
      const going = came.flatMap((x) => {
        const spot = known.has(x.char) && (a.role === 'gm' || owns(a, w.char(x.char)!)) ? to.find((s) => s.char === x.char) : undefined;
        return spot ? [{ x, p: spot.p }] : [];
      });
      if (a.role !== 'gm' && entry !== null && going.some((g) => !near(g.p, entry))) return { ok: false, code: 'range' };
      const touched = emptyTouched();
      let placed = 0;
      for (const { x, p } of going) {
        let did: Touched | null;
        if (a.role === 'gm') did = put(x, p);
        else {
          const r = enter({ char: x.char, at: [p] });
          did = r.ok ? r.touched : null;
          // the name the GM gave it stays
          if (r.ok && x.label) tokenPatch(w, { role: 'gm' }, { id: r.data.ids[0], label: x.label }, o.opEnv);
        }
        if (did === null) continue;
        mergeTouched(touched, did);
        stood(x.char);
        placed++;
      }
      return { ok: true, data: { placed }, touched };
    },
    enter() {
      const touched = emptyTouched();
      let [lost, full] = [0, 0];
      const cells = (id: Id): number => cellsOf(w.char(id)?.look.scale);
      // the hidden ones last: a gap among the others would tell of them; the large ones first, while there is room for them
      const party = waiting({ role: 'gm' }).sort((a, b) => Number(a.hidden === true) - Number(b.hidden === true) || cells(b.char) - cells(a.char));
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
