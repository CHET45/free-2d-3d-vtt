// The floors of a 2D map on a page (shared/map2d.ts `MapFloor`): which of them the viewer knows of, and the one he looks
// at. What stands on which its height alone says. The lowest floor is the map itself, always known; the others come from
// the server, for a player as his characters get there (the event `floors`).

import { floorAt } from '../../shared/map2d.ts';
import type { FloorsView, MapPlace } from '../../shared/map2d.ts';

export interface Floor {
  /** Null: the map itself. */
  id: string | null;
  name: string;
  /** Metres. */
  y: number;
  places: readonly MapPlace[];
  /** The address of its picture; `small`: of the smaller copy of a large one, where the page has the two. */
  image: string;
  small?: string;
}

export interface Floors {
  /** From the lowest up; the map itself alone when there are no others. */
  list(): readonly Floor[];
  /** The place of the floor looked at in that list. */
  at(): number;
  now(): Floor;
  /** The place of the floor a height is on. */
  of(y: number): number;
  /** Whether a height is on the floor looked at. */
  here(y: number): boolean;
  show(i: number): void;
  /** The floors the viewer knows of, from the server; the floor looked at stays while it is among them. */
  take(v: FloorsView | null): void;
  /** Whether the GM showed a floor to every player; known on the GM's page alone. */
  open(id: string): boolean;
  /** After the list or the floor looked at became another. */
  onChange(fn: () => void): () => void;
}

/** `ground`: the map itself; its name is the server's to tell once there are floors over it. */
export function createFloors(ground: Pick<Floor, 'places' | 'image' | 'small'>, name = ''): Floors {
  const self: Floor = { id: null, name, y: 0, ...ground };
  let list: readonly Floor[] = [self];
  let at = 0;
  let open: ReadonlySet<string> = new Set();
  let held = 'null';
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const fn of [...listeners]) fn();
  };
  const of = (y: number): number => (list.length === 1 ? 0 : floorAt(list.slice(1), y));
  return {
    list: () => list,
    at: () => at,
    now: () => list[at],
    of,
    here: (y) => of(y) === at,
    show(i) {
      if (i === at || list[i] === undefined) return;
      at = i;
      emit();
    },
    take(v) {
      const next = JSON.stringify(v);
      if (next === held) return;
      held = next;
      const { id } = list[at];
      list = [{ ...self, name: v?.ground ?? name }, ...(v?.floors ?? []).map((f): Floor => ({ id: f.id, name: f.name, y: f.y, places: f.places, image: f.image, ...(f.small === undefined ? {} : { small: f.small }) }))];
      open = new Set(v?.shown ?? []);
      at = Math.max(0, list.findIndex((f) => f.id === id));
      emit();
    },
    open: (id) => open.has(id),
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
