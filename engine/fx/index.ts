// The fx runtime of one page: casts become effects on the server's clock, so that every screen shows the same instant.
import * as THREE from 'three';
import type { BlockType } from '../../shared/fx/catalog.ts';
import { compileFx, type Timeline } from '../../shared/fx/compile.ts';
import type { Id } from '../../shared/model.ts';
import type { CastEvent } from '../../shared/protocol.ts';
import type { TokenActors } from '../table/tokens/types.ts';
import { createFxAudio, type FxAudio } from './audio.ts';
import { IMPL } from './blocks/index.ts';
import type { BlockImpl } from './blocks/types.ts';
import { createCodeInstance } from './code/run.ts';
import { createCastContext } from './context.ts';
import { createGrade } from './grade.ts';
import type { FxHost } from './host.ts';
import { createLightPool } from './lights.ts';
import { createEffect, type Effect, type EffectDeps } from './player.ts';
import { createPoses } from './poses.ts';
import { createPrims, type PrimKind, type Prims } from './prims/index.ts';
import { createScreen } from './screen.ts';
import { trackLoad } from '../loading/track.ts';

/** Point lights of the pool on high quality */
const LIGHTS = 2;
/** Effects at once on high quality; half on low. */
const MAX_EFFECTS = 8;
const MAX_VOICES = 8;
/** The fade of an effect that makes room, and of one a snapshot no longer lists. */
const STOP_FADE_MS = 150;

export type FxQuality = 'high' | 'low';
/** Per screen: everything; no shake, weak flashes, still banners; only blocks with info: true. */
export type FxLevel = 'full' | 'soft' | 'off';

export interface PlayOptions {
  /** 'server' (default): fx time follows the server clock. 'manual': the caller seeks; it starts held at 0. */
  clock?: 'server' | 'manual';
  /** Stand-ins to use instead of the scene's figurines. */
  actors?: TokenActors;
  /** Default true. */
  sound?: boolean;
  /** Manual clock only: start over at the end. */
  loop?: boolean;
  /** Manual clock only: playback speed, default 1. */
  rate?: number;
  /** Play only this block (index in fx.blocks). */
  solo?: number;
}

export interface FxHandle {
  readonly id: Id;
  readonly timeline: Timeline;
  /** Fx time now, seconds. */
  time(): number;
  /** Manual clock: jump to t and hold there. */
  seek(t: number): void;
  pause(): void;
  resume(): void;
  /** Ends the effect; world blocks fade over fadeMs (default 0). */
  stop(fadeMs?: number): void;
  /** Resolves when the effect has ended or was stopped. */
  readonly done: Promise<void>;
}

export interface FxStats {
  effects: number;
  instances: number;
  /** Instances not drawn because a pool was empty, since the page loaded. */
  dropped: number;
  /** Blocks switched off after throwing, since the page loaded. */
  errors: number;
  pools: Record<PrimKind | 'lights' | 'voices', [used: number, cap: number]>;
  quality: FxQuality;
  level: FxLevel;
  /** Moving average of the frame time while effects play, ms. */
  frameMs: number;
}

export interface FxRuntime {
  /**
   * Every frame, before the engine decides whether to draw. True while a redraw is needed: the frame is drawn over the
   * cached shadow map unless `shadows()` says otherwise.
   */
  tick(): boolean;
  /**
   * Asked after a `tick` that returned true: whether that frame moved something that casts a shadow. Only the poses of
   * figurines do (the frame an effect poses one, and the frame it goes back to rest); the effects' own meshes, sprites
   * and lights cast nothing.
   */
  shadows(): boolean;
  /** Only on frames that are drawn, after the camera matrices are final. */
  place(width: number, height: number): void;
  /** Start an effect, or join it in progress when its start is in the past. An event whose id is playing returns that handle. */
  play(ev: CastEvent, o?: PlayOptions): FxHandle;
  get(id: Id): FxHandle | null;
  /** After a snapshot: stop server-clock effects that are not listed, start the listed ones that are not playing. */
  sync(events: readonly CastEvent[]): void;
  stop(id: Id, fadeMs?: number): void;
  /** Every effect on the server clock. */
  stopServer(fadeMs?: number): void;
  stopAll(): void;
  /** The first level is 'soft' under reduced motion, else 'full'. */
  setLevel(level: FxLevel): void;
  level(): FxLevel;
  active(): number;
  readonly prims: Prims;
  readonly audio: FxAudio;
  stats(): FxStats;
  dispose(): void;
}

