// Point lights for effects, all made at the start: a light added later would recompile every lit shader mid-cast.
import * as THREE from 'three';

export interface LightPool {
  /** A point light with intensity 0, or null when all are taken. */
  acquire(): THREE.PointLight | null;
  release(light: THREE.PointLight): void;
  readonly size: number;
  dispose(): void;
}

/** Adds `size` point lights with intensity 0 to the scene at once: later the light count, and so every lit shader, never changes. */
export function createLightPool(scene: THREE.Scene, size: number): LightPool & { readonly used: number } {
  const all: THREE.PointLight[] = [];
  const free: THREE.PointLight[] = [];
  for (let i = 0; i < size; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 0, 1.6);
    light.name = 'fx-light';
    light.castShadow = false;
    // stays visible: a hidden light would change the light count, and with it every lit shader
    scene.add(light);
    all.push(light);
    free.push(light);
  }
  return {
    size,
    get used() {
      return all.length - free.length;
    },
    acquire: () => free.pop() ?? null,
    release(light) {
      if (!all.includes(light) || free.includes(light)) return;
      light.intensity = 0;
      free.push(light);
    },
    dispose() {
      for (const light of all) {
        scene.remove(light);
        light.dispose();
      }
      all.length = 0;
      free.length = 0;
    },
  };
}
