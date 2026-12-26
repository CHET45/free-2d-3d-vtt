// Zones and auras on the scene: their footprint, volume, pattern and chip.
// Plain meshes of their own in a group `zones` under the scene root, which no pick treats as ground. A zone is picked by
// its chip, an element of the label layer, never by a ray. A lasting zone (one a cast left, or one with rounds: a barrier,
// a curtain) reads as every lasting effect does: «Название 2/3» or «Название ∞», and its chip opens
// the details with «Снять» for the GM and the player whose cast left it. Its dome, walls and floor mark are one group, so
// they come and go together; a weak device that merges the flat marks still draws a volume on its own.

import * as THREE from 'three';
import type { Id, Vec2, Vec3, ZoneArea, ZoneLook, ZonePattern } from '../../../shared/model.ts';
import { areaOutline } from '../../../shared/objects/zones.ts';
import { levelAt } from '../../levels.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { createZoneChips, zoneChipLabel, zoneDetails, zoneSpecs, type ZoneSpec } from '../zone-chips.ts';

export interface ZoneLayer {
  sync(): void;
  tick(dt: number, time: number): boolean;
  place(width: number, height: number): void;
  dispose(): void;
}

/** The mark lies 2 cm above the base, clear of the floor it is drawn on. */
const LIFT = 0.02;
const BAND = 0.06;
const FADE_MS = 400;
/** A hidden zone on the GM page. */
const HIDDEN = 0.4;
/** One repeat of a pattern spans a square of 5 ft. */
const TILE = 1.524;
const SPIN_TURNS = 0.05;
const DRIFT_M = 0.05;
const PULSE_DEPTH = 0.2;
const PULSE_HZ = 2;
/** A moving look asks for at most ten frames a second. */
const STEP_MS = 100;
const DASH = 0.3;
const GAP = 0.2;
/** The sharpest corner of the band: a mitre never reaches past four half widths. */
const MITRE_MIN = 0.25;

/** One thing drawn: the zone body of an object, or the aura of an object. */
interface Draw {
  key: string;
  id: Id;
  zone: boolean;
  area: ZoneArea;
  h: number;
  look: ZoneLook;
  color: string;
  s: number;
  p: Vec3;
  ry: number;
  hidden: boolean;
  since: number;
  /** Server ms at which it was destroyed; null while whole. */
  end: number | null;
  label: string;
  sig: string;
  /** Past `since` and not yet faded out. */
  on: boolean;
  fade: number;
  pulse: number;
  /** World point of the chip. */
  at: THREE.Vector3;
  group: THREE.Group | null;
  parts: Array<{ mat: THREE.MeshBasicMaterial; base: number }>;
  map: THREE.Texture | null;
  /** UV units a metre of drift moves the map. */
  driftScale: number;
  animated: boolean;
  /** A lasting zone: its details and «Снять» open from the chip. */
  lasting: boolean;
  /** This screen may take it off: the GM, or the player whose cast left it. */
  canDrop: boolean;
  /** The lines of its details; empty for a zone that is not lasting. */
  details: string[];
}

type Spec = ZoneSpec & { sig: string };

const noRaycast = (): void => {};

/** A zone whose body stands up from the floor: drawn on its own even where the flat marks are merged. */
const standing = (look: ZoneLook): boolean => look.body !== 'flat';

const scaled = (area: ZoneArea, s: number): Vec2[] => areaOutline(area).map(([x, z]): Vec2 => [x * s, z * s]);

/** Centre of mass of a simple polygon; the middle of its box when it has no area. */
function centroid(pts: readonly Vec2[]): Vec2 {
  let a = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const cross = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    a += cross;
    cx += (pts[j][0] + pts[i][0]) * cross;
    cz += (pts[j][1] + pts[i][1]) * cross;
  }
  if (Math.abs(a) > 1e-9) return [cx / (3 * a), cz / (3 * a)];
  const box = bounds(pts);
  return [(box.x0 + box.x1) / 2, (box.z0 + box.z1) / 2];
}

function bounds(pts: readonly Vec2[]): { x0: number; x1: number; z0: number; z1: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const [x, z] of pts) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  return { x0, x1, z0, z1 };
}

const perimeter = (pts: readonly Vec2[]): number => {
  let d = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    d += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return d;
};

