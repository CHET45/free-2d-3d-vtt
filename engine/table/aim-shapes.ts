// The aim as marks on the ground (the numbers: state/aim.ts). Aiming and the lab's preview solve it from the same figurines with
// the same geometry as the server's prepareCast, so what the caster sees highlighted is what the cast reaches.
import * as THREE from 'three';
import type { ResolvedArea } from '../../shared/fx/geometry.ts';
import type { Vec3 } from '../../shared/model.ts';
import { discMaker } from '../fx/prims/disc.ts';
import { DISC_SHAPE, RIBBON_TAPER, type Prim, type Prims } from '../fx/prims/index.ts';
import { ribbonMaker } from '../fx/prims/ribbon.ts';
import { noiseTexture, whiteTexture } from '../fx/prims/textures.ts';

// the numbers of the aim live in state/aim.ts, shared with the 2D client
export { aimData, solveAim } from './state/aim.ts';
export type { AimFigure, AimInput, AimSolution } from './state/aim.ts';

/** Over the effects (8) and under the ruler (12). */
const AIM_ORDER = 11;
const SHAPE_FILL = 0.15;
const SHAPE_EDGE = 0.9;
/** Keeps the line between caster and figurine off the floor it crosses. */
const LINK_LIFT = 0.05;
const LINK_WIDTH = 0.05;

/** How a disc lies for an area: shape code, size (x: radius, or box width; y: box length), half angle, centre and yaw. */
export interface ShapePlacement { shape: number; size: [number, number]; half: number; at: Vec3; ry: number }

const yawOf = (dir: [number, number]): number => Math.atan2(dir[0], dir[1]);

export function placeShape(a: ResolvedArea): ShapePlacement {
  switch (a.shape) {
    case 'circle':
      return { shape: DISC_SHAPE.circle, size: [a.r, a.r], half: 0, at: [a.c[0], a.c[1], a.c[2]], ry: 0 };
    case 'cone':
      return { shape: DISC_SHAPE.sector, size: [a.len, a.len], half: a.half, at: [a.apex[0], a.apex[1], a.apex[2]], ry: yawOf(a.dir) };
    case 'line': {
      const k = a.len / 2;
      return { shape: DISC_SHAPE.box, size: [a.w, a.len], half: 0, at: [a.from[0] + a.dir[0] * k, a.from[1], a.from[2] + a.dir[1] * k], ry: yawOf(a.dir) };
    }
    case 'rect':
      return { shape: DISC_SHAPE.box, size: [a.w, a.len], half: 0, at: [a.c[0], a.c[1], a.c[2]], ry: yawOf(a.dir) };
  }
}

export interface AimShapes {
  /** The range ring around the caster's feet; null hides it. Radius in metres. */
  ring(at: Vec3 | null, radius: number): void;
  /** The aimed shape; null hides it. */
  area(a: ResolvedArea | null): void;
  /** The line from the caster to the picked figurine; null hides it. */
  link(from: Vec3 | null, to: Vec3 | null): void;
  tint(color: string): void;
  /** 0..1, for the fade after a cast. */
  opacity(k: number): void;
  hide(): void;
  dispose(): void;
}

/** Objects of their own, outside the pools, so that aiming never fails because effects are playing. */
export function createAimShapes(parent: THREE.Object3D, prims: Pick<Prims, 'paint'>): AimShapes {
  const group = new THREE.Group();
  group.name = 'aim-shapes';
  parent.add(group);
  const noise = noiseTexture();
  const white = whiteTexture();
  const discs = discMaker(group, noise, white);
  const ribbons = ribbonMaker(group, noise);
  const ring = discs.make();
  const shape = discs.make();
  const line = ribbons.make();
  const all: Prim[] = [ring, shape, line];
  for (const p of all) {
    // aiming must stay readable through walls and figurines
    (p.object.material as THREE.ShaderMaterial).depthTest = false;
    p.object.renderOrder = AIM_ORDER;
  }
  ring.uniforms.uShape.value = DISC_SHAPE.circle;
  ring.uniforms.uFill.value = 0;
  ring.uniforms.uEdge.value = 1;
  shape.uniforms.uFill.value = SHAPE_FILL;
  shape.uniforms.uEdge.value = SHAPE_EDGE;
  line.uniforms.uWidth.value = LINK_WIDTH;
  line.uniforms.uTaper.value = RIBBON_TAPER.none;
  line.uniforms.uFacing.value = 1;
  let color = '';

  return {
    ring(at, radius) {
      ring.object.visible = at !== null && radius > 0;
      if (!ring.object.visible || at === null) return;
      ring.object.position.set(at[0], at[1], at[2]);
      (ring.uniforms.uSize.value as THREE.Vector2).set(radius, radius);
    },
    area(a) {
      shape.object.visible = a !== null;
      if (a === null) return;
      const s = placeShape(a);
      shape.uniforms.uShape.value = s.shape;
      (shape.uniforms.uSize.value as THREE.Vector2).set(s.size[0], s.size[1]);
      shape.uniforms.uHalf.value = s.half;
      shape.object.position.set(s.at[0], s.at[1], s.at[2]);
      shape.object.rotation.set(0, s.ry, 0);
    },
    link(from, to) {
      line.object.visible = from !== null && to !== null;
      if (from === null || to === null) return;
      (line.uniforms.uA.value as THREE.Vector3).set(from[0], from[1] + LINK_LIFT, from[2]);
      (line.uniforms.uC.value as THREE.Vector3).set(to[0], to[1] + LINK_LIFT, to[2]);
      (line.uniforms.uB.value as THREE.Vector3).set((from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + LINK_LIFT, (from[2] + to[2]) / 2);
    },
    tint(c) {
      if (c === color) return;
      color = c;
      for (const p of all) prims.paint(p, 'light', c, c);
    },
    opacity(k) {
      const v = Math.min(1, Math.max(0, k));
      for (const p of all) p.uniforms.uAlpha.value = v;
    },
    hide() {
      for (const p of all) p.object.visible = false;
    },
    dispose() {
      for (const p of all) (p.object.material as THREE.Material).dispose();
      discs.dispose();
      ribbons.dispose();
      noise.dispose();
      white.dispose();
      group.removeFromParent();
    },
  };
}
