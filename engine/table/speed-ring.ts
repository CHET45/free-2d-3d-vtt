// «Круг скорости»: on the floor round the selected figurine, or the one in hand, how far its speed
// still takes it in this round, BG3-style; while it is dragged or carried, a line in its distance read-out of what is
// left or how far it goes over. Never a limit: a figurine goes wherever it is put. Shown only on a screen that may move the figurine
// (its owner, the GM), so the ring of a figurine a player does not get is never drawn for him. The area stops at the walls
// of the scene (scene-sight.ts), at its closed doors and other things as high as a wall, where an upper floor ends, and
// where a player's party never looked: its edge must not draw a room nobody has seen. A straight line from the spot; a
// way round a corner is not looked for.
// Local: nothing is sent; what a figurine spent is what this page saw (state/stride.ts).

import * as THREE from 'three';
import { NO_WAY, wayOf } from '../../shared/diagonal.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import type { TokenMove } from '../../shared/protocol.ts';
import type { AppContext } from '../app.ts';
import { hintsNow, onHints } from '../settings/hints.ts';
import { measureNow } from '../settings/measure.ts';
import { levelHit } from '../../shared/objects/blockers.ts';
import type { Blocker } from '../../shared/objects/blockers.ts';
import { sceneFogOf } from '../scene-fog/attach.ts';
import { solidsOf } from './objects/blocking.ts';
import { sceneWalls } from './scene-sight.ts';
import type { SceneWalls } from './scene-sight.ts';
import { hasSheet } from './state/read.ts';
import { createStrideLog, reachOutline, speedRing, strideRound } from './state/stride.ts';
import type { SpeedRing } from './state/stride.ts';
import type { Table3D as Table } from './stage3d.ts';
import { tokenLayer } from './tokens/attach.ts';

/** Directions round the ring: enough for a smooth edge, few enough for a ray each on every change. */
const SIDES = 96;
/** The rays that look for walls run this high over the feet: over a doorstep, under a lintel. */
const RAY_RISE = 0.9;
/** Keeps the area off the floor it lies on. */
const LIFT = 0.025;
const FILL = 0x9fd4ff;
const EDGE = 0xd8efff;
const OVER = 0xffb84d;
/** On stairs the area lies on the steps in pieces so long, metres, and no more of them from the middle out. */
const PIECE = 0.2;
const PIECES = 48;
/** Heights this near are one floor, metres. */
const FLAT = 0.03;
/** What was never explored is looked for in steps so long, metres. */
const DARK_STEP = 0.2;
/** A door that swings, the fog that opens: the area is measured anew this often while it is shown, seconds. */
const AGAIN_S = 0.25;

/** What can stop the area round a spot. */
export interface Around {
  walls: Pick<SceneWalls, 'hit'> | null;
  /** The footprints of the things. */
  things: readonly Blocker[];
  /** Whether the viewer's party never looked at the floor of a spot. */
  dark(p: { x: number; y: number; z: number }): boolean;
  /** How far the floor goes on. */
  floorEnd(dx: number, dz: number, far: number): number;
}

/** Metres from `center` along (dx, dz), a unit, to the first thing that ends the area, looked at up to `far`; more than that or Infinity: none. */
export function areaEnd(at: Around, [x, y, z]: Vec3, dx: number, dz: number, far: number): number {
  const eye: Vec3 = [x, y + RAY_RISE, z];
  const end = Math.min(
    at.floorEnd(dx, dz, far),
    at.walls?.hit(eye, [x + dx * (far + 0.01), eye[1], z + dz * (far + 0.01)]) ?? Infinity,
    levelHit(at.things, eye, dx, dz, far),
  );
  const last = Math.min(end, far);
  for (let r = 0; r < last; r += DARK_STEP) if (at.dark({ x: x + dx * r, y, z: z + dz * r })) return r;
  return at.dark({ x: x + dx * last, y, z: z + dz * last }) ? last : end;
}

interface Lay { long: number; heights: Float32Array }
const sameLay = (a: Lay | null, b: Lay | null): boolean => a === b || (a !== null && b !== null && a.heights.every((y, i) => y === b.heights[i]));

/**
 * How high the area lies where the floor is not flat: by the direction and then by the piece from the middle out, metres,
 * `long` each; null: it is flat. `heightAt`: what one walks on at a spot, no more than a step over a height; null: nobody
 * knows, and it goes on as it was.
 */
export function layOf([x, y, z]: Vec3, radii: Float32Array, heightAt: (x: number, z: number, near: number) => number | null): Lay | null {
  const long = Math.max(PIECE, Math.max(...radii) / PIECES);
  const heights = new Float32Array(radii.length * PIECES).fill(y);
  let flat = true;
  for (let i = 0; i < radii.length; i++) {
    const a = ((i + 0.5) / radii.length) * Math.PI * 2;
    const far = Math.max(radii[i], radii[(i + 1) % radii.length]);
    let h = y;
    for (let k = 0; k < PIECES && k * long < far; k++) {
      const r = (k + 0.5) * long;
      h = heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r, h) ?? h;
      heights[i * PIECES + k] = h;
      flat &&= Math.abs(h - y) <= FLAT;
    }
  }
  return flat ? null : { long, heights };
}

