// The party came with the table from the scene before (server/party.ts). On a scene of code the server knows no floor, so
// the pages find a spot for each figurine: round the entrance of the scene, on the same floor, with nothing between,
// apart from each other and from whoever stands there. Every page counts the whole party in one order, so that two that
// come at once choose the same, and a player's sends the spots of his own. A flat map needs none of it, its server does this.

import * as THREE from 'three';
import type { Id, Vec3 } from '../../shared/model.ts';
import type { AppContext } from '../app.ts';
import type { SessionSocket } from './protocol.ts';
import { PART_HIDDEN_LAYER } from '../parts.ts';
import { clusterOffsets, freeSpot } from '../table/state/geometry.ts';

/** Between the middles of two figurines of ordinary size, metres; a large one takes its share more. */
const GAP = 0.9;
/** Five rings round the entrance. */
const SPOTS = 91;
/** The floor of the entrance goes on by a step up or down of this much, metres. */
const STEP = 0.6;
/** How high over the floor the way is looked along, and how much room a body needs beside it, metres. */
const WAIST = 0.5;
const BODY = 0.35;

/** Somebody who stands or is to stand; `size`: against an ordinary figurine. */
export interface Stander { p: Vec3; size: number }

export interface Ground {
  /** The floor for feet under a point, or null. */
  floor(p: Vec3): Vec3 | null;
  /** Nothing solid stands from one point to the other. */
  open(from: Vec3, to: Vec3): boolean;
}

const lifted = ([x, y, z]: Vec3): Vec3 => [x, y + WAIST, z];

/** A spot for each of `sizes`, in their order. Where nothing round the entrance will do, apart from the others all the same. */
export function spotsRound(home: Vec3, sizes: readonly number[], there: readonly Stander[], ground: Ground): Vec3[] {
  const taken = [...there];
  /** Asked once for each place, and only as far out as the party needs. */
  const asked = new Map<number, Vec3 | null>();
  const offsets = clusterOffsets(SPOTS, GAP);
  const good = (i: number): Vec3 | null => {
    const known = asked.get(i);
    if (known !== undefined) return known;
    const [dx, dz] = offsets[i];
    const p = ground.floor([home[0] + dx, home[1], home[2] + dz]);
    const ok = p !== null && Math.abs(p[1] - home[1]) <= STEP && (i === 0 || ground.open(lifted(home), lifted(p)))
      && [[BODY, 0], [-BODY, 0], [0, BODY], [0, -BODY]].every(([x, z]) => ground.open(lifted(p), lifted([p[0] + x, p[1], p[2] + z])));
    asked.set(i, ok ? p : null);
    return ok ? p : null;
  };
  return sizes.map((size) => {
    const apart = (p: Vec3): boolean => taken.every((s) => Math.hypot(s.p[0] - p[0], s.p[1] - p[1], s.p[2] - p[2]) >= GAP * (Math.max(1, s.size) + Math.max(1, size)) / 2 - 1e-6);
    let spot: Vec3 | null = null;
    for (let i = 0; i < SPOTS && spot === null; i++) {
      const [dx, dz] = offsets[i];
      if (apart([home[0] + dx, home[1], home[2] + dz])) spot = good(i);
    }
    if (spot === null) {
      const p = freeSpot(home, taken.map((s) => s.p));
      spot = ground.floor(p) ?? p;
    }
    taken.push({ p: spot, size });
    return spot;
  });
}

/** What a ray meets in the scene as it is drawn: a wall cut away for the camera still has its foot. */
export function groundOf(ctx: AppContext): Ground {
  const ray = new THREE.Raycaster();
  ray.camera = ctx.rig.camera;
  ray.layers.set(0);
  ray.layers.enable(PART_HIDDEN_LAYER);
  const targets = [...ctx.built.levels.map((l) => l.group), ctx.built.scenery];
  const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
  const stands = (hit: THREE.Intersection): boolean => {
    if (!(hit.object instanceof THREE.Mesh) || ctx.built.skip.includes(hit.object)) return false;
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) if (!o.visible) return false;
    return true;
  };
  return {
    floor(p) {
      const g = ctx.groundBelow(a.set(...p), STEP, { feet: true });
      return g ? [g.x, g.y, g.z] : null;
    },
    open(from, to) {
      a.set(...from);
      b.set(...to).sub(a);
      ray.far = b.length();
      ray.set(a, b.normalize());
      return !ray.intersectObjects(targets, true).some(stands);
    },
  };
}

/** `scene`: the one this page was built for: a page of the scene before is about to load anew and answers nothing. */
export function attachParty(ctx: AppContext, socket: SessionSocket, scene: string, ground?: Ground): void {
  socket.on('snapshot', (s) => {
    if (s.scene !== scene || !s.party?.length) return;
    const size = (char: Id): number => s.table.chars.find((c) => c.id === char)?.look?.scale ?? 1;
    // the hidden ones last: a gap among the others would tell of them, and so would a step aside from a hidden enemy
    const party = [...s.party].sort((x, y) => Number(x.hidden === true) - Number(y.hidden === true));
    const there = s.table.tokens.filter((t) => t.hidden !== true).map((t) => ({ p: t.p, size: size(t.char) }));
    const home = ctx.spawnPoint();
    const spots = spotsRound([home.x, home.y, home.z], party.map((x) => size(x.char)), there, ground ?? groundOf(ctx));
    const to = party.map((x, i) => ({ char: x.char, p: spots[i] }))
      .filter((x) => s.table.chars.find((c) => c.id === x.char)?.view !== 'card');
    if (to.length > 0) socket.emit('party:land', { to }, () => {});
  });
}
