// The table of a 2D scene after its map got another size («Настроить карту» with «Перенести вместе с картинкой»): every
// figurine, thing, zone and stroke of the fog goes to the same spot of the picture. Sizes stay: a figurine, a zone's
// radius and a thing are measured in feet, not in the picture; only a brush of the fog grows with it.

import { LIMITS } from '../shared/limits.ts';
import { maskActive } from '../shared/mask.ts';
import type { MaskAction, SceneMask } from '../shared/mask.ts';
import type { SceneObject, Token, UndoStep, Vec2, Vec3 } from '../shared/model.ts';
import type { World } from './world-core.ts';

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** Where a figurine and a thing of the old map stand on the new one. */
function fitter(kx: number, kz: number): { at(p: Vec3): Vec3; token(t: Token): Token; object(o: SceneObject): SceneObject } {
  const at = (p: Vec3): Vec3 => [round(p[0] * kx), p[1], round(p[2] * kz)];
  return {
    at,
    token({ path: _, ...rest }) { return { ...rest, p: at(rest.p) }; },
    object(o) {
      // a finished or running move leads between spots of the old map
      const { motion: _, ...rest } = o;
      const route = o.traits.route;
      return {
        ...rest, p: at(o.p),
        ...(route ? { traits: { ...o.traits, route: { stops: route.stops.map((s) => ({ ...s, p: at(s.p) })) } } } : {}),
      };
    },
  };
}

/** The same for a table set aside, as the start of a session keeps it. */
export function fitKept<T extends { tokens: Token[]; objects: { objects: SceneObject[] } }>(kept: T, kx: number, kz: number): T {
  const { token, object } = fitter(kx, kz);
  return { ...kept, tokens: kept.tokens.map(token), objects: { ...kept.objects, objects: kept.objects.objects.map(object) } };
}

/** `kx`, `kz`: how many times wider and higher the map is now. */
export function fitWorld(w: World, kx: number, kz: number): void {
  if (kx === 1 && kz === 1) return;
  const { at, token, object } = fitter(kx, kz);
  for (const t of [...w.tokens()]) w.putToken(token(t), { positionOnly: true, final: true });

  const step = (s: UndoStep): UndoStep => ({
    ...s, objects: s.objects.map((x) => ({ ...x, was: x.was && object(x.was) })),
    ...(s.tokens ? { tokens: s.tokens.map((x) => ({ ...x, was: x.was && { ...x.was, p: at(x.was.p) } })) } : {}),
  });
  const { env } = w;
  if (env.objects.length + env.undo.length + env.redo.length > 0) {
    w.keepEnvCopy();
    w.setEnv({ ...env, objects: env.objects.map(object), undo: env.undo.map(step), redo: env.redo.map(step) }, env.objects.map((o) => o.id));
  }

  const mask = w.mask();
  if (maskActive(mask)) w.setMask(fitMask(mask, kx, kz));
}

function fitMask(m: SceneMask, kx: number, kz: number): SceneMask {
  const [lo, hi] = LIMITS.maskRadius;
  const points = (a: MaskAction): Vec2[] => a.points.map(([x, z]): Vec2 => [round(x * kx), round(z * kz)]);
  return {
    base: m.base,
    actions: m.actions.map((a) => (a.kind === 'poly' ? { ...a, points: points(a) }
      : { ...a, r: Math.min(hi, Math.max(lo, round(a.r * Math.sqrt(kx * kz)))), points: points(a) })),
  };
}
