// The contract between the engine and a rig: an animated figurine whose model and motions a scene defines in code.
// A scene offers its rigs in its public part, `@scene/rig/index.ts` (`RigModule`); a figurine whose look is
// `{ kind: 'rig', rig: id }` is drawn by `rigs[id]`, and the token layer calls `update` with a `RigFrame` on every frame
// the rig animates (engine/table/tokens/rig-tick.ts).

import type * as THREE from 'three';
import type { Skin, VisualEnv, VisualMetrics, VisualStats } from './types.ts';

export type Vec3 = [number, number, number];

export type SegmentKind = 'run' | 'leap' | 'climb' | 'ceiling' | 'swing' | 'ladder' | 'drop';

export interface RigTravel {
  kind: SegmentKind;
  /** 0..1 along the current segment. */
  progress: number;
  /** Metres covered along the current segment. */
  distance: number;
  /** Metres per second along the path right now. */
  speed: number;
  /** The rest of this segment and the start of the next one, for looking ahead. */
  ahead: Vec3[];
  nextKind: SegmentKind | null;
  nextUp: Vec3 | null;
  /** Points a hand may grab: the current and the next one of a swing, edges of a climb. */
  holds: Vec3[];
}

export interface RigFrame {
  /** Seconds on the server clock. */
  now: number;
  dt: number;
  /** Feet of the token this frame, after the path, before the pose of effects. World metres. */
  feet: Vec3;
  /** Normal of the surface under the feet. */
  up: Vec3;
  /** Facing in the plane of the surface. */
  forward: Vec3;
  /** null while the token stands. */
  travel: RigTravel | null;
  /** Lasting states, e.g. { carry: 1, smash: 3 }. */
  states: Readonly<Record<string, number>>;
  /**
   * The current one-shot, null when none. It stays current until replaced or cleared; the engine ticks a rig at any
   * quality for 8 s after `started` (RIG_ACT_MS of engine/table/tokens/rig-tick.ts), then only with decorative
   * animation on: a one-shot longer than that freezes at 8 s on a page with decor off.
   */
  act: null | { id: string; started: number; target: Vec3 | null };
  /**
   * While it stands at the end of its last path: the grips of that path's last segment (`PathSeg.holds`), the points it
   * may hold on to there, also on a page that loaded after it came to rest. Absent while it travels or without grips.
   */
  grip?: Vec3[];
}

export interface Rig {
  readonly object: THREE.Object3D;
  /** At scale 1. */
  readonly metrics: VisualMetrics;
  update(frame: RigFrame): void;
  /** World point where a carried thing sits this frame. */
  handPoint(): Vec3;
  setSkin(skin: Skin): void;
  setQuality(high: boolean): void;
  stats(): VisualStats;
  dispose(): void;
}

export type RigFactory = (env: VisualEnv) => Rig;

/** What an act aims at when the GM gives it: nothing (ahead), a figurine, a point on the scene, or either. */
export type RigAim = 'none' | 'token' | 'point' | 'any';

/** A button of an act on the GM's card of the figurine. */
export interface RigActDef {
  id: string;
  /** Russian, on the button. */
  label: string;
  /** Default 'none'. */
  aim?: RigAim;
}

/** A switch of a lasting state on the GM's card; `values`: the numbers it steps through (smash 1–4), absent: on or off. */
export interface RigStateDef {
  id: string;
  label: string;
  values?: number[];
}

/** The acts and states a rig answers to, as the GM's buttons, and its name in the GM's look editor (default: the id). */
export interface RigControls {
  label?: string;
  acts?: RigActDef[];
  states?: RigStateDef[];
}

/**
 * The public part of a scene's rigs: `@scene/rig/index.ts`. `rigs` by the id a look names. A scene without the file gets
 * an empty module (tools/config.mjs). The GM's buttons belong in the scene's `gm.ts` (`g.rigs`), which never reaches
 * players; `controls` here is read only where `gm.ts` names none for a rig, and its labels are in the players' bundle.
 */
export interface RigModule {
  rigs?: Readonly<Record<string, RigFactory>>;
  controls?: Readonly<Record<string, RigControls>>;
}
