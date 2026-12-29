// The table after what it stands on has changed: a 2D map got another size («Настроить карту» with «Перенести вместе с
// картинкой»), a level another size or turn («Настроить уровень»). Every figurine, thing, zone and stroke of the fog goes
// to the same spot of the picture or the level. Sizes stay: a figurine, a zone's radius and a thing are measured in feet,
// not in the picture; only a brush of the fog grows with it. A floor set at another height takes along what stands on it:
// which floor that is only its height tells.

import { placeLevel } from '../shared/level.ts';
import type { LevelSetup } from '../shared/level.ts';
import { LIMITS } from '../shared/limits.ts';
import { maskActive } from '../shared/mask.ts';
import { floorAt } from '../shared/map2d.ts';
import type { MapFloor } from '../shared/map2d.ts';
import type { MaskAction, SceneMask } from '../shared/mask.ts';
import type { SceneObject, Token, UndoStep, Vec2, Vec3 } from '../shared/model.ts';
import type { World } from './world-core.ts';

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** The floors of the map stand otherwise: `lift` gives a height of the old map on the new one, `gone` the floors taken off. */
export interface FloorShift { lift(y: number): number; gone: string[] }

/** What the change of the floors moves; null: nothing (a floor added over the others moves nothing). */
export function floorShift(was: readonly Pick<MapFloor, 'id' | 'y'>[] = [], now: readonly Pick<MapFloor, 'id' | 'y'>[] = []): FloorShift | null {
  const gone = was.filter((f) => !now.some((n) => n.id === f.id)).map((f) => f.id);
  if (gone.length === 0 && was.every((f) => now.some((n) => n.id === f.id && n.y === f.y))) return null;
  return {
    gone,
    lift(y) {
      const i = floorAt(was, y);
      if (i === 0) return y;
      // off a floor taken away: down to the one that is left under it
      for (let k = i - 1; k >= 0; k--) {
        const to = now.find((n) => n.id === was[k].id);
        if (to) return round(to.y + y - was[i - 1].y);
      }
      return round(y - was[i - 1].y);
    },
  };
}

/** How the table goes along with what it stands on. */
export interface Fit {
  /** Where what stood here stands now. */
  at(p: Vec3): Vec3;
  /** The same for a way: a piece of the scene keeps how far it was moved from where its file builds it. */
  by(d: Vec3): Vec3;
  /** Radians everything turns by. */
  turn: number;
  /** How much a brush of the fog grows; 1 and `at` that only lifts leave the plan as it was. */
  grow: number;
  /** Whether nothing moves in the plan. */
  still: boolean;
  /** The floors taken off the map. */
  gone: readonly string[];
  /** A piece of the scene as its file has it now, whatever else the table has made of it; null: it is no piece of its own any more. */
  piece?(o: SceneObject): SceneObject | null;
  /** The scene is another one to the eye: what the characters saw of it is forgotten. */
  anew?: true;
}

/** `kx`, `kz`: how many times wider and higher the map is now. */
export function stretch(kx: number, kz: number, floors: FloorShift | null = null): Fit {
  const lift = floors?.lift ?? ((y: number) => y);
  const at = (p: Vec3): Vec3 => [round(p[0] * kx), lift(p[1]), round(p[2] * kz)];
  return { at, by: at, turn: 0, grow: Math.sqrt(kx * kz), still: kx === 1 && kz === 1, gone: floors?.gone ?? [] };
}

/**
 * From the level as it was to the level as it is; null when nothing that stands in it has to know. About the same corner
 * (`placeLevel`); of one stood up from its side nothing keeps its spot, so the table is left as it is.
 */
export function levelFit(was: LevelSetup, now: LevelSetup): Fit | null {
  const stood = (was.tip ?? 0) !== (now.tip ?? 0);
  const [from, to] = [placeLevel(was), placeLevel(now)];
  // a sky that comes or goes makes the box another one, and its corner lies elsewhere
  const slid = !stood && from.shift.some((x, k) => Math.abs(x - to.shift[k]) > 1e-9);
  const moved = stood || slid || was.scale !== now.scale || was.turn !== now.turn;
  const changed = was.doors.some((d) => !now.doors.some((x) => x.id === d.id)) || now.doors.some((d) => JSON.stringify(was.doors.find((x) => x.id === d.id) ?? d) !== JSON.stringify(d));
  if (!moved && !changed) return null;
  const k = stood ? 1 : now.scale / was.scale;
  const turn = stood ? 0 : to.turn - from.turn;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const way = (d: Vec3): Vec3 => [(d[0] * c + d[2] * s) * k, d[1] * k, (d[2] * c - d[0] * s) * k];
  const still = turn === 0 && k === 1 && !slid;
  const at = (p: Vec3): Vec3 => {
    const d = way([p[0] - from.shift[0], p[1] - from.shift[1], p[2] - from.shift[2]]);
    return [round(d[0] + to.shift[0]), round(d[1] + to.shift[1]), round(d[2] + to.shift[2])];
  };
  return {
    at: still ? (p) => p : at, by: still ? (d) => d : (d) => way(d).map(round) as Vec3, turn, grow: k, still, gone: [],
    ...(moved ? { anew: true as const } : {}),
    // a door somebody has opened is a record of the table: what the GM says of it in «Настроить уровень» goes into it too
    piece(o) {
      const [old, set] = [was, now].map((l) => l.doors.find((d) => d.id === o.id));
      // «Это не дверь»: what stood open is a part of the wall again
      if (old && !set) return null;
      if (!old || !set) return o;
      const traits = { ...o.traits };
      if (old.free !== set.free) {
        if (set.free) traits.control = { who: 'party', may: ['operate'] };
        else delete traits.control;
      }
      if (traits.door && !stood) {
        // the trait has its hinge from the middle of the door, which the level does not keep: the old one tells where that is
        const hinge = from.at([old.hinge[0], was.box.min[1], old.hinge[1]]);
        const middle = at([hinge[0] - traits.door.hinge[0], hinge[1], hinge[2] - traits.door.hinge[1]]);
        const [x, , z] = to.at([set.hinge[0], now.box.min[1], set.hinge[1]]);
        traits.door = { ...traits.door, hinge: [round(x - middle[0]), round(z - middle[2])], angle: (set.angle * Math.PI) / 180 };
      }
      const named = set.name !== undefined && set.name !== old.name && o.name === o.base?.name ? { name: set.name, base: { ...o.base, name: set.name } } : {};
      return { ...o, ...named, traits };
    },
  };
}

