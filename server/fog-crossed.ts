// Moves of players through walls on a 3D scene under the fog of war. Such a move is not refused: a character may jump,
// climb or be thrown, and only the GM knows. It is noted before the eyes of the figurine follow it, with what the
// character knew at that moment, and the GM is asked: put the figurine back and forget what the move opened, or leave it.
// A figurine a player puts on the scene is asked about in the same way: it stands where nobody can have walked to from
// the entry of the scene, from another figurine of his or from where it was taken off. «Вернуть» takes it off again.

import type { Id, Token, Vec3 } from '../shared/model.ts';
import type { FogCrossing } from '../shared/protocol.ts';
import type { Actor } from '../shared/view.ts';
import type { Fog, FogKept } from './fog.ts';
import type { World } from './world.ts';

type Player = Extract<Actor, { role: 'player' }>;

interface Crossed {
  token: Id; char: Id; name: string;
  /** Where it stood before; null: it was not on the scene. */
  from: Vec3 | null;
  by: string; kept: FogKept;
  /** Its player took it off since. */
  gone: boolean;
}

export interface Crossings {
  /**
   * A player's figurine went from `from` to where it stands now, led along `trail` or by its path; before `fog.move`. The
   * first move through a wall is what the GM is asked about: a later one before his answer is a part of the same.
   * `leap`: an ability took it there, which needs no way on foot to a spot in sight.
   */
  note(t: Token, from: Vec3, trail: readonly Vec3[], by: Player, leap?: boolean): void;
  /**
   * A player put the figurine on the scene; before the fog hears of it. `near`: his other figurines with where each stands;
   * `entry`: where figurines enter the scene, null while nobody told. `leap`: an ability put it there, as in `note`.
   */
  put(t: Token, near: ReadonlyArray<{ id: Id; p: Vec3 }>, entry: Vec3 | null, by: Player, leap?: boolean): void;
  /** A player took his figurine off from `at`: an open question stays, a new figurine of the character answers for it. */
  left(t: Token, at: Vec3): void;
  list(): FogCrossing[];
  /**
   * The GM's answer. null: nothing is noted of the figurine. `forgot` false: the memory could not be brought back.
   * `move` puts the figurine back where it was, `off` takes it off the scene.
   */
  answer(token: Id, back: boolean, act: { move(t: Token, to: Vec3): void; off(t: Token): void }): { forgot: boolean } | null;
  /** After any change of the table: figurines gone, or with another character, are asked about no more. */
  settle(): void;
  /** What these characters knew is forgotten (null: everyone's): there is nothing to go back to. */
  clear(char: Id | null): void;
}

/** The eyes of somebody of ordinary height over the feet, for a look at a spot; how far a wall holds a body off itself. */
const EYES = 1.5;
const OFF_WALL = 0.3;
/** A cell of the scene's surfaces farther from a spot than this says nothing of it, metres. */
const CELL_NEAR = 1;

