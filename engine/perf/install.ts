// `window.__perf` under `?debug`: the measuring harness of runner.ts bound to the running page. engine/app.ts
// calls `installPerf` from its debug block only, so nothing here runs on an ordinary address.
//
//   await __perf.run()                          the standard script: overview, orbit, walk at 1.6 m, hold
//   await __perf.run(__perf.standard({ object: 'crate', ability: 'zap', at: '<token id>' }))
//   await __perf.run([{ do: 'toggle', id: 'quality', on: false }, { do: 'orbit', frames: 360 }])
//   await __perf.run([{ do: 'preset', id: 'low' }, { do: 'toggle', id: 'motion', on: false }, { do: 'hold' }])
//   __perf.report()                             the report as Markdown
//
// A run refuses a hidden page (see runner.ts): the page must be on screen while it measures.

import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import type { FxDebug } from '../fx/debug.ts';
import type { StageOptions } from '../fx/lab.ts';
import { PRESET_IDS, type PresetId } from '../settings/quality.ts';
import { createPerf, type Perf, type PerfHost, type Vec3, type View } from './runner.ts';

const tuple = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
/** Places the default walk passes through, at most. */
const WALK_PLACES = 5;
/** How far above a point the ground under it is looked for, metres. */
const GROUND_REACH = 3;

function gpuName(renderer: THREE.WebGLRenderer): string | null {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

/** What is built (levels, scenery, roof), inside the scene's declared bounds when it has them. */
function builtBox(ctx: AppContext): THREE.Box3 {
  const box = new THREE.Box3();
  for (const l of ctx.built.levels) box.expandByObject(l.group);
  box.expandByObject(ctx.built.scenery);
  box.expandByObject(ctx.built.roof);
  if (ctx.def.bounds) {
    const declared = new THREE.Box3(new THREE.Vector3(...ctx.def.bounds.min), new THREE.Vector3(...ctx.def.bounds.max));
    if (box.isEmpty()) return declared;
    box.intersect(declared);
  }
  if (box.isEmpty()) box.setFromCenterAndSize(ctx.spawnPoint(), new THREE.Vector3(20, 4, 20));
  return box;
}

export function perfHost(ctx: AppContext): PerfHost {
  const { renderer, rig } = ctx;
  const fx = (): FxDebug | undefined => (globalThis as { __fx?: FxDebug }).__fx;
  /** The stage options of `__fx` before the harness staged its ability; null when nothing is to be put back. */
  let savedStage: StageOptions | null = null;
  return {
    visibility: () => document.visibilityState,
    onVisibility: (cb) => {
      document.addEventListener('visibilitychange', cb);
      return () => document.removeEventListener('visibilitychange', cb);
    },
    frame: (cb) => {
      requestAnimationFrame(cb);
    },
    timeout: (ms, cb) => {
      const id = setTimeout(cb, ms);
      return () => clearTimeout(id);
    },
    info: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, frames: renderer.info.render.frame }),
    // a forced frame draws the view over the cached shadow map, as a real camera move does; a moved object marks shadows
    force: () => (ctx.redraw ? ctx.redraw() : ctx.markDirty()),
    getView: () => ({ position: tuple(rig.camera.position), target: tuple(rig.controls.target) }),
    setView: (v: View) => {
      rig.flyTo({ position: new THREE.Vector3(...v.position), target: new THREE.Vector3(...v.target) }, true, true);
    },
    box: () => {
      const b = builtBox(ctx);
      return { min: tuple(b.min), max: tuple(b.max) };
    },
    fov: () => rig.camera.fov,
    aspect: () => rig.camera.aspect,
    ground: (p) => ctx.groundBelow(new THREE.Vector3(...p), GROUND_REACH)?.y ?? null,
    walkPoints: () => {
      const places = ctx.built.places.filter((p) => !p.gm).slice(0, WALK_PLACES).map((p) => tuple(p.target));
      if (places.length >= 2) return places;
      const spawn = ctx.spawnPoint();
      return [tuple(spawn.clone().add(new THREE.Vector3(-6, 0, 0))), tuple(spawn.clone().add(new THREE.Vector3(6, 0, 0)))];
    },
    toggle: (id, on) => {
      if (!Object.hasOwn(ctx.state, id)) return undefined;
      const before = ctx.state[id];
      ctx.setToggle(id, on);
      return before;
    },
    toggles: () => ({ ...ctx.state }),
    preset(id) {
      if (!ctx.quality) return false;
      if (id !== null && !(PRESET_IDS as readonly string[]).includes(id)) return false;
      ctx.quality.preview(id as PresetId | null);
      return true;
    },
    async ability(o) {
      const api = fx();
      if (!api) throw new Error('window.__fx is not installed on this page');
      savedStage ??= api.options();
      api.stage({ ...(o.at === undefined ? {} : { caster: o.at }), ...(o.targets === undefined ? {} : { targets: o.targets }), view: 'keep', caption: false });
      const info = await api.play(o.id as Parameters<FxDebug['play']>[0]);
      return { duration: info.duration };
    },
    stopAbility: () => {
      if (savedStage === null) return;
      const api = fx();
      // the effect, then the lab's stand-ins and caption, and the stage options as the developer had them
      api?.stop();
      api?.clear(savedStage);
      savedStage = null;
    },
    grab(id) {
      // a piece of the scene file, lifted out of its merged mesh; else any object of the scene by name
      const before = ctx.pieces.get(id) ? ctx.pieces.state(id) : null;
      // lifting a hidden piece would show it, and settling would not hide it again; moving what is not drawn measures nothing
      if (before === 'hidden') throw new Error(`scene piece "${id}" is hidden: show it first or move another`);
      const lifted = before === null ? null : ctx.pieces.lift(id);
      const objects: THREE.Object3D[] = lifted ? [lifted.group, ...(lifted.upper ? [lifted.upper] : [])] : [];
      if (!lifted) {
        const named = ctx.scene.getObjectByName(id);
        if (named) objects.push(named);
      }
      if (objects.length === 0) return null;
      const homes = objects.map((o) => o.position.clone());
      return {
        move(offset) {
          objects.forEach((o, i) => o.position.copy(homes[i]).add(new THREE.Vector3(...offset)));
          ctx.markShadows ? ctx.markShadows() : ctx.markDirty();
        },
        release() {
          objects.forEach((o, i) => o.position.copy(homes[i]));
          if (before === 'merged') ctx.pieces.settle(id);
          ctx.markDirty();
        },
      };
    },
    meta: () => ({
      scene: ctx.def.title,
      width: ctx.root.clientWidth,
      height: ctx.root.clientHeight,
      dpr: renderer.getPixelRatio(),
      gpu: gpuName(renderer),
    }),
  };
}

/** Puts `window.__perf` up; the function it returns takes it down. */
export function installPerf(ctx: AppContext): () => void {
  const api: Perf = createPerf(perfHost(ctx));
  const page = window as unknown as { __perf?: Perf };
  page.__perf = api;
  return () => {
    if (page.__perf === api) delete page.__perf;
  };
}