/** Call it inside AppOptions.extend, before the first frame is drawn: the light pool then is part of the scene's first shader compile. */
export function createFx(host: FxHost): FxRuntime {
  const root = new THREE.Group();
  root.name = 'fx-root';
  host.scene.add(root);
  const prims = createPrims(root);
  // A light added or removed recompiles every lit shader. So the pool is made when high effect detail and extra lights
  // are first both on (at the start, or once, when the player raises them), and stays when they are lowered: it then
  // hands out nothing, and a cheaper setting never costs a compile.
  const extraLights = () => host.extraLights?.() !== false;
  const wanted = () => host.quality() && extraLights();
  let pool = createLightPool(host.scene, wanted() ? LIGHTS : 0);
  const lights = {
    get size() {
      return pool.size;
    },
    get used() {
      return pool.used;
    },
    acquire: () => (wanted() ? pool.acquire() : null),
    release: (light: THREE.PointLight) => pool.release(light),
    dispose: () => pool.dispose(),
  };
  const screen = createScreen(host);
  const grade = createGrade(host);
  const audio = createFxAudio();
  const poses = createPoses();
  let quality: FxQuality = host.quality() ? 'high' : 'low';
  let level: FxLevel = host.reducedMotion ? 'soft' : 'full';
  prims.setQuality(quality);
  prims.setDensity(host.density?.() ?? 1);

  const effects: Effect[] = [];
  const byId = new Map<Id, Effect>();
  const carriers = new Map<Id, Effect>();
  const turners = new Map<Id, Effect>();
  const running: Effect[] = [];
  const counters = { dropped: 0, errors: 0 };
  let frameMs = 0;
  let lastTick = 0;
  // An effect that ended outside a frame (a stop) still owes the scene one frame that writes the grade and the
  // canvas style back.
  let settle = false;
  let disposed = false;
  /** Figurines the effects posed on the last frame and on the frame before: their shadows moved. */
  let posed = 0;
  let posedBefore = 0;

  // a failed warm-up only costs a hitch on the first cast
  const warm = () => trackLoad(prims.prewarm(host.renderer, host.camera, host.scene)).catch(() => {});
  host.onSwitch(() => {
    const q: FxQuality = host.quality() ? 'high' : 'low';
    if (q !== quality) {
      quality = q;
      prims.setQuality(q);
    }
    prims.setDensity(host.density?.() ?? 1);
    // an empty pool hands out nothing, so none of its lights is in use
    if (pool.size === 0 && wanted() && !disposed) {
      pool.dispose();
      pool = createLightPool(host.scene, LIGHTS);
      // more lights are other shaders
      void warm();
    }
    host.markDirty();
  });
  void warm();

  const impl = IMPL as Record<string, BlockImpl<BlockType> | undefined>;
  const deps: EffectDeps = {
    host,
    poses,
    prims,
    screen,
    grade,
    lights,
    audio,
    create: (env) => (env.block.type === 'code' ? createCodeInstance(env) : (impl[env.block.type]?.create(env, env.block.p as never) ?? null)),
    quality: () => quality,
    level: () => level,
    stats: counters,
    now: () => performance.now(),
    onEnd(effect) {
      const i = effects.indexOf(effect);
      if (i >= 0) effects.splice(i, 1);
      if (byId.get(effect.ev.id) === effect) byId.delete(effect.ev.id);
      settle = true;
    },
  };

  function endedHandle(ev: CastEvent, timeline: Timeline): FxHandle {
    return { id: ev.id, timeline, time: () => timeline.duration, seek() {}, pause() {}, resume() {}, stop() {}, done: Promise.resolve() };
  }

  function play(ev: CastEvent, o: PlayOptions = {}): FxHandle {
    const known = byId.get(ev.id);
    if (known) return known.handle;
    const manual = o.clock === 'manual';
    const timeline = compileFx(ev.fx, {
      target: { kind: ev.kind, area: ev.area, relocate: ev.move ? 'caster' : 'none' },
      main: ev.icon.color,
      targets: ev.targets.length,
      extra: ev.gm?.hidden.length ?? 0,
      seed: ev.seed,
    });
    const now = performance.now();
    const localStart = now - (host.clock.now() - ev.at);
    const length = timeline.instances.reduce((d, i) => Math.max(d, i.t1), timeline.duration);
    if (disposed || (!manual && (now - localStart) / 1000 > length)) return endedHandle(ev, timeline);

    const cap = quality === 'high' ? MAX_EFFECTS : MAX_EFFECTS / 2;
    let live = effects.filter((e) => !e.stopping);
    while (live.length >= cap) {
      (live.shift() as Effect).stop(STOP_FADE_MS);
      live = effects.filter((e) => !e.stopping);
    }

    const effect = createEffect(ev, timeline, createCastContext(ev, timeline), {
      manual,
      actors: o.actors ?? host.actors,
      sound: o.sound !== false,
      loop: manual && o.loop === true,
      rate: manual && typeof o.rate === 'number' && Number.isFinite(o.rate) ? o.rate : 1,
      solo: typeof o.solo === 'number' ? o.solo : null,
      localStart,
    }, deps);
    effects.push(effect);
    byId.set(ev.id, effect);
    host.markDirty();
    return effect.handle;
  }

  return {
    tick() {
      if (effects.length === 0) {
        if (!settle) return false;
        settle = false;
        grade.apply();
        screen.apply();
        host.markDirty();
        return true;
      }
      const now = performance.now();
      if (lastTick > 0) {
        const dt = Math.min(now - lastTick, 100);
        frameMs = frameMs === 0 ? dt : frameMs * 0.9 + dt * 0.1;
      }
      lastTick = now;
      poses.begin();
      try {
        // Travel and facing are owned apart: a newer cast that only turns, or only moves, must not take the other
        // term from an older one, or the figurine jumps to where the store already put it.
        carriers.clear();
        turners.clear();
        for (const e of effects) {
          if (e.stopping) continue;
          if (e.ev.move !== null && e.handle.timeline.track !== null) carriers.set(e.ev.caster.token, e);
          if (e.ev.face !== null) turners.set(e.ev.caster.token, e);
        }
        running.length = 0;
        running.push(...effects);
        for (const e of running) e.frame(now, carriers.get(e.ev.caster.token) === e, turners.get(e.ev.caster.token) === e);
      } finally {
        // whatever failed, no figurine stays displaced, the scene dark or the canvas shifted
        poses.end();
        grade.apply();
        screen.apply();
        settle = false;
        posedBefore = posed;
        posed = poses.touched();
      }
      if (effects.length === 0) lastTick = 0;
      // the frame is drawn because tick says so; the shadow pass only when a figurine moved (`shadows`)
      return true;
    },
    shadows: () => posed > 0 || posedBefore > 0,
    place(width, height) {
      screen.paint(width, height);
    },
    play,
    get: (id) => byId.get(id)?.handle ?? null,
    sync(events) {
      const listed = new Set(events.map((e) => e.id));
      for (const e of effects.slice()) if (!e.manual && !listed.has(e.ev.id)) e.stop(STOP_FADE_MS);
      for (const ev of events) if (!byId.has(ev.id)) play(ev);
    },
    stop(id, fadeMs = 0) {
      byId.get(id)?.stop(fadeMs);
    },
    stopServer(fadeMs = 0) {
      for (const e of effects.slice()) if (!e.manual) e.stop(fadeMs);
    },
    stopAll() {
      for (const e of effects.slice()) e.stop(0);
    },
    setLevel(l) {
      level = l;
      host.markDirty();
    },
    level: () => level,
    active: () => effects.length,
    prims,
    audio,
    stats() {
      return {
        effects: effects.length,
        instances: effects.reduce((n, e) => n + e.live(), 0),
        dropped: counters.dropped,
        errors: counters.errors,
        pools: { ...prims.used(), lights: [lights.used, lights.size], voices: [audio.voices, MAX_VOICES] },
        quality,
        level,
        frameMs,
      };
    },
    dispose() {
      if (disposed) return;
      for (const e of effects.slice()) e.stop(0);
      disposed = true;
      host.scene.remove(root);
      prims.dispose();
      lights.dispose();
      screen.dispose();
      grade.dispose();
      audio.dispose();
    },
  };
}
