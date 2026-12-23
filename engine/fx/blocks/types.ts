// The seam between the runtime and the blocks: what one instance of a block is given, and what it gives back.
import type * as THREE from 'three';
import type { BlockType } from '../../../shared/fx/catalog.ts';
import type { CompiledBlock, Instance } from '../../../shared/fx/compile.ts';
import type { Place, Resolved } from '../../../shared/fx/types.ts';
import type { Id } from '../../../shared/model.ts';
import type { TokenActor } from '../../table/tokens/types.ts';
import type { FxAudio } from '../audio.ts';
import type { CastContext } from '../context.ts';
import type { Grade } from '../grade.ts';
import type { FxHost } from '../host.ts';
import type { FxLevel, FxQuality } from '../index.ts';
import type { LightPool } from '../lights.ts';
import type { Prims } from '../prims/index.ts';
import type { ScreenLayer } from '../screen.ts';

/**
 * How one figurine is drawn differently this frame, summed over every effect that touches it, and written once per
 * frame through TokenActor.pose(). Identity: zero vectors, yaw 0, scale 1, both flags true.
 */
export interface FxPose {
  /** Moves the whole token: body, base ring and name plate. World metres. Only a relocation uses it. */
  carry: THREE.Vector3;
  /** Moves the body only; base ring and name plate stay where the token is. World metres. */
  offset: THREE.Vector3;
  /** Radians added to the facing. */
  yaw: number;
  /** Multiplies the body about its feet. */
  scale: THREE.Vector3;
  /** False hides the body. */
  visible: boolean;
  /** False hides base ring and name plate as well. */
  chrome: boolean;
}

export interface BlockEnv {
  host: FxHost;
  cast: CastContext;
  block: CompiledBlock;
  inst: Instance;
  prims: Prims;
  screen: ScreenLayer;
  grade: Grade;
  lights: LightPool;
  audio: FxAudio;
  quality: FxQuality;
  level: FxLevel;
  /** Seconds this instance lives. */
  life: number;
  /** Seeded for this instance: mulberry32(inst.seed). */
  rand(): number;
  /** World position of an anchor for this instance, this frame's pose included. A latched anchor keeps the point fixed at the start. */
  place(p: Place, out: THREE.Vector3): THREE.Vector3;
  /** The figurine behind an anchor: sizes from this screen, else from the event. Null for a ground anchor. */
  figure(p: Place): { token: Id; actor: TokenActor | null; height: number; radius: number } | null;
  /** This frame's pose of a figurine, to add to. Null when this screen does not have the figurine. */
  pose(token: Id): FxPose | null;
}

export interface BlockInstance {
  /** t: seconds since this instance started. k = t / life, 0..1. Any t, in any order. */
  update(t: number, k: number): void;
  /** Give back every pooled object. Must not throw. */
  release(): void;
}

export interface BlockImpl<T extends BlockType> {
  /** Build one instance. Null: nothing to draw (a pool is empty, the figurine is not on this screen). */
  create(env: BlockEnv, p: Resolved<T>): BlockInstance | null;
}
