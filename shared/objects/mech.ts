// The states of the objects of a scene: doors and cage doors, levers and the named states a scene declares. Pure: the
// transitions the server applies, the pose every page draws at a moment of the server clock, the pose the footprints
// follow and the box that hides what lies behind it. No three, no DOM, no Node.

import type { DoorTrait, Id, LeverTrait, Mech, MechState, ObjectsFile, SceneObject, StatesTrait, Traits, Vec3 } from '../model.ts';
import type { Traited } from './traits/read.ts';

// ── Mechanisms as behaviours of the record (shared/objects/traits/mech-traits.ts) ──

export type MechTrait = DoorTrait | LeverTrait | StatesTrait;
export const MECH_TRAITS = ['door', 'lever', 'states'] as const;
export type MechTraitId = typeof MECH_TRAITS[number];

/** The mechanism a behaviour describes, as the old tagged `Mech`. */
export function mechOfTrait(id: MechTraitId, t: MechTrait): Mech {
  if (id === 'door') {
    const d = t as DoorTrait;
    return { kind: d.cage ? 'cage' : 'door', hinge: [d.hinge[0], d.hinge[1]], angle: d.angle };
  }
  if (id === 'lever') {
    const l = t as LeverTrait;
    const m: Mech = { kind: 'lever', hinge: [l.hinge[0], l.hinge[1], l.hinge[2]], axis: l.axis, angle: l.angle };
    if (l.link !== undefined) m.link = { target: l.link.target, down: l.link.down, up: l.link.up };
    return m;
  }
  const s = t as StatesTrait;
  return { kind: 'states', states: JSON.parse(JSON.stringify(s.states)), ms: s.ms };
}

/** The behaviour of a mechanism standing in `state`. */
export function traitOfMech(m: Mech, state: MechState): { id: MechTraitId; value: MechTrait } {
  const st = { v: state.v, from: state.from, since: state.since };
  if (m.kind === 'door' || m.kind === 'cage') {
    const d: DoorTrait = { hinge: [m.hinge[0], m.hinge[1]], angle: m.angle, state: st };
    if (m.kind === 'cage') d.cage = true;
    return { id: 'door', value: d };
  }
  if (m.kind === 'lever') {
    const l: LeverTrait = { hinge: [m.hinge[0], m.hinge[1], m.hinge[2]], axis: m.axis, angle: m.angle, state: st };
    if (m.link !== undefined) l.link = { target: m.link.target, down: m.link.down, up: m.link.up };
    return { id: 'lever', value: l };
  }
  const named = m as Extract<Mech, { kind: 'states' }>;
  return { id: 'states', value: { states: JSON.parse(JSON.stringify(named.states)), ms: named.ms, state: st } };
}


/** The mechanism of a record and where it stands; undefined without one. */
export function mechOf(o: Traited): { id: MechTraitId; mech: Mech; state: MechState } | undefined {
  const t = o.traits as SceneObject['traits'] | undefined;
  if (t === undefined) return undefined;
  for (const id of MECH_TRAITS) {
    const v = t[id] as MechTrait | undefined;
    if (v !== undefined) return { id, mech: mechOfTrait(id, v), state: v.state };
  }
  return undefined;
}

/** The behaviour of the record's mechanism itself (to change in place on a copy); undefined without one. */
export function mechTraitOf(o: Pick<SceneObject, 'traits'>): MechTrait | undefined {
  for (const id of MECH_TRAITS) {
    const v = o.traits[id] as MechTrait | undefined;
    if (v !== undefined) return v;
  }
  return undefined;
}

/** The record with the state of its mechanism replaced; the same record without one. */
export function withState(o: SceneObject, state: MechState): SceneObject {
  const m = mechOf(o);
  return m === undefined ? o : { ...o, traits: { ...o.traits, [m.id]: { ...(o.traits[m.id] as object), state: { ...state } } } };
}

/** The behaviours of a mechanism `m` standing in `state`: what an object without other behaviours carries. */
export function mechTraits(m: Mech, state: MechState): Traits {
  const t = traitOfMech(m, state);
  return { [t.id]: t.value };
}

export const MECH = {
  /** How long a door swings, ms. */
  DOOR_MS: 900,
  /** How long a lever turns, ms. */
  LEVER_MS: 400,
  /** The length of a glide between named states, ms. */
  MS: [100, 10_000] as const,
  /** Named states of one object. */
  STATES: [2, 8] as const,
  /** Characters of the id of a named state. */
  ID_MAX: 24,
} as const;

const DOOR_STATES = ['closed', 'open', 'locked'] as const;
const LEVER_STATES = ['up', 'down'] as const;

/** Every state the mechanism may stand in, the first being the one it is built in. A door's 'broken' is its wreck. */
export function statesOf(m: Mech): string[] {
  if (m.kind === 'states') return m.states.map((s) => s.id);
  return m.kind === 'lever' ? [...LEVER_STATES] : [...DOOR_STATES];
}

