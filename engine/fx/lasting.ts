// The lasting effects of one page: the code blocks a real cast left on figurines (token `effects`), each played from
// the server moment its block started, for as long as the server lists it, then faded over its `out`. A figurine joined
// late shows the effect in its loop. Render on demand: an effect draws only while its figurine is drawn, on a shown level
// and inside the view; it asks for frames only while it moves (the setting «Декоративная анимация» on, or its own rise
// or fade), so with nothing on screen, or everything at rest, the layer costs no frame. Additive light: no shadow.
import * as THREE from 'three';
import { compileFx } from '../../shared/fx/compile.ts';
import type { CompiledBlock, Timeline } from '../../shared/fx/compile.ts';
import type { FxSpec, Place } from '../../shared/fx/types.ts';
import type { EffectBlock, Id } from '../../shared/model.ts';
import type { CastEvent } from '../../shared/protocol.ts';
import { mulberry32 } from '../../shared/rng.ts';
import type { TokenActor } from '../table/tokens/types.ts';
import type { BlockEnv, BlockInstance } from './blocks/types.ts';
import { createCodeInstance } from './code/run.ts';
import { createCastContext } from './context.ts';
import { hostAbove, type FxHost } from './host.ts';

/** One lasting effect as the page plays it: from a token's `effects`, with the figurine that carries it. */
export interface LastingEffect {
  id: Id;
  token: Id;
  block: EffectBlock;
  palette?: Record<string, string>;
  color: string;
  /** Server ms: t = 0 of the effect. */
  t0: number;
  seed: number;
}

export interface LastingLayer {
  /** The effects every figurine of this page carries now. One no longer listed fades over its `out` and goes. */
  set(list: readonly LastingEffect[]): void;
  /** A frame hook: true while something on screen moves or changed. */
  tick(): boolean;
  /** Instances drawn now. */
  active(): number;
  dispose(): void;
}

export interface LastingDeps {
  /** The setting «Декоративная анимация»: off, an effect at full light rests in its pose and asks for no frames. */
  decor(): boolean;
}

/**
 * A late joiner's time runs from LOOP_FROM seconds on in a loop of LOOP_LENGTH: past any rise, and small enough for the
 * shaders' float time. Every page wraps the same server moment the same way.
 */
export const LOOP_FROM = 60;
export const LOOP_LENGTH = 600;
/** The out time of an effect that names none. */
const OUT = 0.8;

const wrap = (t: number): number => (t <= LOOP_FROM + LOOP_LENGTH ? t : LOOP_FROM + ((t - LOOP_FROM) % LOOP_LENGTH));

interface Entry {
  e: LastingEffect;
  block: CompiledBlock | null;
  timeline: Timeline | null;
  live: BlockInstance | null;
  /** The drawn node it traced, to build again when the figurine's visual is swapped. */
  body: THREE.Object3D | null | undefined;
  /** Effect time of its removal, and the server moment of it; null while listed. */
  removedT: number | null;
  removedAt: number;
  /** Seconds from t = 0 to full light (`in`), and of the fade (`out`). */
  rise: number;
  out: number;
  /** It needs one more update even at rest (just built, swapped, a change of the figurine). */
  stale: boolean;
  /** It moved on its last update: the first frame at rest still draws, to land on its resting light. */
  moved: boolean;
}

function num(v: unknown, def: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : def;
}

/** The block of an effect compiled as the cast compiled it; null when this build cannot draw it. */
function compiled(e: LastingEffect): { block: CompiledBlock; timeline: Timeline } | null {
  const fx = (e.palette ? { palette: e.palette, blocks: [e.block] } : { blocks: [e.block] }) as unknown as FxSpec;
  try {
    const timeline = compileFx(fx, { target: { kind: 'self' }, main: e.color, targets: 0, seed: e.seed });
    const block = timeline.blocks[0];
    return block && block.code ? { block, timeline } : null;
  } catch {
    return null;
  }
}

