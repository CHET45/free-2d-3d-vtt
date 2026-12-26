// What «Настроить уровень» (level-editor.ts) shows of a draft over the level as it stands: the level itself is built anew
// only once it is saved. What is drawn of it turns and stands up as the draft says and its roof is cut there; it keeps its
// size, and the cells and the person at the entrance are drawn in the size it will have, so beside them it looks as big as
// it will be; every door shows how it opens.

import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import { floorsOf } from '../level3d/plan.ts';
import type { Hit, Storey } from '../level3d/plan.ts';
import { levelMatrix, tipMatrix } from '../level3d/scene.ts';
import type { LevelFound } from '../level3d/scene.ts';
import { doorEnds, placeLevel, tipped, tippedBox } from '../../shared/level.ts';
import type { Box3, LevelFloor, LevelSetup } from '../../shared/level.ts';
import type { Vec3 } from '../../shared/model.ts';
import { doorAmong, metresUp, roofOf, tippedSince } from './level-draft.ts';
import type { LevelDraft } from './level-draft.ts';

/** A cell, five feet, and a person, metres. */
export const CELL = 1.5;
export const TALL = 1.8;
/** What is drawn on a floor lies this far over it. */
const LIFT = 0.04;
/** What reaches this little over the roof's height stays: the tops of the walls. */
const SEAM = 0.03;
/** Round the entrance the floor goes on: at this distance, up to so much higher or lower, metres. */
const ROUND = 0.3;
const STEP = 0.6;
const [ACCENT, OPEN, SHUT, FLOOR, PLACE] = [0xffd166, 0x5ad18a, 0xe0486c, 0x7cc4ff, 0xc79bff];
/** The ceiling of a storey hangs so much under the next floor where the page has not found it, metres. */
const SLAB = 0.4;

/** What the page found by itself of the level as the draft has it, or will soon. */
export interface LevelGuess {
  /** Metres over the lowest point of a level of this `scale`; null: there is no roof. */
  roof: number | null;
  /** The storeys it seems to have, metres as the roof; null: not looked for yet. */
  storeys: readonly Storey[] | null;
  scale: number;
  /** The units of the file; null: where it is now. */
  entry: Vec3 | null;
}

/** What of the level the GM has in hand, by its id. */
export interface Chosen { door?: string; floor?: string; place?: string }

export interface LevelPreview {
  /** Those over the storey in hand are cut off. */
  show(draft: LevelDraft, chosen: Chosen, guess: LevelGuess): void;
  /** A person can stand there: the place under a point of the page in the units of the file, or null. */
  floorAt(x: number, y: number): Vec3 | null;
  /** Where a point of the file is drawn now. */
  place(p: Vec3): Vec3;
  /** The part of a door's size under a point of the page. */
  partAt(x: number, y: number): string | null;
  dispose(): void;
}

type Host = Pick<AppContext, 'veilPlaces' | 'scene' | 'built' | 'renderer' | 'rig' | 'state' | 'onToggle' | 'setToggle' | 'spawnPoint' | 'shownAt' | 'markDirty' | 'markShadows'>;

