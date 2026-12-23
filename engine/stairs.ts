import type * as THREE from 'three';
import type { SceneBuilder } from './scene.ts';

export interface StairsDef {
  level?: string;
  /** Local [x, z]: the middle of the foot of the flight and the middle of its top edge. The flight climbs from → to. */
  from: [number, number];
  to: [number, number];
  width: number;
  /** Local heights of the floor at the foot (default: the level's y) and of the top of the last step. */
  y0?: number;
  y1: number;
  steps: number;
  material: THREE.Material;
  /** The steps block sight for the fog of war. Default true. */
  sight?: boolean;
}

/** A straight flight of solid steps on a level's kit: each step a block from the foot's floor up to its tread. */
export function stairs(b: SceneBuilder, d: StairsDef): void {
  const level = b.levels.find((l) => l.id === d.level) ?? b.levels[0];
  const y0 = d.y0 ?? level.y;
  const dx = d.to[0] - d.from[0];
  const dz = d.to[1] - d.from[1];
  const len = Math.hypot(dx, dz);
  if (!(len > 0) || !(d.steps >= 1)) throw new Error('stairs: give two different points and at least one step');
  const run = len / d.steps;
  const rise = (d.y1 - y0) / d.steps;
  const k = b.kit(level.id);
  k.push(d.from[0], y0, d.from[1], Math.atan2(-dz, dx));
  k.sighted(() => {
    for (let i = 0; i < d.steps; i++) k.span(i * run, 0, -d.width / 2, (i + 1) * run, (i + 1) * rise, d.width / 2, d.material);
  }, d.sight ?? true);
  k.pop();
}
