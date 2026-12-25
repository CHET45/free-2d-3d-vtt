// The lines of «Карандаш» on a 3D page (the tool: sketch.ts): ribbons just over the floor. On a flat map raised they lie
// on the plane of the floor looked at; on a scene of code each point keeps the height of the floor it was drawn on, so a line goes up the
// stairs, and one on a hidden level is not drawn.

import * as THREE from 'three';
import { INKS } from '../../shared/sketch.ts';
import type { SketchPoint } from '../../shared/sketch.ts';
import { attachSketch } from './sketch.ts';
import type { Table3D } from './stage3d.ts';

/** Half a line's width and the thin edge that keeps it apart from the floor, metres; a dot is wider. */
const HALF = 0.045;
const EDGE = 0.012;
const DOT = 1.8;
/** Over the map's grid (6 mm) and under its fog (12 mm); over the uneven floors of a scene. */
const LIFT_MAP = 0.009;
const LIFT_SCENE = 0.03;
/** After the zones that lie on the floor (2) and before the fog of a raised map (2.5). */
const ORDER = 2.4;
/** Sides of the round joints and ends. */
const ROUND = 10;
/** A turn of the line gentler than this needs no joint: the cosine of the angle. */
const STRAIGHT = 0.985;
/** A face is a floor to draw on when its normal looks up at least this much (as in app/context.ts, where a figurine stands). */
const UPWARD = 0.55;
/** On a scene the floor is looked for every so many pixels of a quick hand. */
const EVERY = 24;

const DARK = new THREE.Color('#15191a');
const LIGHT = new THREE.Color('#f4f1ea');

export interface Ink { color: number; parts: readonly (readonly SketchPoint[])[] }

/** The ribbons of the lines, one after the other: the edge of each under its colour, the later over the earlier. */
export function ribbons(list: readonly Ink[], lift: number): { position: number[]; color: number[] } {
  const position: number[] = [];
  const color: number[] = [];
  const tri = (c: THREE.Color, ...v: readonly (readonly [number, number, number])[]): void => {
    for (const p of v) {
      position.push(p[0], p[1] + lift, p[2]);
      color.push(c.r, c.g, c.b);
    }
  };
  const disc = (p: SketchPoint, r: number, c: THREE.Color): void => {
    const y = p[2] ?? 0;
    const rim = (k: number): [number, number, number] => [p[0] + Math.cos((k / ROUND) * Math.PI * 2) * r, y, p[1] + Math.sin((k / ROUND) * Math.PI * 2) * r];
    for (let k = 0; k < ROUND; k++) tri(c, [p[0], y, p[1]], rim(k + 1), rim(k));
  };
  const band = (points: readonly SketchPoint[], half: number, c: THREE.Color): void => {
    let was: [number, number] | null = null;
    points.forEach((b, i) => {
      if (i === 0) return;
      const a = points[i - 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) return;
      const [dx, dz] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      const [sx, sz] = [-dz * half, dx * half];
      const [ya, yb] = [a[2] ?? 0, b[2] ?? 0];
      const [a0, a1]: Array<[number, number, number]> = [[a[0] - sx, ya, a[1] - sz], [a[0] + sx, ya, a[1] + sz]];
      const [b0, b1]: Array<[number, number, number]> = [[b[0] - sx, yb, b[1] - sz], [b[0] + sx, yb, b[1] + sz]];
      tri(c, a0, a1, b1, a0, b1, b0);
      if (was !== null && was[0] * dx + was[1] * dz < STRAIGHT) disc(a, half, c);
      was = [dx, dz];
    });
    disc(points[0], half, c);
    if (points.length > 1) disc(points[points.length - 1], half, c);
  };
  for (const l of list) {
    const ink = new THREE.Color(INKS[l.color] ?? INKS[0]);
    const edge = l.color === INKS.length - 1 ? LIGHT : DARK;
    const half = l.parts.length === 1 && l.parts[0].length === 1 ? HALF * DOT : HALF;
    // the edge of the whole line first: a piece of it must not cut across the next one
    for (const part of l.parts) band(part, half + EDGE, edge);
    for (const part of l.parts) band(part, half, ink);
  }
  return { position, color };
}

