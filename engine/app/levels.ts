// Which levels of the scene are shown. A scene of code shows a level with every one under it, by the switches
// `level:<id>`; the floors of a raised map choose the one looked at themselves (`Storeys.lead`).

import type { BuiltScene, Vec3 } from '../scene.ts';
import { levelAt, levelFrom } from '../levels.ts';
import type { Storeys } from './context.ts';

/** The switch of a level. */
export const levelKey = (id: string): string => `level:${id}`;

export type Lead = Parameters<Storeys['lead']>[0];

export interface LevelsHost {
  /** The list changes while the page runs: the floors of a raised map come and go. */
  built: Pick<BuiltScene, 'levels' | 'origin'>;
  state: Record<string, boolean>;
  /** The switch of a level, as the menu's button. */
  set(key: string, value: boolean): void;
  /** Levels were shown or hidden. */
  changed(): void;
}

export type Levels = ReturnType<typeof createLevels>;

export function createLevels({ built: { levels, origin }, state, set, changed }: LevelsHost) {
  let lead: Lead | null = null;
  const index = (id: string): number => Math.max(0, levels.findIndex((l) => l.def.id === id));
  const shown = (i: number): boolean => levels.slice(1, i + 1).every((l) => state[levelKey(l.def.id)]);
  /** The highest level shown. */
  const top = (): number => {
    let i = 0;
    while (i + 1 < levels.length && shown(i + 1)) i++;
    return i;
  };
  return {
    /** Whether something standing at height `y` (world) is visible right now. */
    shownAt(y: number): boolean {
      for (let i = 1; i < levels.length; i++) {
        if (!shown(i)) return y < levelFrom(levels[i], origin.y);
      }
      return true;
    },
    /** Whether the places of a level are shown: of a raised map those of the floor looked at alone. */
    open(id: string): boolean {
      const i = index(id);
      return shown(i) && (lead === null || i === top());
    },
    /** The groups follow the switches. */
    apply(): void {
      levels.forEach((l, i) => (l.group.visible = shown(i)));
      changed();
    },
    /** A level and every one under it are shown. */
    show(id: string): void {
      const i = index(id);
      if (lead !== null) return lead.go(i);
      levels.slice(1, i + 1).forEach((l) => !state[levelKey(l.def.id)] && set(levelKey(l.def.id), true));
    },
    /** Every level up to a height (world) is shown. */
    showAt(y: number): void {
      if (lead !== null) return lead.go(levelAt(levels, y, origin.y));
      for (const l of levels.slice(1)) {
        if (y >= levelFrom(l, origin.y) && !state[levelKey(l.def.id)]) set(levelKey(l.def.id), true);
      }
    },
    /** The levels up to this one and none over it, for a view of the scene; without a name all. A raised map keeps the floor looked at. */
    only(id: string | undefined): void {
      const last = id ? index(id) : levels.length - 1;
      if (lead === null) levels.slice(1).forEach((l, i) => set(levelKey(l.def.id), i + 1 <= last));
    },
    /** How high a view of the scene goes up to be the same look at the floor chosen, metres. */
    lift: (): number => (lead === null ? 0 : levels[top()].def.y - levels[0].def.y),
    lead(by: Lead): void {
      lead = by;
    },
    covered: (p: { x: number; y: number; z: number }): boolean => lead?.covered(p) === true,
    veiled: (p: { x: number; y: number; z: number }): boolean => lead?.veiled?.(p) === true,
    walkedAt: (x: number, z: number, near: number): number | null => lead?.walkedAt?.(x, z, near) ?? null,
    floorEnd: (p: Vec3, dx: number, dz: number, far: number): number => lead?.floorEnd(p, dx, dz, far) ?? Infinity,
  };
}
