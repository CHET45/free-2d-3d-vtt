// Moves of players through walls on a 3D scene under the fog of war. Such a move is not refused: a character may jump,
// climb or be thrown, and only the GM knows. It is noted before the eyes of the figurine follow it, with what the
// character knew at that moment, and the GM is asked: put the figurine back and forget what the move opened, or leave it.

import type { Id, Token, Vec3 } from '../shared/model.ts';
import type { FogCrossing } from '../shared/protocol.ts';
import type { Fog, FogKept } from './fog.ts';
import type { World } from './world.ts';

interface Crossed { token: Id; char: Id; from: Vec3; by: string; kept: FogKept }

export interface Crossings {
  /**
   * A player's figurine went from `from` to where it stands now, led along `trail`; before `fog.move`. The first move
   * through a wall is what the GM is asked about: a later one before his answer is a part of the same.
   */
  note(t: Token, from: Vec3, trail: readonly Vec3[], by: string): void;
  list(): FogCrossing[];
  /** The GM's answer. null: nothing is noted of the figurine. `forgot` false: the memory could not be brought back. */
  answer(token: Id, back: boolean, put: (t: Token, to: Vec3) => void): { forgot: boolean } | null;
  /** After any change of the table: figurines gone, or with another character, are asked about no more. */
  settle(): void;
  /** What these characters knew is forgotten (null: everyone's): there is nothing to go back to. */
  clear(char: Id | null): void;
}

export function createCrossings(o: {
  fog: Pick<Fog, 'walked' | 'keep' | 'back' | 'drop'>;
  world: Pick<World, 'token'>;
  name(token: Id): string;
  /** The list changed. */
  tell(list: FogCrossing[]): void;
}): Crossings {
  const all = new Map<Id, Crossed>();
  const list = () => [...all.values()].map((c): FogCrossing => ({ token: c.token, name: o.name(c.token), by: c.by }));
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
  /** A floor underfoot: on a wall or a ceiling a figurine goes where nobody walks. */
  const walks = (t: Token) => t.up === undefined || t.up[1] > 0.99;
  return {
    note(t, from, trail, by) {
      if (all.has(t.id) || t.carrier !== undefined || !walks(t)) return;
      if (t.path?.segs.some((s) => s.kind !== 'run')) return;
      if (o.fog.walked(from, trail, t.p, t.up)) return;
      const kept = o.fog.keep(t.char);
      if (kept === null) return;
      all.set(t.id, { token: t.id, char: t.char, from, by, kept });
      o.tell(list());
    },
    list,
    answer(token, back, put) {
      const c = all.get(token), t = o.world.token(token);
      if (c === undefined || t === undefined) return null;
      all.delete(token);
      let forgot = false;
      if (back) {
        put(t, c.from);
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
    settle: () => drop((c) => o.world.token(c.token)?.char !== c.char),
    clear: (char) => drop((c) => char === null || c.char === char),
  };
}