/** A figurine and a thing of the old map as they stand on the new one. */
function fitter(fit: Fit): { token(t: Token): Token; place<P extends { p: Vec3; ry: number; up?: Vec3 }>(t: P): P; object(o: SceneObject): SceneObject | null } {
  const [c, s] = [Math.cos(fit.turn), Math.sin(fit.turn)];
  const ry = (r: number): number => (fit.turn === 0 ? r : Math.atan2(Math.sin(r + fit.turn), Math.cos(r + fit.turn)));
  // one that hangs on a wall hangs on it still
  const place = <P extends { p: Vec3; ry: number; up?: Vec3 }>(t: P): P => ({
    ...t, p: fit.at(t.p), ry: ry(t.ry), ...(t.up ? { up: [t.up[0] * c + t.up[2] * s, t.up[1], t.up[2] * c - t.up[0] * s] } : {}),
  });
  return {
    place,
    token({ path: _, ...rest }) { return place(rest); },
    object(o) {
      // a finished or running move leads between spots of the old map
      const { motion: _, ...rest } = o;
      const { route } = o.traits;
      if (o.body.kind === 'piece') {
        const piece = { ...rest, p: fit.by(o.p), ...(route ? { traits: { ...o.traits, route: { stops: route.stops.map((x) => ({ ...x, p: fit.by(x.p) })) } } } : {}) };
        return fit.piece ? fit.piece(piece) : piece;
      }
      return { ...place(rest), ...(route ? { traits: { ...o.traits, route: { stops: route.stops.map((x) => place(x)) } } } : {}) };
    },
  };
}

/** The same for a table set aside, as the start of a session keeps it. */
export function fitKept<T extends { tokens: Token[]; objects: { objects: SceneObject[] } }>(kept: T, fit: Fit): T {
  const { token, object } = fitter(fit);
  return { ...kept, tokens: kept.tokens.map(token), objects: { ...kept.objects, objects: kept.objects.objects.map(object).filter((o) => o !== null) } };
}

export function fitWorld(w: World, fit: Fit): void {
  const { token, place, object } = fitter(fit);
  // reckoned whole before anything is changed
  const tokens = [...w.tokens()].map(token);
  const step = (s: UndoStep): UndoStep => ({
    ...s, objects: s.objects.flatMap((x) => {
      const was = x.was && object(x.was);
      return x.was && !was ? [] : [{ ...x, was }];
    }),
    ...(s.tokens ? { tokens: s.tokens.map((x) => ({ ...x, was: x.was && place(x.was) })) } : {}),
  });
  const { env } = w;
  const next = { ...env, objects: env.objects.map(object).filter((o) => o !== null), undo: env.undo.map(step), redo: env.redo.map(step) };
  const mask = w.mask();
  const fitted = maskActive(mask) && !fit.still ? fitMask(mask, fit) : null;

  for (const t of tokens) w.putToken(t, { positionOnly: true, final: true });
  if (env.objects.length + env.undo.length + env.redo.length > 0) {
    w.keepEnvCopy();
    w.setEnv(next, env.objects.map((o) => o.id));
  }
  if (fitted) w.setMask(fitted);
}

function fitMask(m: SceneMask, fit: Fit): SceneMask {
  const [lo, hi] = LIMITS.maskRadius;
  const points = (a: MaskAction): Vec2[] => a.points.map(([x, z]): Vec2 => {
    const [px, , pz] = fit.at([x, 0, z]);
    return [px, pz];
  });
  return {
    base: m.base,
    actions: m.actions.map((a) => (a.kind === 'poly' ? { ...a, points: points(a) }
      : { ...a, r: Math.min(hi, Math.max(lo, round(a.r * fit.grow))), points: points(a) })),
  };
}
