// Carrying on one page: the reader of shared/objects/carry.ts over what the store holds, with the bases of the page's
// own build (the same frames the GM page sends the server as the sight geometry, engine/sight.ts) and, for a figurine
// that carries things, where the token layer draws it now (a glide, a drag). Public code.
//
// A carried record already stands, in what the server sends, where its carrier rests; a page draws it elsewhere only
// while its carrier is on its way (`ridePose`): a timed move of an object in the chain, or a figurine drawn elsewhere
// than the record has it (a drag, a glide, a move the server has not settled yet). Then every frame takes its pose
// afresh from the carrier's, and the layer asks for frames only while that lasts.

import * as THREE from 'three';
import type { AppContext } from '../../app.ts';
import type { Carrier, Id, Pose, Vec3 } from '../../../shared/model.ts';
import { basesOf, chainOf, objectPoseAt } from '../../../shared/objects/carry.ts';
import type { CarryRead } from '../../../shared/objects/carry.ts';
import { motionRuns, wrapAngle } from '../../../shared/objects/motion.ts';
import type { FrameSource } from '../../../shared/sight/occluders.ts';
import { sightFrames } from '../../sight.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { tokenLayer } from '../tokens/attach.ts';
import { billboardAngles } from '../tokens/math.ts';

/** Metres and radians by which a carried record drawn away from where its record stands counts as riding: past the grid. */
const AWAY = 1e-3;

export interface PageCarry {
  readonly read: CarryRead;
  readonly frames: FrameSource;
  /**
   * Where a carried record is drawn at `now` while a carrier above it is on its way; null when it stands where its
   * record says (nothing carries it, nothing above it moves, or its carrier cannot be placed).
   */
  ridePose(o: CarriedView, now: number): Pose | null;
  /**
   * Where a carried record is drawn at `now` in the hand of a flat picture (a standee), which turns to the camera; null
   * when no picture holds it. Drawn apart from the batches and placed again whenever the camera turns (`turned`).
   */
  cardPose(o: CarriedView, now: number): Pose | null;
  /** Whether what holds it is a figurine an effect has made invisible: it is not drawn then either. */
  away(o: CarriedView): boolean;
  /** Whether the camera's heading changed since the last call: the things in pictures' hands are placed again. */
  turned(): boolean;
}

type CarriedView = NonNullable<ReturnType<CarryRead['object']>>;

const framesOf = new WeakMap<AppContext, FrameSource>();

/** The frames of the things of this page's build, by key; the scene's origin. Built once per page. */
export function pageFrames(ctx: AppContext): FrameSource {
  let src = framesOf.get(ctx);
  if (src === undefined) {
    // a page without a build (a test's stand-in) has no frames: no piece is carried or carries on it
    const built = ctx.built as AppContext['built'] | undefined;
    const o = built?.origin ?? new THREE.Vector3();
    const mm = (n: number) => Math.round(n * 1000) / 1000 + 0;
    const frames = built && ctx.pieces ? sightFrames(ctx.pieces, built) : [];
    src = { origin: [mm(o.x), mm(o.y), mm(o.z)], frames: new Map(frames.map((f) => [f.key, f])) };
    framesOf.set(ctx, src);
  }
  return src;
}

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();

/** The carrying of this page: the store's records, the page's bases, the figurines as the token layer draws them. */
export function pageCarry(table: Table): PageCarry {
  const { ctx, store } = table;
  const frames = pageFrames(ctx);
  const bases = basesOf(frames);
  /** Where the token layer draws a figurine now; null when it has none. */
  const drawn = (id: Id): { p: Vec3; ry: number; up: Vec3 } | null => {
    const h = tokenLayer(ctx)?.manager.handle(id);
    if (!h || !h.alive) return null;
    const f = h.feet(v1, false);
    const n = h.up(v2);
    return { p: [f.x, f.y, f.z], ry: h.facing(), up: [n.x, n.y, n.z] };
  };
  const read: CarryRead = {
    object(id) {
      const v = store.object(id);
      return v === undefined || v.view === 'absent' ? undefined : v;
    },
    token: (id) => store.token(id),
    bases,
    shown: drawn,
    // a rig draws its own hand (the curse's palm): what it holds follows that, never a second fixed point
    hand: (id) => tokenLayer(ctx)?.manager.rigHand(id) ?? null,
  };
  const angles = { azimuth: 0, tilt: 0 };
  const heading = (): number => billboardAngles(ctx.rig.camera, angles).azimuth;
  const withCards: CarryRead = { ...read, card: (id) => (tokenLayer(ctx)?.manager.isCard(id) ? heading() : null) };
  let lastHeading = Number.NaN;
  return {
    read,
    frames,
    ridePose(o, now) {
      // a move of its own (a throw into a hand) goes through the world: the layer plays it as any timed move
      if (o.carrier === undefined || motionRuns(o.motion, now)) return null;
      const chain = chainOf(read, o.carrier);
      const moving = chain.some((x) => x.kind === 'object' && motionRuns(read.object(x.id)?.motion, now));
      if (!moving && !chain.some((x) => x.kind === 'token')) return null;
      const at = objectPoseAt(read, o, now);
      if (at === null) return null;
      if (moving) return at;
      const off = Math.max(Math.abs(at.p[0] - o.p[0]), Math.abs(at.p[1] - o.p[1]), Math.abs(at.p[2] - o.p[2]), Math.abs(wrapAngle(at.ry - o.ry)));
      return off > AWAY ? at : null;
    },
    cardPose(o, now) {
      if (o.carrier === undefined || motionRuns(o.motion, now)) return null;
      const held = chainOf(read, o.carrier).some((x) => x.kind === 'token' && withCards.card?.(x.id) !== null);
      return held ? objectPoseAt(withCards, o, now) : null;
    },
    away: (o) => chainOf(read, o.carrier).some((x) => x.kind === 'token' && tokenLayer(ctx)?.manager.handle(x.id)?.drawn?.()?.visible === false),
    turned() {
      const h = heading();
      if (h === lastHeading) return false;
      lastHeading = h;
      return true;
    },
  };
}

/** Whether the chain of carriers above a record holds the figurine `id`. */
export function carriedBy(read: CarryRead, c: Carrier | undefined, id: Id): boolean {
  return chainOf(read, c).some((x) => x.kind === 'token' && x.id === id);
}