function triangles(pts: readonly Vec2[]): number[] {
  return THREE.ShapeUtils.triangulateShape(pts.map(([x, z]) => new THREE.Vector2(x, z)), []).flat();
}

/** The dashes of a closed outline: open polylines DASH long with GAP between them. */
function dashes(pts: readonly Vec2[]): Vec2[][] {
  const out: Vec2[][] = [];
  let cur: Vec2[] | null = null;
  let phase = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t = 0;
    while (len - t > 1e-9) {
      const inDash = phase < DASH;
      const left = inDash ? DASH - phase : DASH + GAP - phase;
      const step = Math.min(left, len - t);
      const at = (k: number): Vec2 => [a[0] + ((b[0] - a[0]) * k) / len, a[1] + ((b[1] - a[1]) * k) / len];
      if (inDash) {
        if (!cur) {
          cur = [at(t)];
          out.push(cur);
        }
        cur.push(at(t + step));
      } else cur = null;
      t += step;
      // snapped at the end of a dash or a gap, so rounding never leaves a sliver of a step
      phase = left - step < 1e-9 ? (inDash ? DASH : 0) : phase + step;
      if (phase >= DASH + GAP) phase = 0;
      if (!inDash && phase === 0) cur = null;
    }
  }
  return out.filter((l) => l.length >= 2);
}

/** Unit normal of the edge a→b on the ground, or null for an edge of no length. */
function normal(a: Vec2, b: Vec2): Vec2 | null {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = Math.hypot(dx, dz);
  return len < 1e-9 ? null : [dz / len, -dx / len];
}

/** A band `half` to either side of a polyline at height y, mitred at its corners: two triangles per edge. */
function ribbon(line: readonly Vec2[], closed: boolean, half: number, y: number, pos: number[], idx: number[]): void {
  const n = line.length;
  const base = pos.length / 3;
  for (let i = 0; i < n; i++) {
    const prev = closed ? line[(i - 1 + n) % n] : i > 0 ? line[i - 1] : null;
    const next = closed ? line[(i + 1) % n] : i < n - 1 ? line[i + 1] : null;
    const n1 = prev ? normal(prev, line[i]) : null;
    const n2 = next ? normal(line[i], next) : null;
    const a = n1 ?? n2 ?? [1, 0];
    const b = n2 ?? a;
    let mx = a[0] + b[0];
    let mz = a[1] + b[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-9) {
      mx = a[0];
      mz = a[1];
    } else {
      mx /= ml;
      mz /= ml;
    }
    const k = half / Math.max(MITRE_MIN, mx * a[0] + mz * a[1]);
    const [x, z] = line[i];
    pos.push(x + mx * k, y, z + mz * k, x - mx * k, y, z - mz * k);
  }
  const edges = closed ? n : n - 1;
  for (let e = 0; e < edges; e++) {
    const p = base + 2 * e;
    const q = base + 2 * ((e + 1) % n);
    idx.push(p, q, p + 1, q, q + 1, p + 1);
  }
}

function geometry(pos: number[], idx: number[], uv?: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** The side faces of the footprint pulled up from y0 to y1; `uv` maps a distance along the outline and a height. */
function sides(pts: readonly Vec2[], y0: number, y1: number, uvOf: (d: number, y: number) => [number, number], pos: number[], uv: number[], idx: number[]): void {
  let d = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const base = pos.length / 3;
    pos.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y1, a[1]);
    uv.push(...uvOf(d, y0), ...uvOf(d + len, y0), ...uvOf(d + len, y1), ...uvOf(d, y1));
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    d += len;
  }
}

function cap(pts: readonly Vec2[], y: number, uvOf: (x: number, z: number) => [number, number], pos: number[], uv: number[], idx: number[]): void {
  const base = pos.length / 3;
  for (const [x, z] of pts) {
    pos.push(x, y, z);
    uv.push(...uvOf(x, z));
  }
  for (const i of triangles(pts)) idx.push(base + i);
}

const SPEC_KEYS = ['area', 'h', 'look', 'color', 's', 'hidden'] as const;
const signature = (s: ZoneSpec): string => JSON.stringify(SPEC_KEYS.map((k) => s[k]));

export interface ZoneOptions {
  pattern?(name: string): THREE.Texture | null;
  select(id: Id): void;
  /** Where the object layer draws an object right now, a glide in progress included; null when it draws none. */
  pose?(id: Id): { p: Vec3; ry: number } | null;
}

