import type { Place } from '../../../shared/fx/types.ts';

/** World coordinates: metres, x right and z down the map. */
export interface Point2d { x: number; z: number }
export interface Figure2d { id: string; radius: number; facing: number }

export interface CodeEnv2d {
  /** Seconds since this instance started at which it ends; Infinity while a lasting effect is kept. Mutable on removal. */
  life: number;
  /** The compiled Instance.seed, not the unmodified cast seed. */
  seed: number;
  /** Resolve the complete anchor (including its aim-frame offset) each frame. null means unavailable on this page. */
  place(p: Place): Point2d | null;
  /** Resolve the anchor's token, without applying its offset. No token for a point or an object. */
  figure?(p: Place): Figure2d | null;
  quality?: 'low' | 'high';
  reducedMotion?: boolean;
}

interface Ink2d {
  color: string;
  alpha: number;
  /** World metres; converted to screen pixels by paintCodeFx2d. */
  glow?: number;
  blend?: 'source-over' | 'lighter';
  tag?: string;
}

/** Internal draw data, never an ability-file format. Geometry is in world metres. */
export type Paint2d = Ink2d & (
  | { kind: 'arc'; at: Point2d; radius: number; start: number; end: number; width: number }
  | { kind: 'ellipse'; at: Point2d; rx: number; rz: number; rotation: number; soft?: boolean }
  | { kind: 'path'; points: Point2d[]; width: number; closed?: boolean; fill?: boolean }
);

/** Apply over the token's current model pose for this frame only, then discard. */
export interface Pose2d {
  id: string;
  offset: Point2d;
  /** Radians added with ctx.rotate(): positive is clockwise on the XZ map, opposite to increasing shared facing. */
  rotation: number;
  scale: number;
  opacity: number;
  /** Hide token labels/bars while a portal has swallowed it. */
  hideChrome: boolean;
}

export interface Frame2d { under: Paint2d[]; over: Paint2d[]; poses: Pose2d[] }
export interface CodeFx2d { sample(t: number): Frame2d }
