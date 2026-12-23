// What a code effect is given and what it gives back. Code effects ship in the players' bundle: words and
// colours reach them only through their parameters, at the moment of the cast.
import type * as THREE from 'three';
import type { CodeFxId } from '../../../shared/fx/code-catalog.ts';
import type { ResolvedCode } from '../../../shared/fx/types.ts';
import type { BlockEnv } from '../blocks/types.ts';

export interface CodeEnv extends BlockEnv {
  /** Add your own objects here, in world coordinates. The group is removed when the block ends. */
  root: THREE.Group;
  /** Register a geometry, material or texture you created; it is disposed when the block ends. */
  own<T extends { dispose(): void }>(resource: T): T;
  /** Read only. */
  camera: THREE.PerspectiveCamera;
}

export interface CodeFx<C extends CodeFxId> {
  /** Build everything. It may be called with the effect already under way (late join, seek). */
  create(env: CodeEnv, p: ResolvedCode<C>): {
    /** Draw the state at t seconds since the block started; k = t / dur. A function of t alone: it is called with any t in any order. */
    update(t: number, k: number): void;
    /** For what `root` and `own` do not cover. */
    dispose?(): void;
  };
}