export function initialOf(m: Mech): string {
  return statesOf(m)[0];
}

/** What a player may know of a state: a locked door looks closed. */
export function publicState(v: string): string {
  return v === 'locked' ? 'closed' : v;
}

/** The state of a new mechanism, from `now`. */
export function freshState(m: Mech, now: number): MechState {
  const v = initialOf(m);
  return { v, from: v, since: now };
}

/** Whether a mechanism looks exactly as built and nothing about it plays: its first state, also before the last change. */
export function isRest(m: Mech, st: MechState): boolean {
  const first = initialOf(m);
  return publicState(st.v) === first && publicState(st.from) === first;
}

/** The state an object is in now, 'broken' for a broken door; null without states. */
export function stateNow(o: Traited & Pick<SceneObject, 'wreck'>): string | null {
  const m = mechOf(o);
  if (m === undefined) return null;
  if (o.wreck !== null && (m.mech.kind === 'door' || m.mech.kind === 'cage')) return 'broken';
  return m.state.v;
}

const isDoor = (m: Mech) => m.kind === 'door' || m.kind === 'cage';

/**
 * The state after going to `to` at `at`. A change nobody but the game master can see (closed and locked) keeps the
 * moment and the state before of the last visible change, so a player's view of the object stays exactly as it was.
 */
export function stepTo(st: MechState, to: string, at: number): MechState {
  if (publicState(st.v) === publicState(to)) return { v: to, from: st.from, since: st.since };
  return { v: to, from: st.v, since: at };
}

/**
 * The object `id` goes to state `to` at the server moment `at`; a lever takes its target along in the same change.
 * `ids`: the records that changed, none when it stood in `to` already. 'bad-input': it has no states or no such state;
 * 'broken': a broken door, which stands open until mended.
 */
export function setState(f: ObjectsFile, id: Id, to: string, at: number): { file: ObjectsFile; ids: Id[] } | 'not-found' | 'bad-input' | 'broken' {
  const o = f.objects.find((x) => x.id === id);
  if (o === undefined) return 'not-found';
  const m = mechOf(o);
  if (m === undefined || !statesOf(m.mech).includes(to)) return 'bad-input';
  if (o.wreck !== null && isDoor(m.mech)) return 'broken';
  if (m.state.v === to) return { file: f, ids: [] };
  const next = new Map<Id, SceneObject>([[id, withState(o, stepTo(m.state, to, at))]]);
  const link = m.mech.kind === 'lever' ? m.mech.link : undefined;
  if (link !== undefined && link.target !== id) {
    const t = f.objects.find((x) => x.id === link.target);
    const tm = t === undefined ? undefined : mechOf(t);
    const want = to === 'down' ? link.down : link.up;
    if (t !== undefined && tm !== undefined && !(t.wreck !== null && isDoor(tm.mech)) && tm.state.v !== want && statesOf(tm.mech).includes(want)) {
      next.set(t.id, withState(t, stepTo(tm.state, want, at)));
    }
  }
  return { file: { ...f, objects: f.objects.map((x) => next.get(x.id) ?? x) }, ids: [...next.keys()] };
}

// ── The pose ─────────────────────────────────────────────────────────────────

/**
 * How a mechanism stands apart from where it is built, in its own frame: turned by `angle` radians about the axis
 * along own `axis` through `hinge`, then moved by `t`.
 */
export interface MechOffset { t: Vec3; angle: number; axis: 'x' | 'y' | 'z'; hinge: Vec3 }

/** The pose of state `v`, held. */
export function offsetOf(m: Mech, v: string): MechOffset {
  switch (m.kind) {
    case 'door':
    case 'cage':
      return { t: [0, 0, 0], angle: v === 'open' ? m.angle : 0, axis: 'y', hinge: [m.hinge[0], 0, m.hinge[1]] };
    case 'lever':
      return { t: [0, 0, 0], angle: v === 'down' ? m.angle : 0, axis: m.axis, hinge: [m.hinge[0], m.hinge[1], m.hinge[2]] };
    case 'states': {
      const s = m.states.find((x) => x.id === v);
      const t: Vec3 = s?.p ? [s.p[0], s.p[1], s.p[2]] : [0, 0, 0];
      if (s?.tilt !== undefined) return { t, angle: s.tilt.angle, axis: s.tilt.axis, hinge: [s.tilt.hinge[0], s.tilt.hinge[1], s.tilt.hinge[2]] };
      return { t, angle: s?.ry ?? 0, axis: 'y', hinge: [0, 0, 0] };
    }
  }
}

/** How long the ready animation of a change runs, ms. */
export function durationOf(m: Mech): number {
  if (m.kind === 'lever') return MECH.LEVER_MS;
  if (m.kind === 'states') return m.ms;
  return MECH.DOOR_MS;
}

/** Whether the animation of the last change still runs at `now`. */
export function moving(m: Mech, st: MechState, now: number): boolean {
  return st.from !== st.v && now < st.since + durationOf(m);
}

