// The lasting effects of a 2D page, as engine/fx/lasting.ts plays them on the 3D page: the code blocks a real
// cast left on figurines (token `effects`), each from the server moment its block started, for as long as the server
// lists it, then faded over its `out`; a late joiner sees it in its loop. Drawn by the 2D twins of the code effects
// (fx/code: `contour` for the mindsets and the like, `dance` for the song); a block without a twin shows nothing here,
// its chip still tells of it. An effect draws only while its figurine is on the map and in the view. It asks for frames
// at the full rate only while it rises or fades; at rest it moves at REST_HZ on a timer (no frame loop), and with the
// device's «reduce motion» it rests in its pose. Its named pose channel shares the token compositor with real casts.

import { compileFx, type CompiledBlock, type Timeline } from '../../shared/fx/compile.ts';
import type { FxSpec, Place } from '../../shared/fx/types.ts';
import type { EffectBlock, Id } from '../../shared/model.ts';
import type { ServerClock } from '../../engine/net/clock.ts';
import type { App2d, DrawFrame } from '../app.ts';
import type { TokenLayer2d, TokenPose2d } from '../tokens/layer.ts';
import { createCodeFx2d, paintCodeFx2d, type CodeEnv2d, type CodeFx2d, type Frame2d, type Paint2d } from './code/index.ts';
import { addFramePoses2d } from './poses.ts';

/** One lasting effect as the page plays it: from a token's `effects`, with the figurine that carries it. */
export interface LastingEffect2d {
  id: Id;
  token: Id;
  block: EffectBlock;
  palette?: Record<string, string>;
  color: string;
  /** Server ms: t = 0 of the effect. */
  t0: number;
  seed: number;
}

export interface Lasting2d {
  /** The effects every figurine of this page carries now. One no longer listed fades over its `out` and goes. */
  set(list: readonly LastingEffect2d[]): void;
  /** Effects drawn now. */
  active(): number;
  /** Refresh poses before the transient runtime resolves this frame's following anchors. */
  refresh(): void;
  info(): { effects: number; active: number; frames: boolean; timer: boolean; still: boolean };
  dispose(): void;
}

/** The same loop as the 3D page (engine/fx/lasting.ts): every page wraps the same server moment the same way. */
export const LOOP_FROM = 60;
export const LOOP_LENGTH = 600;
const OUT = 0.8;
/** Updates a second of an effect at rest. */
export const REST_HZ = 8;
/** Screen pixels round a figurine's centre that still count as in view. */
const MARGIN_PX = 80;

const wrap = (t: number): number => (t <= LOOP_FROM + LOOP_LENGTH ? t : LOOP_FROM + ((t - LOOP_FROM) % LOOP_LENGTH));
const num = (v: unknown, def: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : def);

/** Every lasting effect the figurines carry, as the layer plays them. */
export function lastingOf2d(tokens: Iterable<{ id: Id; effects?: ReadonlyArray<Omit<LastingEffect2d, 'token'>> }>): LastingEffect2d[] {
  const out: LastingEffect2d[] = [];
  for (const t of tokens) {
    for (const e of t.effects ?? []) {
      const one: LastingEffect2d = { id: e.id, token: t.id, block: e.block, color: e.color, t0: e.t0, seed: e.seed };
      if (e.palette !== undefined) one.palette = e.palette;
      out.push(one);
    }
  }
  return out;
}

interface Entry {
  e: LastingEffect2d;
  block: CompiledBlock | null;
  timeline: Timeline | null;
  live: CodeFx2d | null;
  env: CodeEnv2d | null;
  frame: Frame2d | null;
  removedT: number | null;
  removedAt: number;
  rise: number;
  out: number;
}

function compiled(e: LastingEffect2d): { block: CompiledBlock; timeline: Timeline } | null {
  const fx = (e.palette ? { palette: e.palette, blocks: [e.block] } : { blocks: [e.block] }) as unknown as FxSpec;
  try {
    const timeline = compileFx(fx, { target: { kind: 'self' }, main: e.color, targets: 0, seed: e.seed });
    const block = timeline.blocks[0];
    return block && block.code ? { block, timeline } : null;
  } catch {
    return null;
  }
}

