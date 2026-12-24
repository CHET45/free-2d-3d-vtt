// A prepared encounter: a group of figurines the GM kept under a name, to put it down on this scene or another as it stood.
// It keeps who stands where, looking which way and under what label. Hit points, conditions and all the rest come fresh from
// the sheets at the moment it is put down. Files campaign/encounters/<id>.json, the GM's alone (server/encounters.ts).

import type { Id, Vec3 } from './model.ts';

export interface EncounterFigure {
  char: Id;
  /** From the spot of the click, metres: the figurine nearest to the middle of the group stands on that spot. */
  at: Vec3;
  ry: number;
  /** null: its character's name, a template's numbered anew after those who stand on the scene. */
  label: string | null;
}

export interface Encounter {
  id: Id;
  name: string;
  figures: EncounterFigure[];
  /** The server moment the GM deleted it, ms: it can be brought back for `KEPT_DAYS` days. Absent: in use. */
  gone?: number;
}

/** As many deleted ones are kept, and for so many days; after that only the backups have them. */
export const KEPT_GONE = 30;
export const KEPT_DAYS = 30;

/** Offsets to the millimetre: a file somebody may read. */
const mm = (v: number): number => Math.round(v * 1000) / 1000 + 0;

/** The figurines as they stand, from the one nearest to the middle of them; their order is kept. */
export function arrangement<T extends { p: Vec3 }>(list: readonly T[]): Array<T & { at: Vec3 }> {
  if (list.length === 0) return [];
  const mid = (i: 0 | 2): number => (Math.min(...list.map((t) => t.p[i])) + Math.max(...list.map((t) => t.p[i]))) / 2;
  const [x, z] = [mid(0), mid(2)];
  const far = (t: T): number => Math.hypot(t.p[0] - x, t.p[2] - z);
  const { p: home } = list.reduce((best, t) => (far(t) < far(best) - 1e-9 ? t : best));
  return list.map((t) => ({ ...t, at: [mm(t.p[0] - home[0]), mm(t.p[1] - home[1]), mm(t.p[2] - home[2])] }));
}