/** What this page knows round a spot of its scene. */
export function aroundOf(ctx: AppContext, center: Vec3): Around {
  const fog = sceneFogOf(ctx);
  return {
    walls: sceneWalls(ctx), things: solidsOf(ctx),
    dark: (p) => fog?.unexplored(p) === true,
    // a test's stand-in has no floors
    floorEnd: (dx, dz, far) => ctx.floorEnd?.(center, dx, dz, far) ?? Infinity,
  };
}

export interface SpeedRingLayer { dispose(): void }

export function attachSpeedRing(table: Table): SpeedRingLayer | null {
  const { ctx, store } = table;
  const tokens = tokenLayer(ctx);
  if (!tokens) return null;
  const manager = tokens.manager;
  const log = createStrideLog();
  const round = (): number | null => strideRound(store.turn());
  let dead = false;
  let changed = true;

  // ── what each figurine spent: final moves of others, this page's own drops, a snapshot's spots counted as nothing
  const placeAll = (): void => {
    for (const t of store.tokens()) log.place(t.id, t.p, round());
  };
  const settle = (id: Id, p: Vec3): void => {
    // a figurine first seen now: the page has no record of where it stood before, so it counts from here
    if (log.last(id) === null) log.place(id, p, round());
    else log.settle(id, p, round());
    changed = true;
  };
  store.wire.on('snapshot', () => {
    if (!dead) placeAll();
  });
  store.wire.on('token:move', (m: TokenMove) => {
    if (!dead && m.final) settle(m.id, m.p);
  });
  const offDrop = tokens.onDrop((id, p) => settle(id, p));
  const offTokens = store.on('tokens', (c) => {
    for (const id of c.ids ?? store.tokens().map((t) => t.id)) {
      const t = store.token(id);
      // a figurine that comes on the scene starts its round where it appears
      if (!t) log.forget(id);
      else if (log.last(id) === null) log.place(id, t.p, round());
    }
    changed = true;
  });
  const offTurn = store.on('turn', () => {
    changed = true;
  });
  const offSel = store.on('selection', () => {
    changed = true;
  });
  placeAll();

  // ── what is drawn
  const fillGeo = new THREE.BufferGeometry();
  fillGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SIDES + 1) * 3), 3));
  const index: number[] = [];
  for (let i = 0; i < SIDES; i++) index.push(0, 1 + i, 1 + ((i + 1) % SIDES));
  fillGeo.setIndex(index);
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SIDES * 3), 3));
  const surface = { transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const fillMat = new THREE.MeshBasicMaterial({ ...surface, color: FILL, opacity: 0.18, side: THREE.DoubleSide });
  const edgeMat = new THREE.LineBasicMaterial({ ...surface, color: EDGE, opacity: 0.75 });
  const fill = new THREE.Mesh(fillGeo, fillMat);
  const edge = new THREE.LineLoop(edgeGeo, edgeMat);
  const group = new THREE.Group();
  group.name = 'speed-ring';
  // the area on steps, a piece at the height of each: made when it is first needed
  const steps = new THREE.Mesh(new THREE.BufferGeometry(), fillMat);
  steps.visible = false;
  for (const o of [fill, edge, steps]) {
    o.frustumCulled = false;
    o.renderOrder = 4;
    group.add(o);
  }
  group.visible = false;
  ctx.scene.add(group);

  let on = hintsNow().speed;
  const offHints = onHints((h) => {
    on = h.speed;
    changed = true;
    ctx.markDirty();
  });

  let shownKey = '';
  /** The edge drawn, metres in each direction, and how long ago it was measured, seconds. */
  let shown: Float32Array = new Float32Array(0);
  let lay: Lay | null = null;
  let measured = 0;
  let note = '';
  const feet = new THREE.Vector3();
  let noted = 0;
  const setNote = (text: string, warn: boolean, way?: SpeedRing['way']): void => {
    if (text === note && (way?.m ?? 0) === noted) return;
    note = text;
    noted = way?.m ?? 0;
    manager.measureNote(text || null, warn, way);
  };

  /** The figurine whose ring is due now, with its speed in feet; null for none. */
  const subject = (): { id: Id; speed: number; held: boolean } | null => {
    if (!on) return null;
    const hand = manager.inHand();
    const id = hand ?? store.selection();
    if (id === null || !store.canAct(id) || manager.handle(id)?.visible !== true) return null;
    const char = store.charOf(id);
    if (!char || !hasSheet(char) || !(char.speed > 0)) return null;
    return { id, speed: char.speed, held: hand === id };
  };

  const edgeOf = (center: Vec3, { reach }: SpeedRing): Float32Array => {
    const at = aroundOf(ctx, center);
    return reachOutline(reach, SIDES, (dx, dz, far) => areaEnd(at, center, dx, dz, far));
  };

  const drawSteps = (cx: number, cz: number, radii: Float32Array, { long, heights }: Lay, rim: THREE.BufferAttribute): void => {
    let sp = steps.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!sp) {
      const all = SIDES * PIECES;
      steps.geometry.setAttribute('position', sp = new THREE.BufferAttribute(new Float32Array(all * 12), 3));
      const corners = new Uint32Array(all * 6);
      for (let n = 0; n < all; n++) corners.set([0, 1, 2, 0, 2, 3].map((c) => n * 4 + c), n * 6);
      steps.geometry.setIndex(new THREE.BufferAttribute(corners, 1));
    }
    let n = 0;
    for (let i = 0; i < SIDES; i++) {
      const next = (i + 1) % SIDES;
      const [a, b] = [(i / SIDES) * Math.PI * 2, (next / SIDES) * Math.PI * 2];
      const [ax, az, bx, bz] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
      for (let k = 0; k < PIECES && k * long < Math.max(radii[i], radii[next]); k++) {
        const y = heights[i * PIECES + k] + LIFT;
        const [from, to] = [k * long, (k + 1) * long];
        const [a0, a1, b0, b1] = [Math.min(from, radii[i]), Math.min(to, radii[i]), Math.min(from, radii[next]), Math.min(to, radii[next])];
        sp.setXYZ(n++, cx + ax * a0, y, cz + az * a0);
        sp.setXYZ(n++, cx + ax * a1, y, cz + az * a1);
        sp.setXYZ(n++, cx + bx * b1, y, cz + bz * b1);
        sp.setXYZ(n++, cx + bx * b0, y, cz + bz * b0);
      }
      const last = Math.min(PIECES, Math.max(1, Math.ceil(radii[i] / long))) - 1;
      rim.setY(i, heights[i * PIECES + last] + LIFT);
    }
    steps.geometry.setDrawRange(0, n / 4 * 6);
    sp.needsUpdate = true;
  };

  const draw = ([cx, cy, cz]: Vec3, radii: Float32Array, over: boolean): void => {
    const y = cy + LIFT;
    const fp = fillGeo.getAttribute('position') as THREE.BufferAttribute;
    const ep = edgeGeo.getAttribute('position') as THREE.BufferAttribute;
    fp.setXYZ(0, cx, y, cz);
    for (let i = 0; i < SIDES; i++) {
      const a = (i / SIDES) * Math.PI * 2;
      const x = cx + Math.cos(a) * radii[i], z = cz + Math.sin(a) * radii[i];
      fp.setXYZ(1 + i, x, y, z);
      ep.setXYZ(i, x, y, z);
    }
    fp.needsUpdate = true;
    if (lay) drawSteps(cx, cz, radii, lay, ep);
    ep.needsUpdate = true;
    fill.visible = lay === null;
    steps.visible = lay !== null;
    edgeMat.color.setHex(over ? OVER : EDGE);
    group.visible = true;
  };

  const tick = (dt: number): boolean => {
    const s = subject();
    if (!s) {
      changed = false;
      setNote('', false);
      if (!group.visible) return false;
      group.visible = false;
      shownKey = '';
      return true;
    }
    const h = manager.handle(s.id);
    if (!h) return false;
    h.feet(feet, false);
    const now: Vec3 = [feet.x, feet.y, feet.z];
    // in hand the ring stays where the figurine was taken from; otherwise it goes with the figurine (a path, a glide)
    const center = s.held ? log.last(s.id) ?? now : now;
    const dragged = s.held ? wayOf(now[0] - center[0], now[2] - center[2]) : NO_WAY;
    const measure = measureNow();
    const spent = log.spent(s.id, round());
    const ring = speedRing(s.speed, spent, dragged, measure);
    // in peace nobody counts: the ring only says how far a round goes
    const over = ring.over && round() !== null;
    const key = `${s.id}|${center.map((v) => v.toFixed(3)).join(',')}|${ring.left.toFixed(3)}|${over}|${measure.rule}|${spent.short.toFixed(3)}`;
    let redraw = changed;
    changed = false;
    measured += dt;
    if (key !== shownKey || (group.visible && measured >= AGAIN_S)) {
      measured = 0;
      const radii = ring.left > 0 ? edgeOf(center, ring) : null;
      const laid = radii && ctx.walkedAt ? layOf(center, radii, ctx.walkedAt) : null;
      if (key !== shownKey || radii?.some((r, i) => r !== shown[i]) || !sameLay(lay, laid)) {
        shownKey = key;
        lay = laid;
        if (radii) draw(center, (shown = radii), over);
        else group.visible = false;
        redraw = true;
      }
    }
    // the read-out of the move itself shows only once the figurine left its spot
    const text = s.held && dragged.line > 0.05 && round() !== null ? ring.text : '';
    if (text !== note) redraw = true;
    setNote(text, over, text === '' ? undefined : ring.way);
    return redraw;
  };

  // the ring is a flat overlay: its frames reuse the cached shadow maps
  const offFrame = ctx.addFrame({ tick, shadows: false });

  return {
    dispose() {
      if (dead) return;
      dead = true;
      for (const off of [offFrame, offHints, offDrop, offTokens, offTurn, offSel]) off();
      group.removeFromParent();
      fillGeo.dispose();
      steps.geometry.dispose();
      edgeGeo.dispose();
      fillMat.dispose();
      edgeMat.dispose();
      manager.measureNote(null);
    },
  };
}