export function createLasting(host: Pick<FxHost, 'scene' | 'camera' | 'markDirty' | 'shownAt' | 'onSwitch' | 'quality' | 'actors' | 'clock'>, deps: LastingDeps): LastingLayer {
  const entries = new Map<Id, Entry>();
  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const ball = new THREE.Sphere();
  const feet = new THREE.Vector3();
  let quality: 'high' | 'low' = host.quality() ? 'high' : 'low';
  let rebuild = false;
  let disposed = false;
  host.onSwitch(() => {
    const q = host.quality() ? 'high' : 'low';
    if (q === quality) return;
    quality = q;
    rebuild = true;
    host.markDirty();
  });

  function release(x: Entry): void {
    if (!x.live) return;
    try {
      x.live.release();
    } catch {
      // release must not throw; the instance is forgotten either way
    }
    x.live = null;
    x.body = undefined;
  }

  /** Seconds of effect time at the server moment `now`: wrapped while listed, run on from the removal while it fades. */
  function timeOf(x: Entry, now: number): number {
    if (x.removedT !== null) return x.removedT + Math.max(0, now - x.removedAt) / 1000;
    return wrap(Math.max(0, now - x.e.t0) / 1000);
  }

  function build(x: Entry, actor: TokenActor): void {
    if (!x.block || !x.timeline) return;
    const block = x.block;
    const ev: CastEvent = {
      id: x.e.id, at: x.e.t0, dur: block.life, seed: x.e.seed, by: '', name: '', icon: { glyph: '', color: x.e.color },
      kind: 'self', area: null, caster: { token: x.e.token, p: [0, 0, 0], ry: 0, h: actor.height, r: actor.radius }, targets: [], picked: false,
      point: [0, 0, 0], face: null, move: null, committed: true, fx: { blocks: [] } as unknown as FxSpec,
    };
    const inst = x.timeline.instances[0] ?? { block: 0, r: 0, f: -1, t0: 0, t1: block.life, seed: x.e.seed };
    const env = {
      host: hostAbove(host, () => host.actors.handle(x.e.token)?.lift?.() ?? 0),
      cast: createCastContext(ev, x.timeline),
      block,
      inst,
      prims: null,
      screen: null,
      grade: null,
      lights: null,
      audio: null,
      quality,
      level: 'full',
      rand: mulberry32(inst.seed),
      place(p: Place, out: THREE.Vector3) {
        const a = host.actors.handle(x.e.token);
        if (a) a.feet(out);
        const h = a ? a.height : 1.7;
        out.y += p.part === 'feet' ? 0.03 : p.part === 'center' ? 0.55 * h : p.part === 'head' ? 0.92 * h : h + 0.3;
        return out;
      },
      figure() {
        const a = host.actors.handle(x.e.token);
        return a ? { token: x.e.token, actor: a, height: a.height, radius: a.radius } : null;
      },
      pose: () => null,
    } as unknown as BlockEnv;
    // its end is the moment it is removed and has faded: the effect reads it on every update
    Object.defineProperty(env, 'life', { get: () => (x.removedT === null ? Infinity : x.removedT + x.out), enumerable: true });
    try {
      x.live = createCodeInstance(env);
    } catch (error) {
      x.live = null;
      console.warn('[fx] lasting', x.e.id, error);
    }
    if (!x.live) x.block = null;
    x.body = actor.drawn ? actor.drawn() : null;
    x.stale = true;
  }

  function onScreen(actor: TokenActor): boolean {
    if (!actor.visible) return false;
    actor.feet(feet);
    // high over its floor it is still of that floor
    if (!host.shownAt(feet.y - (actor.lift?.() ?? 0))) return false;
    ball.center.set(feet.x, feet.y + actor.height / 2, feet.z);
    ball.radius = Math.max(actor.height, 1) * 0.75 + 0.5;
    return frustum.intersectsSphere(ball);
  }

  return {
    set(list) {
      if (disposed) return;
      const now = host.clock.now();
      const listed = new Set<Id>();
      for (const e of list) {
        listed.add(e.id);
        const was = entries.get(e.id);
        if (was && was.removedT === null && was.e.t0 === e.t0 && was.e.token === e.token) continue;
        if (was) {
          release(was);
          entries.delete(e.id);
        }
        const c = compiled(e);
        const params = (c?.block.code?.p ?? {}) as Record<string, unknown>;
        entries.set(e.id, {
          e, block: c?.block ?? null, timeline: c?.timeline ?? null, live: null, body: undefined,
          removedT: null, removedAt: 0, rise: num(params.in, 0), out: num(params.out, OUT), stale: true, moved: false,
        });
      }
      for (const [id, x] of entries) {
        if (listed.has(id) || x.removedT !== null) continue;
        if (!x.live) {
          entries.delete(id);
          continue;
        }
        x.removedT = timeOf(x, now);
        x.removedAt = now;
        x.stale = true;
      }
      host.markDirty();
    },
    tick() {
      if (disposed || entries.size === 0) return false;
      const now = host.clock.now();
      const camera = host.camera;
      camera.updateMatrixWorld();
      view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(view);
      const decor = deps.decor();
      let draw = false;
      if (rebuild) {
        rebuild = false;
        for (const x of entries.values()) if (x.live) {
          release(x);
          draw = true;
        }
      }
      for (const [id, x] of entries) {
        const t = timeOf(x, now);
        if (x.removedT !== null && t >= x.removedT + x.out) {
          if (x.live) draw = true;
          release(x);
          entries.delete(id);
          continue;
        }
        if (!x.block) continue;
        const actor = host.actors.handle(x.e.token);
        if (!actor || !onScreen(actor)) {
          if (x.live) {
            release(x);
            draw = true;
          }
          continue;
        }
        if (!x.live) build(x, actor);
        if (!x.live) continue;
        const body = actor.drawn ? actor.drawn() : null;
        if (body !== x.body) {
          x.body = body;
          x.stale = true;
        }
        const moving = decor || x.removedT !== null || t <= x.rise;
        if (!moving && !x.stale && !x.moved) continue;
        try {
          x.live.update(t, 0);
        } catch (error) {
          console.warn('[fx] lasting', x.e.id, error);
          release(x);
          x.block = null;
        }
        x.stale = false;
        x.moved = moving;
        draw = true;
      }
      return draw;
    },
    active() {
      let n = 0;
      for (const x of entries.values()) if (x.live) n++;
      return n;
    },
    dispose() {
      if (disposed) return;
      for (const x of entries.values()) release(x);
      entries.clear();
      disposed = true;
    },
  };
}