export function createZoneLayer(table: Table, o: ZoneOptions): ZoneLayer {
  const ctx = table.ctx;
  const store = table.store;
  const root = new THREE.Group();
  root.name = 'zones';
  ctx.scene.add(root);
  const draws = new Map<string, Draw>();
  /** The merged drawing of a weak device, one group per level. */
  let levels: Array<{ group: THREE.Group; y: number }> = [];
  let disposed = false;
  /** Something waits for its `since` or fades. */
  let busy = false;
  let animated = 0;
  let lastStep = -Infinity;

  const merged = (): boolean => ctx.device.weak && !ctx.state.quality;
  const moves = (): boolean => !!ctx.state.motion && !ctx.device.reducedMotion && !merged();
  const labels = (): boolean => ctx.state.labels !== false;
  const flags = () => ({ merged: merged(), moves: moves(), labels: labels() });
  let was = flags();

  const chips = createZoneChips(table, ctx.ui.labelLayer, { select: (id) => o.select(id), changed: () => sync() });

  const levelOf = (y: number): number => {
    return levelAt(ctx.built?.levels ?? [], y, ctx.built?.origin?.y ?? 0);
  };

  function patternMap(name: ZonePattern, drift: boolean): THREE.Texture | null {
    if (name === 'plain' || !o.pattern) return null;
    let tex: THREE.Texture | null;
    try {
      tex = o.pattern(name);
    } catch {
      return null;
    }
    if (!tex) return null;
    // the image stays the pool's; offset, rotation and wrapping are this zone's own
    const clone = tex.clone();
    if (drift) clone.wrapS = clone.wrapT = THREE.RepeatWrapping;
    clone.needsUpdate = true;
    return clone;
  }

  // ── the meshes of one zone or aura ──

  function build(d: Draw): void {
    const group = new THREE.Group();
    group.name = d.key;
    const pts = scaled(d.area, d.s);
    const h = d.h * d.s;
    const box = bounds(pts);
    const span = Math.max(box.x1 - box.x0, box.z1 - box.z0, 1e-6);
    const [cx, cz] = centroid(pts);
    // a sigil is one figure across the footprint; the other patterns repeat every 5 ft
    const sigil = d.look.pattern === 'sigil';
    const flatUv = (x: number, z: number): [number, number] => (sigil ? [(x - cx) / span + 0.5, (z - cz) / span + 0.5] : [x / TILE, z / TILE]);
    const around = perimeter(pts);
    const sideUv = (dist: number, y: number): [number, number] => (sigil ? [dist / Math.max(around, 1e-6), y / Math.max(h, 1e-6)] : [dist / TILE, y / TILE]);
    const body = d.look.body === 'dome' && d.area.shape !== 'circle' ? 'wall' : d.look.body;
    d.map = patternMap(d.look.pattern, d.look.motion === 'drift');
    d.driftScale = 1 / (sigil ? span : TILE);
    if (d.map) d.map.center.set(...flatUv(cx, cz));
    const parts: Draw['parts'] = [];

    const add = (name: string, g: THREE.BufferGeometry, base: number, map: THREE.Texture | null, order: number): THREE.Mesh => {
      const mat = new THREE.MeshBasicMaterial({ color: d.color, transparent: true, opacity: base, depthWrite: false, side: THREE.DoubleSide, map });
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = name;
      mesh.raycast = noRaycast;
      mesh.renderOrder = order;
      group.add(mesh);
      parts.push({ mat, base });
      return mesh;
    };

    if (body === 'flat' || body === 'haze') {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      cap(pts, LIFT, flatUv, pos, uv, idx);
      add('zone-mark', geometry(pos, idx, uv), d.look.fill, d.map, 0);
    }
    if (body === 'haze') {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      sides(pts, LIFT, Math.max(h, LIFT), sideUv, pos, uv, idx);
      cap(pts, Math.max(h, LIFT), flatUv, pos, uv, idx);
      add('zone-volume', geometry(pos, idx, uv), d.look.fill / 2, null, 1);
    }
    if (body === 'wall') {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      sides(pts, 0, h, sideUv, pos, uv, idx);
      add('zone-wall', geometry(pos, idx, uv), d.look.fill, d.map, 1);
    }
    if (body === 'dome' && d.area.shape === 'circle') {
      const r = d.area.r * d.s;
      const g = new THREE.SphereGeometry(r, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2);
      if (!sigil) {
        const across = Math.max(1, Math.round((2 * Math.PI * r) / TILE));
        const up = Math.max(1, Math.round((Math.PI * r) / 2 / TILE));
        const uv = g.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * across, uv.getY(i) * up);
      }
      if (d.map) {
        // the pattern alone leaves a faint dome over a bright floor line: a plain shell under it keeps the volume seen
        add('zone-dome-shell', g.clone(), d.look.fill, null, 1);
        add('zone-dome', g, Math.min(0.9, d.look.fill * 2.5), d.map, 1);
      } else add('zone-dome', g, d.look.fill, null, 1);
    }

    const pos: number[] = [];
    const idx: number[] = [];
    if (d.hidden) for (const line of dashes(pts)) ribbon(line, false, BAND / 2, LIFT, pos, idx);
    else ribbon(pts, true, BAND / 2, LIFT, pos, idx);
    const edge = add('zone-edge', geometry(pos, idx), d.look.edge, null, 2);
    edge.userData.dashed = d.hidden;

    d.parts = parts;
    d.group = group;
    d.animated = d.look.motion === 'pulse' || (d.look.motion !== 'still' && d.map !== null);
    if (d.animated) animated++;
    pose(d);
    root.add(group);
    paint(d);
  }

  function unbuild(d: Draw): void {
    if (!d.group) return;
    d.group.traverse((n) => {
      if (n instanceof THREE.Mesh) n.geometry.dispose();
    });
    for (const part of d.parts) part.mat.dispose();
    d.map?.dispose();
    root.remove(d.group);
    if (d.animated) animated--;
    d.group = null;
    d.parts = [];
    d.map = null;
    d.animated = false;
    d.pulse = 1;
  }

  function pose(d: Draw): void {
    const [cx, cz] = centroid(scaled(d.area, d.s));
    const c = Math.cos(d.ry);
    const s = Math.sin(d.ry);
    d.at.set(d.p[0] + cx * c + cz * s, d.p[1] + LIFT, d.p[2] - cx * s + cz * c);
    if (!d.group) return;
    d.group.position.set(d.p[0], d.p[1], d.p[2]);
    d.group.rotation.set(0, d.ry, 0);
  }

  function paint(d: Draw): void {
    const k = (d.hidden ? HIDDEN : 1) * d.fade * d.pulse;
    for (const part of d.parts) part.mat.opacity = part.base * k;
  }

  // ── the merged drawing of a weak device with «Качество» off ──

  function unmerge(): void {
    for (const l of levels) {
      l.group.traverse((n) => {
        if (n instanceof THREE.Mesh || n instanceof THREE.LineSegments) {
          n.geometry.dispose();
          (n.material as THREE.Material).dispose();
        }
      });
      root.remove(l.group);
    }
    levels = [];
  }

  function merge(): void {
    unmerge();
    const byLevel = new Map<number, { y: number; pos: number[]; col: number[]; idx: number[]; lines: number[]; lineCol: number[] }>();
    const tint = new THREE.Color();
    for (const d of draws.values()) {
      if (!d.on || d.end !== null || standing(d.look)) continue;
      const i = levelOf(d.p[1]);
      let l = byLevel.get(i);
      if (!l) byLevel.set(i, (l = { y: d.p[1], pos: [], col: [], idx: [], lines: [], lineCol: [] }));
      tint.set(d.color);
      const c = Math.cos(d.ry);
      const s = Math.sin(d.ry);
      const y = d.p[1] + LIFT;
      const world = (pt: Vec2): [number, number] => [d.p[0] + pt[0] * c + pt[1] * s, d.p[2] - pt[0] * s + pt[1] * c];
      const pts = scaled(d.area, d.s);
      const fill = d.look.fill * (d.hidden ? HIDDEN : 1);
      const edge = d.look.edge * (d.hidden ? HIDDEN : 1);
      const base = l.pos.length / 3;
      for (const pt of pts) {
        const [x, z] = world(pt);
        l.pos.push(x, y, z);
        l.col.push(tint.r, tint.g, tint.b, fill);
      }
      for (const k of triangles(pts)) l.idx.push(base + k);
      const segment = (a: Vec2, b: Vec2): void => {
        const [ax, az] = world(a);
        const [bx, bz] = world(b);
        l.lines.push(ax, y, az, bx, y, bz);
        l.lineCol.push(tint.r, tint.g, tint.b, edge, tint.r, tint.g, tint.b, edge);
      };
      if (d.hidden) for (const line of dashes(pts)) for (let k = 0; k + 1 < line.length; k++) segment(line[k], line[k + 1]);
      else for (let k = 0; k < pts.length; k++) segment(pts[k], pts[(k + 1) % pts.length]);
    }
    for (const [i, l] of byLevel) {
      const group = new THREE.Group();
      group.name = `zones-level-${i}`;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(l.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(l.col, 4));
      g.setIndex(l.idx);
      const fill = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      fill.name = 'zones-fill';
      fill.raycast = noRaycast;
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(l.lines, 3));
      lg.setAttribute('color', new THREE.Float32BufferAttribute(l.lineCol, 4));
      const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
      lines.name = 'zones-lines';
      lines.raycast = noRaycast;
      lines.renderOrder = 2;
      group.add(fill, lines);
      root.add(group);
      levels.push({ group, y: l.y });
    }
  }

  // ── the chips: engine/table/zone-chips.ts ──
  const chipOf = (d: Draw) => ({ key: d.key, id: d.id, label: d.label, color: d.color, hidden: d.hidden, lasting: d.lasting, canDrop: d.canDrop, details: d.details });

  const spot = { x: 0, y: 0 };
  /** A world point in the unit square of the screen; false behind the camera or off the screen. */
  function project(camera: THREE.Camera, p: THREE.Vector3): boolean {
    const v = camera.matrixWorldInverse.elements;
    const vx = v[0] * p.x + v[4] * p.y + v[8] * p.z + v[12];
    const vy = v[1] * p.x + v[5] * p.y + v[9] * p.z + v[13];
    const vz = v[2] * p.x + v[6] * p.y + v[10] * p.z + v[14];
    if (vz >= 0) return false;
    const m = camera.projectionMatrix.elements;
    const w = m[3] * vx + m[7] * vy + m[11] * vz + m[15];
    if (w <= 0) return false;
    spot.x = (m[0] * vx + m[4] * vy + m[8] * vz + m[12]) / w;
    spot.y = (m[1] * vx + m[5] * vy + m[9] * vz + m[13]) / w;
    return Math.abs(spot.x) <= 1.05 && Math.abs(spot.y) <= 1.05;
  }

  // ── what the store holds ──

  function wanted(): Spec[] {
    return zoneSpecs(table).map((z) => ({ ...z, sig: signature(z) }));
  }

  const fadeOf = (d: Draw, now: number): number => {
    if (now < d.since) return 0;
    const appear = Math.min(1, (now - d.since) / FADE_MS);
    return d.end === null ? appear : appear * Math.max(0, 1 - (now - d.end) / FADE_MS);
  };
  const settled = (d: Draw, now: number): boolean => now >= d.since + FADE_MS && d.end === null;

  function remove(d: Draw): void {
    unbuild(d);
    chips.remove(d.key);
    draws.delete(d.key);
  }

  function sync(): void {
    if (disposed) return;
    const now = table.clock.now();
    const keep = new Set<string>();
    const mergedNow = merged();
    busy = false;
    const specs = wanted();
    // a table without zones and auras has nothing to draw anew
    if (specs.length === 0 && draws.size === 0) return;
    for (const s of specs) {
      if (s.end !== null && now - s.end >= FADE_MS) continue;
      keep.add(s.key);
      let d = draws.get(s.key);
      if (!d) {
        d = {
          ...s, label: '', on: false, fade: 0, pulse: 1, at: new THREE.Vector3(), group: null, parts: [], map: null, driftScale: 0,
          animated: false, details: [],
        };
        draws.set(s.key, d);
      } else if (d.sig !== s.sig) {
        unbuild(d);
      }
      Object.assign(d, { area: s.area, h: s.h, look: s.look, color: s.color, s: s.s, p: s.p, ry: s.ry, hidden: s.hidden, since: s.since, end: s.end, sig: s.sig });
      d.label = zoneChipLabel(s.name, s.rounds, s.lasting);
      d.lasting = s.lasting;
      d.canDrop = s.canDrop;
      d.details = s.lasting ? zoneDetails(store.turn()?.round ?? 1, s) : [];
      d.on = now >= d.since;
      d.fade = fadeOf(d, now);
      if (!settled(d, now)) busy = true;
      if (mergedNow && !standing(d.look)) unbuild(d);
      else if (!d.group) build(d);
      pose(d);
      paint(d);
      if (d.zone) chips.show(chipOf(d));
    }
    for (const d of [...draws.values()]) if (!keep.has(d.key)) remove(d);
    chips.keep(new Set([...draws.values()].filter((d) => d.zone).map((d) => d.key)));
    if (mergedNow) merge();
    else unmerge();
    // zones cast nothing
    ctx.redraw();
  }

  function animate(d: Draw, t: number): void {
    const map = d.map;
    if (map && d.look.motion === 'spin') map.rotation = 2 * Math.PI * SPIN_TURNS * t;
    if (map && d.look.motion === 'drift') map.offset.set(0, -((DRIFT_M * t * d.driftScale) % 1));
    if (d.look.motion === 'pulse') {
      d.pulse = 1 - PULSE_DEPTH * (0.5 - 0.5 * Math.cos(2 * Math.PI * PULSE_HZ * t));
      paint(d);
    }
  }

  return {
    sync,

    tick(_dt, time) {
      if (disposed) return false;
      let draw = false;
      const f = flags();
      if (f.merged !== was.merged || f.moves !== was.moves || f.labels !== was.labels) {
        const before = was;
        was = f;
        draw = true;
        if (f.merged !== before.merged) sync();
        if (f.labels !== before.labels) for (const d of draws.values()) if (d.zone) chips.show(chipOf(d));
        if (!f.moves && before.moves) {
          for (const d of draws.values()) {
            if (d.pulse === 1) continue;
            d.pulse = 1;
            paint(d);
          }
        }
      }

      if (busy) {
        const now = table.clock.now();
        let regroup = false;
        busy = false;
        // remove() deletes only the entry being visited, which a Map's iteration allows: no copy per frame
        for (const d of draws.values()) {
          if (d.end !== null && now - d.end >= FADE_MS) {
            remove(d);
            draw = regroup = true;
            continue;
          }
          const on = now >= d.since;
          if (on !== d.on) {
            d.on = on;
            draw = regroup = true;
          }
          const fade = fadeOf(d, now);
          if (fade !== d.fade) {
            d.fade = fade;
            paint(d);
            draw = true;
          }
          if (settled(d, now)) continue;
          busy = true;
          if (on) draw = true;
        }
        if (regroup && merged()) merge();
      }

      if (animated > 0 && moves() && time - lastStep >= STEP_MS) {
        const t = time / 1000;
        let stepped = false;
        for (const d of draws.values()) {
          if (!d.animated || !d.on || !ctx.shownAt(d.p[1])) continue;
          animate(d, t);
          stepped = true;
        }
        if (stepped) {
          lastStep = time;
          draw = true;
        }
      }
      // an aura rides with its object through a glide, which the store already shows finished
      if (o.pose && !merged()) {
        for (const d of draws.values()) {
          if (d.zone) continue;
          const at = o.pose(d.id);
          if (!at || (at.p[0] === d.p[0] && at.p[1] === d.p[1] && at.p[2] === d.p[2] && at.ry === d.ry)) continue;
          d.p = at.p;
          d.ry = at.ry;
          pose(d);
          draw = true;
        }
      }
      return draw;
    },

    place(width, height) {
      if (disposed) return;
      for (const l of levels) l.group.visible = ctx.shownAt(l.y);
      const camera = ctx.rig.camera;
      for (const d of draws.values()) {
        const shown = d.on && d.fade > 0 && ctx.shownAt(d.p[1]);
        if (d.group) d.group.visible = shown;
        if (!d.zone) continue;
        const visible = shown && d.end === null && ctx.covered?.({ x: d.p[0], y: d.p[1], z: d.p[2] }) !== true && ctx.veiled?.(d.at) !== true && project(camera, d.at);
        // written only when it moved by half a pixel: a table at rest touches no style
        chips.place(d.key, (spot.x * 0.5 + 0.5) * width, (-spot.y * 0.5 + 0.5) * height, visible);
      }
    },

    dispose() {
      if (disposed) return;
      for (const d of [...draws.values()]) remove(d);
      unmerge();
      chips.dispose();
      ctx.scene.remove(root);
      disposed = true;
    },
  };
}
