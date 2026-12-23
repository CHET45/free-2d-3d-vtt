// The dynamic occluders of a scene, from the objects' states (shared/objects/mech.ts): what the server hands the sight
// core as boxes, recomputed on every change of the objects. Pure.

import type { Mech, SceneObject, Traits, Vec3 } from '../model.ts';
import { freshState, mechOf, mechTraits, orientedBox, sightBox } from '../objects/mech.ts';
import type { SightBox as MechBox } from '../objects/mech.ts';
import { shapeBounds } from '../objects/shapes.ts';
import type { SightBox } from './boxes.ts';
import type { SightFrame } from './file.ts';

/** Where the frames of the objects come from: the sight geometry of the scene build. */
export interface FrameSource {
  /** The scene's origin. */
  origin: Vec3;
  /** The things of the scene file by key. */
  frames: ReadonlyMap<string, SightFrame>;
}

type Frame = { origin: Vec3; min: Vec3; max: Vec3; prop?: true };

/**
 * The own frame of an object as built: a piece's pivot and box from the scene build, a drawn shape's bounds about its
 * own origin. null for a zone and for a piece the build does not know.
 */
export function frameOf(o: Pick<SceneObject, 'id' | 'body'>, src: FrameSource): Frame | null {
  const b = o.body;
  if (b.kind === 'shape') {
    const { min, max } = shapeBounds(b.shape);
    return { origin: [0, 0, 0], min, max };
  }
  if (b.kind === 'piece') {
    const f = src.frames.get(o.id);
    if (!f) return null;
    return f.prop ? { origin: f.origin, min: f.min, max: f.max, prop: true } : { origin: f.origin, min: f.min, max: f.max };
  }
  return null;
}

const toCore = (id: string, b: MechBox): SightBox => ({
  id, center: [b.c[0], b.c[1], b.c[2]], half: [b.half[0], b.half[1], b.half[2]], yaw: (b.ry * 180) / Math.PI + 0,
});

const byId = (a: SightBox, b: SightBox) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** `traits`: its mechanism alone, the only behaviour the fog reads; `mech` the same, for the frames. */
type Posed = Pick<SceneObject, 'id' | 'body' | 'p' | 'ry' | 's' | 'gone' | 'wreck'> & { traits: Traits; mech?: Mech };

/**
 * The records, then every thing of the build that has none: the GM never touched it, so it stands as built, in the
 * first state its scene file declares. A record of a piece without states takes the states of its frame, in their
 * first state (adopted before the scene declared `door:`, or saved without them): leaning to hiding.
 */
function withUntouched(objects: Iterable<SceneObject>, src: FrameSource): Posed[] {
  const out: Posed[] = [];
  for (const o of objects) {
    const own = mechOf(o);
    const posed: Posed = { id: o.id, body: o.body, p: o.p, ry: o.ry, s: o.s, gone: o.gone, wreck: o.wreck, traits: {} };
    const m = own === undefined && o.body.kind === 'piece' ? src.frames.get(o.id)?.mech : undefined;
    if (own !== undefined) out.push({ ...posed, mech: own.mech, traits: mechTraits(own.mech, own.state) });
    else out.push(m === undefined ? posed : { ...posed, mech: m, traits: mechTraits(m, freshState(m, 0)) });
  }
  const have = new Set(out.map((o) => o.id));
  for (const f of src.frames.values()) {
    if (have.has(f.key)) continue;
    const o: Posed = { id: f.key, body: { kind: 'piece' }, p: [0, 0, 0], ry: 0, s: 1, gone: false, wreck: null, traits: {} };
    out.push(f.mech === undefined ? o : { ...o, mech: f.mech, traits: mechTraits(f.mech, freshState(f.mech, 0)) });
  }
  return out;
}

/**
 * One box per object whose end state hides what lies behind it (a closed or locked door, a named state not marked
 * `sight: false`), and per thing without states that its scene file marks `sight: true` (a big prop), where it stands
 * now; sorted by id. A gone or broken object hides nothing; a hidden one still stands there and hides (the players are
 * not told it is there, but they do not see through it either).
 */
export function occludersOf(objects: Iterable<SceneObject>, src: FrameSource): SightBox[] {
  const out: SightBox[] = [];
  for (const o of withUntouched(objects, src)) {
    if (o.gone) continue;
    const frame = frameOf(o, src);
    if (frame === null) continue;
    if (o.mech === undefined) {
      if (frame.prop && o.wreck === null) out.push(toCore(o.id, orientedBox(o, frame)));
      continue;
    }
    const box = sightBox(o, frame);
    if (box !== null) out.push(toCore(o.id, box));
  }
  return out.sort(byId);
}

/**
 * The boxes that may close, for the core's cells (`createSight({ splitters })`): every door and cage door in its closed
 * pose whatever it stands in now, and every named state that hides (`<id>:<state>`), sorted by id. Levers are none.
 */
export function splittersOf(objects: Iterable<SceneObject>, src: FrameSource): SightBox[] {
  const out: SightBox[] = [];
  for (const o of withUntouched(objects, src)) {
    const m = o.mech;
    if (m === undefined || m.kind === 'lever') continue;
    const frame = frameOf(o, src);
    if (frame === null) continue;
    const at = (v: string) => orientedBox({ p: o.p, ry: o.ry, s: o.s, traits: mechTraits(m, { v, from: v, since: 0 }) }, frame);
    if (m.kind === 'states') {
      for (const st of m.states) if (st.sight !== false) out.push(toCore(`${o.id}:${st.id}`, at(st.id)));
    } else {
      out.push(toCore(o.id, at('closed')));
    }
  }
  return out.sort(byId);
}