const ease = (k: number) => k * k * (3 - 2 * k);

/** The pose at the server moment `now`: `from` until `since`, eased to `v` over the length of the kind, `v` after. */
export function offsetAt(m: Mech, st: MechState, now: number): MechOffset {
  const b = offsetOf(m, st.v);
  if (st.from === st.v) return b;
  const a = offsetOf(m, st.from);
  const k = ease(Math.min(1, Math.max(0, (now - st.since) / durationOf(m))));
  if (k >= 1) return b;
  return {
    t: [a.t[0] + (b.t[0] - a.t[0]) * k, a.t[1] + (b.t[1] - a.t[1]) * k, a.t[2] + (b.t[2] - a.t[2]) * k],
    angle: a.angle + (b.angle - a.angle) * k,
    // a glide between a tilt and an upright state turns about the tilt's axis
    axis: b.angle === 0 && a.angle !== 0 ? a.axis : b.axis,
    hinge: b.angle === 0 && a.angle !== 0 ? a.hinge : b.hinge,
  };
}

/** Ground [x, z] of an own-frame point turned by `ry` about +Y, as three.js turns an object. */
function turn(x: number, z: number, ry: number): [number, number] {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  return [x * c + z * s, -x * s + z * c];
}

type Posed = Pick<SceneObject, 'p' | 'ry' | 's'> & Traited;

/**
 * The pose `p`, `ry`, `s` the object stands at in its end state, as the footprint rules take it: a shape's own frame at
 * `p`, a piece's about its pivot. Turns about a horizontal axis (a lever) leave the footprints as they are.
 */
export function restPose(o: Posed): { p: Vec3; ry: number; s: number } {
  const base = { p: [o.p[0], o.p[1], o.p[2]] as Vec3, ry: o.ry, s: o.s };
  const m = mechOf(o);
  if (m === undefined) return base;
  const off = offsetOf(m.mech, m.state.v);
  const angle = off.axis === 'y' ? off.angle : 0;
  const h = off.hinge;
  const [ax, az] = turn(o.s * (h[0] + off.t[0]), o.s * (h[2] + off.t[2]), o.ry);
  const [bx, bz] = turn(o.s * h[0], o.s * h[2], o.ry + angle);
  return { p: [o.p[0] + ax - bx + 0, o.p[1] + o.s * off.t[1] + 0, o.p[2] + az - bz + 0], ry: o.ry + angle, s: o.s };
}

/** What the state says of stopping figurines: false for a named state that stops nobody; null: the record's `solid` holds. */
export function solidIn(o: Traited): boolean | null {
  const m = mechOf(o);
  if (m?.mech.kind !== 'states') return null;
  const v = m.state.v;
  const s = m.mech.states.find((x) => x.id === v);
  return s?.solid === false ? false : null;
}

/** A box turned about +Y: its middle and half sizes in world metres, its turn in radians. */
export interface SightBox { c: Vec3; half: Vec3; ry: number }

/**
 * What hides the view behind the object in its end state, for the fog of war: its own-frame box `min`..`max` moved as
 * the object stands. `origin`: the world point of its own frame as built (a piece's pivot; [0, 0, 0] for a shape).
 * null when the state lets the view through: an open or broken door, a lever, a named state with `sight` false; and for
 * an object without states, whose body the fog judges by itself.
 */
export function sightBox(o: Posed & Pick<SceneObject, 'wreck'>, frame: { origin: Vec3; min: Vec3; max: Vec3 }): SightBox | null {
  const m = mechOf(o);
  if (m === undefined || o.wreck !== null) return null;
  const v = m.state.v;
  if (isDoor(m.mech) && v === 'open') return null;
  if (m.mech.kind === 'lever') return null;
  if (m.mech.kind === 'states' && m.mech.states.find((x) => x.id === v)?.sight === false) return null;
  return orientedBox(o, frame);
}

/**
 * The own-frame box `min`..`max` of an object as it stands in its end state: middle and half sizes in world metres and
 * its turn. `origin`: the world point of its own frame as built (a piece's pivot; [0, 0, 0] for a shape).
 */
export function orientedBox(o: Posed, frame: { origin: Vec3; min: Vec3; max: Vec3 }): SightBox {
  const pose = restPose(o);
  const c: Vec3 = [(frame.min[0] + frame.max[0]) / 2, (frame.min[1] + frame.max[1]) / 2, (frame.min[2] + frame.max[2]) / 2];
  const [cx, cz] = turn(pose.s * c[0], pose.s * c[2], pose.ry);
  const half: Vec3 = [pose.s * (frame.max[0] - frame.min[0]) / 2, pose.s * (frame.max[1] - frame.min[1]) / 2, pose.s * (frame.max[2] - frame.min[2]) / 2];
  return {
    c: [frame.origin[0] + pose.p[0] + cx + 0, frame.origin[1] + pose.p[1] + pose.s * c[1] + 0, frame.origin[2] + pose.p[2] + cz + 0],
    half,
    ry: pose.ry,
  };
}