export function createCrossings(o: {
  fog: Pick<Fog, 'walked' | 'keep' | 'back' | 'drop' | 'seesPoint' | 'eyes' | 'dir'>;
  world: Pick<World, 'token' | 'char'>;
  name(token: Id): string;
  /** The list changed. */
  tell(list: FogCrossing[]): void;
}): Crossings {
  const all = new Map<Id, Crossed>();
  /** Where a player last took the figurine of a character off: it may come back there. */
  const stood = new Map<Id, Vec3>();
  const list = () => [...all.values()].map((c): FogCrossing => ({
    token: c.token, name: c.gone ? c.name : o.name(c.token), by: c.by, ...(c.gone ? { gone: true } : c.from === null ? { put: true } : {}),
  }));
  const drop = (gone: (c: Crossed) => boolean): void => {
    let changed = false;
    for (const c of [...all.values()]) {
      if (!gone(c)) continue;
      all.delete(c.token);
      o.fog.drop(c.kept);
      changed = true;
    }
    if (changed) o.tell(list());
  };
  const ask = (t: Token, from: Vec3 | null, by: Player): void => {
    const kept = o.fog.keep(t.char);
    if (kept === null) return;
    all.set(t.id, { token: t.id, char: t.char, name: o.name(t.id), from, by: by.name, kept, gone: false });
    o.tell(list());
  };
  /** A floor underfoot: on a wall or a ceiling a figurine goes where nobody walks. */
  const walks = (t: Token) => t.up === undefined || t.up[1] > 0.99;
  /** Whether the character explored the spot before: the surface nearest to it. */
  function known(char: Id, p: Vec3): boolean {
    const { count, centres } = o.fog.dir();
    const explored = o.fog.eyes(char)?.explored;
    if (!(explored instanceof Uint8Array) || explored.length !== Math.ceil(count / 8)) return false;
    let best = (CELL_NEAR * 1000) ** 2, at = -1;
    for (let i = 0; i < count; i++) {
      const d = (centres[i * 3] - p[0] * 1000) ** 2 + (centres[i * 3 + 1] - p[1] * 1000) ** 2 + (centres[i * 3 + 2] - p[2] * 1000) ** 2;
      if (d < best) [best, at] = [d, i];
    }
    return at >= 0 && (explored[at >> 3] & (1 << (at & 7))) !== 0;
  }
  /** Whether a character of the player looks at where the figurine stands. */
  const inSight = (t: Token, by: Player) => o.fog.seesPoint(by, [t.p[0], t.p[1] + EYES, t.p[2]]);
  /**
   * A way with leaps, climbs or drops in it, which the page named so: it ends where the player's characters look or have
   * been, or nothing stands across it from spot to spot (a ladder up through a hatch, a jump off a ledge).
   */
  function clearWay(t: Token, from: Vec3, by: Player): boolean {
    if (inSight(t, by)) return true;
    let at = from;
    const open = t.path === undefined ? o.fog.walked(from, [], t.p, t.up) : t.path.segs.every((s) => {
      // whoever hangs on a wall is a little off it
      const off = s.up[1] > 0.99 ? 0 : OFF_WALL;
      const way = s.points.map((p): Vec3 => [p[0] + s.up[0] * off, p[1] + s.up[1] * off, p[2] + s.up[2] * off]);
      const to = way[way.length - 1];
      const free = o.fog.walked(at, way.slice(0, -1), to);
      at = to;
      return free;
    });
    return open || known(t.char, t.p);
  }
  return {
    note(t, from, trail, by, leap) {
      if (all.has(t.id) || t.carrier !== undefined || !walks(t)) return;
      if (leap || t.path?.segs.some((s) => s.kind !== 'run') ? clearWay(t, from, by) : o.fog.walked(from, trail, t.p, t.up)) return;
      ask(t, from, by);
    },
    put(t, near, entry, by, leap) {
      if (all.has(t.id) || (leap && inSight(t, by))) return;
      const open = [...all.values()].find((c) => c.gone && c.char === t.char);
      if (open !== undefined) {
        all.delete(open.token);
        all.set(t.id, { ...open, token: t.id, gone: false });
        o.tell(list());
        return;
      }
      // one led through a wall itself counts where it was before
      const spots = near.flatMap(({ id, p }): Vec3[] => {
        const c = all.get(id);
        return c === undefined ? [p] : c.from === null ? [] : [c.from];
      });
      const last = stood.get(t.char);
      if (last !== undefined) spots.push(last);
      if (entry !== null) spots.push(entry);
      if (spots.length === 0 || spots.some((p) => o.fog.walked(p, [], t.p))) {
        stood.delete(t.char);
        return;
      }
      ask(t, null, by);
    },
    left(t, at) {
      const c = all.get(t.id);
      const was = c === undefined ? at : c.from;
      if (was !== null) stood.set(t.char, was);
      if (c === undefined) return;
      c.gone = true;
      o.tell(list());
    },
    list,
    answer(token, back, act) {
      const c = all.get(token), t = o.world.token(token);
      if (c === undefined || (t === undefined && !c.gone)) return null;
      all.delete(token);
      let forgot = false;
      if (back) {
        if (t !== undefined && c.from === null) act.off(t);
        else if (t !== undefined) act.move(t, c.from!);
        forgot = o.fog.back(c.kept);
        // another figurine of the character noted since: what it goes back to knows no more than this
        for (const x of forgot ? all.values() : []) {
          if (x.char !== c.char) continue;
          o.fog.drop(x.kept);
          x.kept = o.fog.keep(x.char) ?? x.kept;
        }
      } else {
        o.fog.drop(c.kept);
      }
      o.tell(list());
      return { forgot };
    },
    settle: () => drop((c) => (c.gone ? o.world.char(c.char) === undefined : o.world.token(c.token)?.char !== c.char)),
    clear(char) {
      if (char === null) stood.clear();
      drop((c) => char === null || c.char === char);
    },
  };
}
