// «Круг скорости»: on the floor round the selected figurine, or the one in hand, how far its speed
// still takes it in this round, BG3-style; while it is dragged or carried, a line in its distance read-out of what is
// left or how far it goes over. Never a limit: a figurine goes wherever it is put. Shown only on a screen that may move the figurine
// (its owner, the GM), so the ring of a figurine a player does not get is never drawn for him. The area stops at the walls
// of the scene, and where an upper floor ends, in a straight line from the spot (scene-sight.ts); a way round a corner is not looked for.
// Local: nothing is sent; what a figurine spent is what this page saw (state/stride.ts).

import * as THREE from 'three';
import { NO_WAY, wayOf } from '../../shared/diagonal.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import type { TokenMove } from '../../shared/protocol.ts';
import { hintsNow, onHints } from '../settings/hints.ts';
import { measureNow } from '../settings/measure.ts';
import { sceneWalls } from './scene-sight.ts';
import { hasSheet } from './state/read.ts';
import { createStrideLog, reachOutline, speedRing } from './state/stride.ts';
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

export interface SpeedRingLayer { dispose(): void }

export function attachSpeedRing(table: Table): SpeedRingLayer | null {
  const { ctx, store } = table;
  const tokens = tokenLayer(ctx);
  if (!tokens) return null;
  const manager = tokens.manager;
  const log = createStrideLog();
  const round = (): number => store.turn()?.round ?? 1;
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
  for (const o of [fill, edge]) {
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
  let note = '';
  const feet = new THREE.Vector3();
  const setNote = (text: string, warn: boolean): void => {
    if (text === note) return;
    note = text;
    manager.measureNote(text || null, warn);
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

  const draw = (center: Vec3, { reach, over }: SpeedRing): void => {
    const walls = sceneWalls(ctx);
    const [cx, cy, cz] = center;
    // a test's stand-in has no floors
    const ray = (dx: number, dz: number, r: number): number => Math.min(ctx.floorEnd?.(center, dx, dz, r) ?? Infinity, walls
      ? walls.hit([cx, cy + RAY_RISE, cz], [cx + dx * (r + 0.01), cy + RAY_RISE, cz + dz * (r + 0.01)])
      : Infinity);
    const radii = reachOutline(reach, SIDES, ray);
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
    ep.needsUpdate = true;
    edgeMat.color.setHex(over ? OVER : EDGE);
    group.visible = true;
  };

  const tick = (): boolean => {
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
    const key = `${s.id}|${center.map((v) => v.toFixed(3)).join(',')}|${ring.left.toFixed(3)}|${ring.over}|${measure.rule}|${spent.short.toFixed(3)}`;
    let redraw = changed;
    changed = false;
    if (key !== shownKey) {
      shownKey = key;
      if (ring.left > 0) draw(center, ring);
      else group.visible = false;
      redraw = true;
    }
    // the read-out of the move itself shows only once the figurine left its spot
    const text = s.held && dragged.line > 0.05 ? ring.text : '';
    if (text !== note) redraw = true;
    setNote(text, ring.over);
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
      edgeGeo.dispose();
      fillMat.dispose();
      edgeMat.dispose();
      manager.measureNote(null);
    },
  };
}