export interface Lasting2dDeps {
  ctx: Pick<App2d, 'addDraw' | 'addFrame' | 'markDirty' | 'view' | 'screen' | 'toScreen' | 'device'>;
  tokens: Pick<TokenLayer2d, 'at' | 'radius' | 'facing' | 'onDraw' | 'setPoses'> & Partial<Pick<TokenLayer2d, 'visual'>>;
  clock: Pick<ServerClock, 'now'>;
  /** The same view detail as transient FX; touch devices default to low. */
  quality?(): 'low' | 'high';
}

export function createLasting2d({ ctx, tokens, clock, quality: detail }: Lasting2dDeps): Lasting2d {
  const entries = new Map<Id, Entry>();
  const still = ctx.device.reducedMotion;
  const quality = detail ?? (() => ctx.device.coarse ? 'low' : 'high');
  let disposed = false;
  let ticking: (() => void) | null = null;
  let resting: ReturnType<typeof setInterval> | null = null;
  const warned = new Set<string>();
  let lastPosition = '';

  function positionKey(): string {
    // not where the view stands: a map drawn along by a hand would wake the effects, and they the figurines, at every frame
    return JSON.stringify([ctx.view().scale, [...entries.values()].map(({ e }) => [e.token, tokens.at(e.token), tokens.facing(e.token), tokens.radius(e.token), onScreen(e.token)])]);
  }

  function timeOf(x: Entry, now: number): number {
    if (x.removedT !== null) return x.removedT + Math.max(0, now - x.removedAt) / 1000;
    return wrap(Math.max(0, now - x.e.t0) / 1000);
  }

  function onScreen(token: Id): boolean {
    const at = tokens.at(token);
    if (!at) return false;
    const [sx, sy] = ctx.toScreen(at[0], at[1]);
    const { w, h } = ctx.screen();
    const pad = MARGIN_PX + tokens.radius(token) * ctx.view().scale;
    return sx > -pad && sy > -pad && sx < w + pad && sy < h + pad;
  }

  function build(x: Entry): void {
    if (!x.block || !x.timeline) return;
    const token = x.e.token;
    const inst = x.timeline.instances[0];
    const env: CodeEnv2d = {
      life: x.removedT === null ? Infinity : x.removedT + x.out,
      seed: inst?.seed ?? x.e.seed,
      place(p: Place) {
        const at = tokens.at(token);
        if (!at) return null;
        const visual = tokens.visual?.(token, 'lasting');
        // the offset is [right, up, forward] of the figurine's facing; a map from above drops the height
        const ry = visual?.facing ?? tokens.facing(token);
        const [right, , fwd] = p.offset;
        const [fx, fz] = [Math.sin(ry), Math.cos(ry)];
        return { x: (visual?.x ?? at[0]) + -fz * right + fx * fwd, z: (visual?.z ?? at[1]) + fx * right + fz * fwd };
      },
      figure: () => {
        if (!tokens.at(token)) return null;
        const visual = tokens.visual?.(token, 'lasting');
        return { id: token, radius: visual?.radius ?? tokens.radius(token), facing: visual?.facing ?? tokens.facing(token) };
      },
      get quality() { return quality(); },
      reducedMotion: still,
    };
    try {
      x.live = createCodeFx2d(x.block, env);
      x.env = env;
    } catch (error) {
      x.live = null;
      warn(x, error);
    }
    if (!x.live) x.block = null;
  }

  function warn(x: Entry, error: unknown): void {
    const key = x.block?.code?.effect ?? x.e.block.type;
    if (warned.has(key)) return;
    warned.add(key);
    console.warn('[fx2d] lasting', x.e.id, error);
  }

  /** Samples every effect on screen at the server moment now. True while one rises or fades. */
  function step(): boolean {
    const now = clock.now();
    let changing = false;
    const poses = new Map<Id, TokenPose2d>();
    for (const [id, x] of entries) {
      const t = timeOf(x, now);
      if (x.removedT !== null && t >= x.removedT + x.out) {
        entries.delete(id);
        continue;
      }
      if (!x.block) continue;
      if (!onScreen(x.e.token)) {
        x.frame = null;
        if (x.removedT !== null) entries.delete(id);
        continue;
      }
      if (!x.live) build(x);
      if (!x.live || !x.env) continue;
      x.env.life = x.removedT === null ? Infinity : x.removedT + x.out;
      try {
        // with «reduce motion» the twins hold their pose by themselves (env.reducedMotion)
        x.frame = x.live.sample(t);
        addFramePoses2d(poses, x.frame.poses);
      } catch (error) {
        warn(x, error);
        x.live = null;
        x.block = null;
        x.frame = null;
      }
      if (x.removedT !== null || t <= x.rise) changing = true;
    }
    tokens.setPoses(poses, 'lasting');
    ctx.markDirty('under');
    ctx.markDirty('over');
    return changing;
  }

  /** Full-rate frames while something rises or fades; a slow timer while what is on screen rests and moves. */
  function wake(): void {
    if (disposed) return;
    lastPosition = positionKey();
    const changing = step();
    if (changing && !ticking) {
      ticking = ctx.addFrame(() => {
        if (step()) return true;
        ticking?.();
        ticking = null;
        rest();
        return false;
      });
    }
    if (!changing) rest();
  }

  function rest(): void {
    const any = [...entries.values()].some((x) => x.frame !== null);
    if (any && !still && resting === null) resting = setInterval(() => { step(); rest(); }, 1000 / REST_HZ);
    if ((!any || still) && resting !== null) {
      clearInterval(resting);
      resting = null;
    }
  }

  const paint = (g: CanvasRenderingContext2D, f: DrawFrame, which: 'under' | 'over'): void => {
    const [ox, oy] = f.toScreen(0, 0);
    const s = f.view.scale;
    for (const x of entries.values()) {
      const list: Paint2d[] | undefined = x.frame?.[which];
      if (!list || list.length === 0) continue;
      g.save();
      g.transform(s, 0, 0, s, ox, oy);
      paintCodeFx2d(g, list, s * f.dpr, quality());
      g.restore();
    }
  };

  const offs = [
    ctx.addDraw('under', (g, f) => paint(g, f, 'under'), 15),
    ctx.addDraw('over', (g, f) => paint(g, f, 'over'), 15),
    // the figurines moved or the view did: the effects follow their discs on the same frame (under and over only)
    tokens.onDraw(() => {
      if (entries.size > 0 && !ticking && positionKey() !== lastPosition) wake();
    }),
  ];

  return {
    set(list) {
      if (disposed) return;
      const now = clock.now();
      const listed = new Set<Id>();
      for (const e of list) {
        listed.add(e.id);
        const was = entries.get(e.id);
        if (was && was.removedT === null && was.e.t0 === e.t0 && was.e.token === e.token) continue;
        if (was) entries.delete(e.id);
        const c = compiled(e);
        const params = (c?.block.code?.p ?? {}) as Record<string, unknown>;
        entries.set(e.id, {
          e, block: c?.block ?? null, timeline: c?.timeline ?? null, live: null, env: null, frame: null,
          removedT: null, removedAt: 0, rise: num(params.in, 0), out: num(params.out, OUT),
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
      }
      wake();
    },
    active: () => [...entries.values()].filter((x) => x.frame !== null).length,
    refresh() { if (!disposed && entries.size > 0) step(); },
    info: () => ({ effects: entries.size, active: [...entries.values()].filter((x) => x.frame !== null).length, frames: ticking !== null, timer: resting !== null, still }),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of offs) off();
      ticking?.();
      ticking = null;
      if (resting !== null) clearInterval(resting);
      resting = null;
      entries.clear();
      tokens.setPoses(new Map(), 'lasting');
    },
  };
}
