// Runs one code block the way the runtime runs a block, so that a code effect cannot leave anything behind.
import * as THREE from 'three';
import type { CodeFxId } from '../../../shared/fx/code-catalog.ts';
import type { ResolvedCode } from '../../../shared/fx/types.ts';
import type { BlockEnv, BlockInstance } from '../blocks/types.ts';
import type { CodeEnv, CodeFx } from './api.ts';
import { CODE_IMPL } from './index.ts';

/**
 * One instance of the code block `env.block` (its `code` member names the effect and holds the resolved parameters).
 * It builds the CodeEnv (a root group in the scene, the `own` registry, the camera), calls CODE_IMPL[effect].create,
 * and on release removes the group and disposes what was registered. Null when this build has no module for the effect.
 */
export function createCodeInstance(env: BlockEnv): BlockInstance | null {
  const code = env.block.code;
  if (!code || !Object.hasOwn(CODE_IMPL, code.effect)) return null;
  const fx = CODE_IMPL[code.effect as CodeFxId] as CodeFx<CodeFxId>;
  const root = new THREE.Group();
  root.name = `fx-code-${code.effect}`;
  env.host.scene.add(root);
  const owned: Array<{ dispose(): void }> = [];
  // on top of env, not a copy of it: a member read through a getter (the life of a lasting effect, engine/fx/lasting.ts)
  // keeps answering what it is now
  const codeEnv: CodeEnv = Object.assign(Object.create(env) as BlockEnv, {
    root,
    own<T extends { dispose(): void }>(resource: T): T {
      owned.push(resource);
      return resource;
    },
    camera: env.host.camera,
  });

  let done = false;
  function clear(): void {
    done = true;
    root.removeFromParent();
    // the instance buffers of an InstancedMesh live on the GPU apart from its geometry: an effect never registers them
    root.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) owned.push(o as THREE.InstancedMesh);
    });
    for (const resource of owned.splice(0)) {
      try {
        resource.dispose();
      } catch {
        // one resource that fails to go must not keep the others
      }
    }
  }

  let live: ReturnType<CodeFx<CodeFxId>['create']>;
  try {
    live = fx.create(codeEnv, code.p as ResolvedCode<CodeFxId>);
  } catch (error) {
    // the runtime counts and reports the failure; what the effect built before it threw goes now
    clear();
    throw error;
  }
  return {
    update(t, k) {
      live.update(t, k);
    },
    release() {
      if (done) return;
      try {
        live.dispose?.();
      } catch {
        // release must not throw; the group and the registered resources still go
      }
      clear();
    },
  };
}