/** Once per page. `size`: the sides of a flat map raised and the height of the floor looked at, metres; null: a scene of code with floors of its own. */
export function attachSketch3d(table: Table3D, size: { w: number; h: number; y(): number } | null): () => void {
  const { ctx } = table;
  const lift = size ? LIFT_MAP : LIFT_SCENE;
  const { camera } = ctx.rig;
  const canvas = ctx.renderer.domElement;
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();

  const material = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const sheet = (name: string): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    mesh.name = name;
    mesh.renderOrder = ORDER;
    mesh.visible = false;
    // the lines of the whole scene are one mesh: it is nearly always in view
    mesh.frustumCulled = false;
    ctx.scene.add(mesh);
    return mesh;
  };
  const kept = sheet('sketch');
  const fresh = sheet('sketch-drafts');
  const stale = { lines: true, drafts: true };

  const sketch = attachSketch(table, {
    spot(x, y, begins) {
      if (!size) {
        const face = ctx.pickFace(x, y);
        if (!face) return null;
        return face.normal.y > UPWARD ? [face.point.x, face.point.z, face.point.y] : 'past';
      }
      const r = canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
      const floor = size.y();
      plane.constant = -floor;
      const p = ray.ray.intersectPlane(plane, hit);
      // a line begins on the map; one that goes past the edge runs along it
      if (!p || (begins && (p.x < 0 || p.z < 0 || p.x > size.w || p.z > size.h))) return null;
      const at: [number, number] = [Math.min(size.w, Math.max(0, p.x)), Math.min(size.h, Math.max(0, p.z))];
      return floor === 0 ? at : [...at, floor];
    },
    pixel: ([x, z, y]) => (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * hit.set(x, y ?? 0, z).distanceTo(camera.position)) / Math.max(1, canvas.clientHeight),
    changed(what) {
      stale[what] = true;
      ctx.redraw();
    },
    finger: ctx.device.coarse,
    ...(size ? {} : { every: EVERY }),
  });

  /** The pieces of a line on the levels shown now. */
  const shown = (l: Ink): Ink => ({ color: l.color, parts: l.parts.flatMap((part) => {
    const out: SketchPoint[][] = [];
    let run: SketchPoint[] = [];
    for (const p of part) {
      if (ctx.shownAt(p[2] ?? 0)) run.push(p);
      else if (run.length > 0) {
        out.push(run);
        run = [];
      }
    }
    if (run.length > 0) out.push(run);
    return out;
  }) });
  function lay(mesh: THREE.Mesh, list: readonly Ink[]): void {
    const { position, color } = ribbons(list.map(shown).filter((l) => l.parts.length > 0), lift);
    mesh.geometry.dispose();
    mesh.geometry = new THREE.BufferGeometry();
    mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    mesh.visible = position.length > 0;
  }

  const offs = [
    // however many changes came since the last frame, the ribbons are made once
    ctx.addFrame({
      shadows: false,
      tick() {
        if (!stale.lines && !stale.drafts) return false;
        if (stale.lines) lay(kept, sketch.lines());
        if (stale.drafts) lay(fresh, sketch.drafts());
        stale.lines = stale.drafts = false;
        return true;
      },
    }),
    ctx.onToggle((id) => {
      if (!id.startsWith('level:')) return;
      stale.lines = stale.drafts = true;
      ctx.redraw();
    }),
  ];
  return () => {
    for (const off of offs) off();
    sketch.dispose();
    for (const m of [kept, fresh]) {
      m.geometry.dispose();
      m.removeFromParent();
    }
    material.dispose();
  };
}