export function createLevelPreview(ctx: Host, saved: LevelSetup, found: LevelFound): LevelPreview {
  const now = levelMatrix(placeLevel(saved), saved.scale);
  const unbuilt = now.clone().invert();
  const entry = ctx.spawnPoint().applyMatrix4(unbuilt).toArray();
  const bodies = [...ctx.built.levels.map((l) => l.group), ctx.built.roof];
  const stood = bodies.map((b) => ({ matrix: b.matrix.clone(), auto: b.matrixAutoUpdate }));
  let draft: LevelDraft | null = null;
  let chosen: Chosen = {};
  let guess: LevelGuess = { roof: found.roof, storeys: found.storeys, scale: saved.scale, entry: null };
  /** From the units of the file to the world as it is drawn, turned and stood up, and the way back. */
  let shown = now;
  let back = unbuilt;
  /** Quarter turns the draft stood the model up by. */
  let tips = 0;
  const boxAt = (box: Box3): Box3 => (tips === 0 ? box : tippedBox(box, tips));
  const height = (): number => (draft && roofOf(draft, guess.roof, guess.scale)) ?? Infinity;
  /** The storey in hand, or the one that what is in hand stands on; -1: none. */
  function storeyInHand(floors: readonly LevelFloor[]): number {
    if (chosen.floor !== undefined) return floors.findIndex((f) => f.id === chosen.floor);
    const part = found.parts.get(draft?.doors.find((d) => d.id === chosen.door)?.node ?? '');
    const foot = draft?.places?.find((p) => p.id === chosen.place)?.at[1] ?? (part && boxAt(part).min[1]);
    return foot === undefined || !draft ? -1 : Math.max(0, floors.filter((f) => (f.y - foot) * draft!.scale < 0.5).length - 1);
  }
  /** What lies over it is not of the storey in hand, metres of the draft. */
  function lid(): number {
    const { floors = [] } = draft ?? {};
    const i = storeyInHand(floors);
    const over = floors[i + 1];
    if (!draft || i < 0 || over === undefined) return Infinity;
    const y = metresUp(draft, over.y);
    const k = draft.scale / guess.scale;
    const slab = guess.storeys?.find((s) => Math.abs(s.y * k - y) < 0.5);
    return (slab ? slab.under * k : y - SLAB) - SEAM;
  }
  /** The height the level is cut at in the world as it is drawn: by the storey in hand always, by the roof with the cutaway. */
  const cutNow = (): number => (draft ? Math.min(lid(), ctx.state.cutaway ? height() : Infinity) * saved.scale / draft.scale : Infinity);

  const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  const cut = new Set<THREE.Material>();
  for (const body of bodies) body.traverse((o) => { if (o instanceof THREE.Mesh) for (const m of [o.material].flat() as THREE.Material[]) cut.add(m); });
  const clipped = ctx.renderer.localClippingEnabled;
  ctx.renderer.localClippingEnabled = true;
  const cutaway = ctx.state.cutaway;
  ctx.setToggle('cutaway', true);
  /** A roof taken off as built would leave a hole where the draft has it higher. */
  const roof = (): void => { ctx.built.roof.visible = ctx.shownAt(Infinity) && (!ctx.state.cutaway || tips !== 0 || cutNow() > (found.roof ?? Infinity) + SEAM); };
  function stand(): void {
    if (!draft) return;
    tips = tippedSince(draft, saved);
    shown = levelMatrix(placeLevel({ ...draft, scale: saved.scale }), saved.scale);
    back = shown.clone().invert();
    const move = shown.clone().multiply(tipMatrix(tips)).multiply(unbuilt);
    bodies.forEach((b, i) => {
      b.matrixAutoUpdate = false;
      b.matrix.multiplyMatrices(move, stood[i].matrix);
      b.updateMatrixWorld(true);
    });
  }
  // the labels stand where the places are now, not where the draft has them
  ctx.veilPlaces(() => true);
  const offs = [ctx.onToggle((id) => { if (id === 'cutaway' || id.startsWith('level:')) draw(); })];

  const group = new THREE.Group();
  group.name = 'level-preview';
  ctx.scene.add(group);
  const clear = (): void => {
    group.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.LineSegments)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
    group.clear();
  };
  const put = (o: THREE.Object3D, matrix: THREE.Matrix4, order = 3): void => {
    o.matrixAutoUpdate = false;
    o.matrix.copy(matrix);
    o.renderOrder = order;
    group.add(o);
  };
  const look = (color: number, opacity: number): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });

  function draw(): void {
    if (!draft) return;
    clear();
    const next = placeLevel(draft);
    /** From the world as it will be to the world as it is drawn. */
    const seen = shown.clone().multiply(levelMatrix(next, draft.scale).invert());
    const at = new THREE.Vector3(...next.at(draft.entry ?? guess.entry ?? tipped(entry, tips)));

    const [w, , d] = next.size;
    const lines: number[] = [];
    for (let x = 0; x <= w + 1e-6; x += CELL) lines.push(x, at.y + LIFT, 0, x, at.y + LIFT, d);
    for (let z = 0; z <= d + 1e-6; z += CELL) lines.push(0, at.y + LIFT, z, w, at.y + LIFT, z);
    const cells = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    put(new THREE.LineSegments(cells, new THREE.LineBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.45, depthWrite: false })), seen, 2);
    const person = new THREE.CapsuleGeometry(0.22, TALL - 0.44, 4, 16).translate(at.x, at.y + TALL / 2, at.z);
    put(new THREE.Mesh(person, look(ACCENT, 0.75)), seen);
    put(new THREE.Mesh(new THREE.RingGeometry(0.34, 0.46, 32).rotateX(-Math.PI / 2).translate(at.x, at.y + LIFT, at.z), look(ACCENT, 0.9)), seen);

    // round the level at the height of every floor, the one in hand laid out whole
    for (const f of draft.floors ?? []) {
      const y = metresUp(draft, f.y) + LIFT;
      const ring = [[0, 0], [w, 0], [w, d], [0, d]].flatMap(([x, z], i, all) => [x, y, z, all[(i + 1) % 4][0], y, all[(i + 1) % 4][1]]);
      const edge = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(ring, 3));
      put(new THREE.LineSegments(edge, new THREE.LineBasicMaterial({ color: FLOOR, transparent: true, depthTest: false, depthWrite: false })), seen);
      if (f.id === chosen.floor) put(new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(w / 2, y, d / 2), look(FLOOR, 0.16)), seen, 2);
    }

    for (const p of draft.places ?? []) {
      const [x, y, z] = next.at(p.at);
      const mine = p.id === chosen.place;
      const colour = look(PLACE, mine ? 1 : 0.6);
      put(new THREE.Mesh(new THREE.RingGeometry(0.22, 0.34, 32).rotateX(-Math.PI / 2).translate(x, y + LIFT, z), colour), seen);
      put(new THREE.Mesh(new THREE.ConeGeometry(mine ? 0.2 : 0.14, 0.45, 16).rotateX(Math.PI).translate(x, y + 0.75, z), colour.clone()), seen);
    }

    for (const door of draft.doors) {
      const part = found.parts.get(door.node);
      if (!part) continue;
      const box = boxAt(part);
      const [hx, hz] = door.hinge;
      const [a, b] = doorEnds(box);
      const [ex, ez] = Math.hypot(a[0] - hx, a[1] - hz) > Math.hypot(b[0] - hx, b[1] - hz) ? a : b;
      const y = box.min[1] + LIFT / draft.scale;
      const steps = 24;
      const points = [hx, y, hz];
      const corners: number[] = [];
      for (let i = 0; i <= steps; i++) {
        const turn = (door.angle * Math.PI / 180) * (i / steps);
        const [c, s] = [Math.cos(turn), Math.sin(turn)];
        points.push(hx + (ex - hx) * c + (ez - hz) * s, y, hz + (ez - hz) * c - (ex - hx) * s);
        if (i > 0) corners.push(0, i, i + 1);
      }
      const fan = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)).setIndex(corners);
      put(new THREE.Mesh(fan, look(door.free ? OPEN : SHUT, door.id === chosen.door ? 0.75 : 0.35)), shown);
      const post = new THREE.CylinderGeometry(0.05, 0.05, 1).scale(1 / saved.scale, box.max[1] - box.min[1], 1 / saved.scale).translate(hx, (box.min[1] + box.max[1]) / 2, hz);
      put(new THREE.Mesh(post, look(door.free ? OPEN : SHUT, door.id === chosen.door ? 1 : 0.6)), shown);
    }

    const y = cutNow();
    const off = Number.isFinite(y);
    plane.constant = y + SEAM;
    for (const m of cut) {
      m.clippingPlanes = off ? [plane] : null;
      m.clipShadows = off;
    }
    roof();
    ctx.markShadows();
    ctx.markDirty();
  }

  const rays = new THREE.Raycaster();
  /** The first surface under a point of the page that the draft leaves in place. */
  function surfaceAt(x: number, y: number): THREE.Intersection | undefined {
    rays.ray.copy(ctx.rig.rayAt(x, y));
    const top = cutNow() + SEAM;
    return rays.intersectObjects(bodies.filter((b) => b.visible), true).find((h) => h.point.y <= top);
  }

  const facing = (h: THREE.Intersection): number => (h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld).y : 0);
  const FAR = 1e4;
  /** All that lies over and under a spot, the highest first, metres of the draft. */
  function columnAt(x: number, z: number, metre: number): Hit[] {
    rays.set(new THREE.Vector3(x, FAR, z), new THREE.Vector3(0, -1, 0));
    const tops = rays.intersectObjects(bodies, true).filter((h) => facing(h) > 0.01).map((h) => ({ y: h.point.y / metre, up: true }));
    rays.set(new THREE.Vector3(x, -FAR, z), new THREE.Vector3(0, 1, 0));
    const undersides = rays.intersectObjects(bodies, true).filter((h) => facing(h) < -0.01).map((h) => ({ y: h.point.y / metre, up: false }));
    return [...tops, ...undersides].sort((a, b) => b.y - a.y);
  }

  return {
    show(next, hand, found) {
      draft = next;
      chosen = hand;
      guess = found;
      stand();
      draw();
    },
    floorAt(x, y) {
      const hit = surfaceAt(x, y);
      if (!draft || !hit || facing(hit) < 0.55) return null;
      const metre = saved.scale / draft.scale;
      const { x: at, y: over, z } = hit.point;
      const floor = over / metre;
      // the same as the page asks of a place it finds itself, and not the top of a wall or a rail: there the floor ends on both sides
      if (!floorsOf(columnAt(at, z, metre), height()).some((h) => Math.abs(h - floor) < 0.01)) return null;
      let ends = 0;
      for (let k = 0; k < 8; k++) {
        const [dx, dz] = [Math.cos(k * Math.PI / 4), Math.sin(k * Math.PI / 4)].map((v) => v * ROUND * metre);
        if (!columnAt(at + dx, z + dz, metre).some((h) => h.up && Math.abs(h.y - floor) <= STEP)) ends++;
      }
      return ends > 4 ? null : hit.point.applyMatrix4(back).toArray();
    },
    place: (p) => new THREE.Vector3(...p).applyMatrix4(shown).toArray(),
    partAt(x, y) {
      const end = surfaceAt(x, y)?.distance ?? Infinity;
      const ray = rays.ray.clone().applyMatrix4(back);
      const taken = new Set(draft?.doors.map((d) => d.node));
      const hits = [...found.parts].flatMap(([node, part]) => {
        const box = boxAt(part);
        const at = taken.has(node) ? null : ray.intersectBox(new THREE.Box3(new THREE.Vector3(...box.min), new THREE.Vector3(...box.max)), new THREE.Vector3());
        const far = at ? at.applyMatrix4(shown).distanceTo(rays.ray.origin) : Infinity;
        // a door behind a wall is not the one clicked; what is drawn of it may stand a little deeper than its box
        return far <= end + 0.05 ? [{ node, box, far }] : [];
      });
      return doorAmong(hits, draft?.scale ?? saved.scale);
    },
    dispose() {
      for (const off of offs) off();
      ctx.veilPlaces(null);
      draft = null;
      for (const m of cut) {
        m.clippingPlanes = null;
        m.clipShadows = false;
      }
      bodies.forEach((b, i) => {
        b.matrix.copy(stood[i].matrix);
        b.matrixAutoUpdate = stood[i].auto;
        b.updateMatrixWorld(true);
      });
      ctx.renderer.localClippingEnabled = clipped;
      clear();
      group.removeFromParent();
      ctx.setToggle('cutaway', cutaway);
      ctx.built.roof.visible = !cutaway && ctx.shownAt(Infinity);
      ctx.markShadows();
      ctx.markDirty();
    },
  };
}
