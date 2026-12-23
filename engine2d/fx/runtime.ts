// The effects of a 2D page: a cast becomes the same timeline as on the 3D page (shared/fx/compile.ts), on the server's
// clock, so that every screen shows the same instant and hears the same sounds. Each instance of a block that has a 2D
// version (the code twins of ./code, the blocks given as `makers`) draws itself; the rest of the cast is shown by the
// auto-view of its card (plan v2, section 3): the ability's icon flashes over the caster, a line runs to the target,
// the area flashes in its shape, the figurines it reaches shudder. A relocating caster travels along the cast's track.

import { BLOCKS } from '../../shared/fx/catalog.ts';
import { CODE_FX } from '../../shared/fx/code-catalog.ts';
import { compileFx, type CompiledBlock, type Instance, type Timeline } from '../../shared/fx/compile.ts';
import type { ParamDesc } from '../../shared/fx/desc.ts';
import { aimDir, pointInArea, resolveArea, type ResolvedArea } from '../../shared/fx/geometry.ts';
import type { Place } from '../../shared/fx/types.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import type { CastEvent, CastFigure } from '../../shared/protocol.ts';
import { hash32, mulberry32 } from '../../shared/rng.ts';
import { createFxAudio, type FxAudio } from '../../engine/fx/audio.ts';
import { ease } from '../../engine/fx/ease.ts';
import type { ServerClock } from '../../engine/net/clock.ts';
import type { CastPlayer } from '../../engine/table/casts.ts';
import type { App2d, DrawFrame } from '../app.ts';
import { areaMiddle, traceArea } from '../area.ts';
import type { TokenLayer2d, TokenPose2d } from '../tokens/layer.ts';
import { createCodeFx2d, paintCodeFx2d, type Frame2d, type Paint2d, type Point2d } from './code/index.ts';
import { DEFAULT_MAKERS_2D, posesFirst2d, SCREEN_TYPES_2D } from './makers.ts';
import { addFramePoses2d, addPose2d } from './poses.ts';
import { createScreenBlock2d, emptyScreenFrame2d, mergeScreenFrames2d } from './screen/index.ts';
import type { ScreenFx2d, ScreenFrame2d, ScreenLayer2d } from './screen/types.ts';
import { fadeScreenFrame2d, mountPresentation2d } from './presentation.ts';

/** What a block of the 2D set is given: the code twins' environment and the cast's frame. */
export interface BlockEnv2d {
  life: number;
  seed: number;
  place(p: Place): Point2d | null;
  figure(p: Place): { id: string; radius: number; facing: number } | null;
  area: ResolvedArea | null;
  forward: Point2d;
  repeatIndex: number;
  targetIndex: number;
  quality: 'low' | 'high';
  reducedMotion: boolean;
}

export interface Fx2dBlock { sample(t: number): Frame2d }

/** A set of 2D blocks: which block types it draws, and one instance of one. */
export interface BlockMaker2d {
  supports(type: string): boolean;
  create(block: CompiledBlock, env: BlockEnv2d): Fx2dBlock | null;
}

/** Someone the lab puts on the map for a preview: drawn by the runtime, unknown to the table. Metres and radians. */
export interface StandIn2d { id: Id; x: number; z: number; r: number; ry: number; color: string }

/** A cast on a clock of its own: the preview's scrubber, speed and repeat. */
export interface LocalCast2d {
  readonly timeline: Timeline;
  time(): number;
  /** Jump to a moment and hold there. */
  seek(t: number): void;
  pause(): void;
  resume(): void;
  stop(): void;
  /** Resolves when it has ended or was stopped. */
  readonly done: Promise<void>;
}

export interface Fx2d extends CastPlayer {
  readonly audio: FxAudio;
  /** Effects playing now. */
  live(): number;
  /** The last casts this page was given, newest last: for `window.__fx2d` and the tests. */
  recent(): ReadonlyArray<{ id: Id; name: string; auto: boolean; blocks: string[]; ev: CastEvent }>;
  /**
   * Debug: hold every effect at fx time `t` seconds (null: run on). A held cast stays drawn there; `replay` plays a
   * cast this page was given again, from now, under a new id.
   */
  hold(t: number | null): void;
  replay(id: Id): void;
  /** A cast built on this page (a preview, the ?fx= form): the server's sync and stop leave it alone. */
  playLocal(ev: CastEvent): void;
  /** The same with its own clock. Throws when the cast does not compile. */
  playManual(ev: CastEvent, o?: { rate?: number; loop?: boolean; sound?: boolean }): LocalCast2d;
  /** The stand-ins on the map now; an empty list takes them away. */
  setStandIns(list: readonly StandIn2d[]): void;
  dispose(): void;
}

export interface Fx2dDeps {
  ctx: App2d;
  tokens: TokenLayer2d;
  clock: ServerClock;
  makers?: readonly BlockMaker2d[];
  /** A bound screen surface; normally mounted from App2d.fx. */
  screen?: ScreenLayer2d;
  /** Refresh lasting poses before following anchors are sampled. */
  beforeFrame?(): void;
  /** Detail for this view; touch devices default to low. May follow a host's graphics preference. */
  quality?(): 'low' | 'high';
}

/** The code effects with a 2D twin (engine2d/fx/code). */
const CODE_TWINS = new Set(['contour', 'dance', 'gate-ring', 'handgun', 'ink-portal', 'spectral-claw']);
/** Blocks drawn by nothing: what they do is heard, or carried by the runtime itself. */
const NOT_DRAWN = new Set(['sound', 'beat', 'dash']);
/** A sound more than this late is skipped: a late joiner hears only what is happening now. */
const SOUND_LATE = 0.15;
const SFX_GAIN = 0.7;
/** Salt of the area points, as on the 3D page, so both put a block on the same spot. */
const AREA_SALT = 0xa7ea;
/** At most this many effects at once; the oldest fades. */
const MAX_EFFECTS = 12;
const STOP_FADE_MS = 150;
/** The auto-view lasts the cast's length within these bounds, seconds. */
const AUTO_MIN = 0.9;
const AUTO_MAX = 1.8;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function paramsOf(block: CompiledBlock): { descs: Record<string, ParamDesc>; values: Record<string, unknown> } | null {
  if (block.type === 'code') {
    if (!block.code) return null;
    const desc = (CODE_FX as Record<string, { params: Record<string, ParamDesc> }>)[block.code.effect];
    return desc ? { descs: desc.params, values: block.code.p } : null;
  }
  const desc = (BLOCKS as Record<string, { params: Record<string, ParamDesc> }>)[block.type];
  return desc ? { descs: desc.params, values: block.p } : null;
}

interface Slot { live: Fx2dBlock | null; screen: ScreenFx2d | null; pose: Map<Id, TokenPose2d>; dead: boolean; fired: boolean }

/** The own clock of a preview: at `t` since `since` (null: held there), ms of this page. */
interface Manual { t: number; since: number | null; rate: number; loop: boolean; sound: boolean; end(): void }

interface Effect {
  /** Null: a cast on the table's clock. */
  manual: Manual | null;
  ev: CastEvent;
  timeline: Timeline;
  localStart: number;
  /** Seconds: the last instance's end, or the auto-view's. */
  length: number;
  slots: Slot[];
  targets: CastFigure[];
  area: ResolvedArea | null;
  forward: Point2d;
  right: Point2d;
  areaPoints: Map<number, Vec3>;
  /** The card's view plays: some drawn block of the cast has no 2D version. */
  auto: boolean;
  autoLen: number;
  stopping: { at: number; ms: number } | null;
  /** This frame's drawing. */
  under: Paint2d[];
  over: Paint2d[];
  screen: ScreenFrame2d[];
  T: number;
}

export function createFx2d(deps: Fx2dDeps): Fx2d {
  const { ctx, clock } = deps;
  const standIns = new Map<Id, StandIn2d>();
  /** The figurines of the table and the lab's stand-ins, asked the same way. */
  const tokens: Pick<TokenLayer2d, 'at' | 'radius' | 'facing' | 'visual' | 'setPoses'> = {
    at(id) {
      const s = standIns.get(id);
      return s ? [s.x, s.z] : deps.tokens.at(id);
    },
    radius: (id) => standIns.get(id)?.r ?? deps.tokens.radius(id),
    facing: (id) => standIns.get(id)?.ry ?? deps.tokens.facing(id),
    visual: (id, except) => (standIns.has(id) ? null : deps.tokens.visual?.(id, except) ?? null),
    setPoses: (poses, channel) => deps.tokens.setPoses(poses, channel),
  };
  let standPoses: ReadonlyMap<Id, TokenPose2d> = new Map();
  const makers = deps.makers ?? DEFAULT_MAKERS_2D;
  const screen = deps.screen ?? mountPresentation2d(ctx);
  const audio = createFxAudio();
  const effects: Effect[] = [];
  const byId = new Map<Id, Effect>();
  let ticking: (() => void) | null = null;
  let disposed = false;
  let posed = false;
  let posedAnchors = false;
  /** A code renderer follows all other motion, while its portal/gun never feeds back its own body offset. */
  let ownPaintPose: ReadonlyMap<Id, TokenPose2d> | null = null;
  const warned = new Set<string>();
  const warnOnce = (key: string, id: Id, error: unknown): void => {
    if (warned.has(key)) return;
    warned.add(key);
    console.warn('[fx2d]', id, key, error);
  };
  const reducedMotion = ctx.device.reducedMotion;
  const quality = deps.quality ?? (() => ctx.device.coarse ? 'low' : 'high');
  const history: Array<{ id: Id; name: string; auto: boolean; blocks: string[]; ev: CastEvent }> = [];
  let held: number | null = null;
  /** Ids of the casts this page built itself: not the server's to end. */
  const local = new Set<Id>();

  const drawn = (b: CompiledBlock): boolean => {
    if (b.off || NOT_DRAWN.has(b.type)) return true;
    if (b.type === 'code') return b.code !== null && CODE_TWINS.has(b.code.effect);
    if (SCREEN_TYPES_2D.has(b.type)) return true;
    return makers.some((m) => m.supports(b.type));
  };

  // ── Anchors ───────────────────────────────────────────────────────────────

  function casterAt(e: Effect, T: number): [number, number] | null {
    const move = e.ev.move;
    const track = e.timeline.track;
    if (!move || !track) return null;
    if (T <= track.t0) return [move.from[0], move.from[2]];
    if (T >= track.t1) return [move.to[0], move.to[2]];
    const k = (T - track.t0) / (track.t1 - track.t0);
    if (track.mode === 'blink') return k < 0.5 ? [move.from[0], move.from[2]] : [move.to[0], move.to[2]];
    const s = ease(track.ease, k);
    return [move.from[0] + (move.to[0] - move.from[0]) * s, move.from[2] + (move.to[2] - move.from[2]) * s];
  }

  function figureOf(e: Effect, p: Place, inst: Instance): CastFigure | null {
    switch (p.base) {
      case 'caster':
        return e.ev.caster;
      case 'target':
        if (e.ev.kind === 'self') return e.ev.caster;
        return e.ev.kind === 'token' && e.ev.picked ? (e.targets[0] ?? null) : null;
      case 'targets':
        return e.targets[inst.f >= 0 ? inst.f : 0] ?? null;
      default:
        return null;
    }
  }

  /** Where a figurine of the cast is drawn now (the caster on its track), metres. */
  function figureAt(e: Effect, fig: CastFigure, latchAt: number | null): [number, number] {
    // Actors sample the base body plus other producers (lasting), never their previous cast pose.
    const visual = latchAt === null ? tokens.visual?.(fig.token, posedAnchors ? undefined : 'cast') : null;
    if (visual && (posedAnchors || !e.ev.move || fig !== e.ev.caster)) {
      const own = ownPaintPose?.get(fig.token);
      return [visual.x - (own?.dx ?? 0), visual.z - (own?.dz ?? 0)];
    }
    if (fig === e.ev.caster) {
      if (latchAt !== null && e.ev.move) {
        const c = casterAt(e, latchAt);
        if (c) return c;
      }
      const c = e.ev.move ? casterAt(e, Math.max(e.T, 0)) : null;
      if (c && e.T <= (e.timeline.track?.t1 ?? 0)) return c;
    }
    return tokens.at(fig.token) ?? [fig.p[0], fig.p[2]];
  }

  function resolve(e: Effect, p: Place, inst: Instance, latchAt: number | null): Point2d {
    const fig = figureOf(e, p, inst);
    let x: number;
    let z: number;
    if (fig) {
      [x, z] = figureAt(e, fig, latchAt);
    } else if (p.base === 'area') {
      let a = e.areaPoints.get(inst.r);
      if (!a) {
        a = e.area ? pointInArea(e.area, mulberry32(hash32(e.ev.seed, AREA_SALT, inst.r))) : e.ev.point;
        e.areaPoints.set(inst.r, a);
      }
      [x, z] = [a[0], a[2]];
    } else if (p.base === 'path') {
      const k = Math.min(1, (inst.r + 1) / Math.max(1, e.timeline.blocks[inst.block].repeat));
      const [a, b] = [e.ev.caster.p, e.ev.point];
      [x, z] = [a[0] + (b[0] - a[0]) * k, a[2] + (b[2] - a[2]) * k];
    } else {
      [x, z] = [e.ev.point[0], e.ev.point[2]];
    }
    // the offset is [right, up, forward]; a map from above drops the height
    const [right, , fwd] = p.offset;
    return { x: x + e.right.x * right + e.forward.x * fwd, z: z + e.right.z * right + e.forward.z * fwd };
  }

  function envOf(e: Effect, inst: Instance): BlockEnv2d {
    const block = e.timeline.blocks[inst.block];
    const latched = new Map<Place, Point2d>();
    const params = paramsOf(block);
    if (params) {
      for (const [key, d] of Object.entries(params.descs)) {
        const value = params.values[key] as Place | undefined;
        if (d.kind !== 'anchor' || !d.latch || !value || typeof value !== 'object') continue;
        const point = resolve(e, value, inst, inst.t0);
        const fig = figureOf(e, value, inst);
        if (fig) {
          const own = motionAt(e, inst.t0).get(fig.token);
          point.x += own?.dx ?? 0;
          point.z += own?.dz ?? 0;
          const base = tokens.at(fig.token);
          const visual = tokens.visual?.(fig.token, 'cast');
          if (base && visual) { point.x += visual.x - base[0]; point.z += visual.z - base[1]; }
        }
        latched.set(value, point);
      }
    }
    return {
      life: block.life,
      seed: inst.seed,
      place: (p) => {
        const fig = figureOf(e, p, inst);
        if (fig && !tokens.at(fig.token)) return null;
        return latched.get(p) ?? resolve(e, p, inst, null);
      },
      figure(p) {
        const fig = figureOf(e, p, inst);
        if (!fig || !tokens.at(fig.token)) return null;
        const visual = tokens.visual?.(fig.token, posedAnchors ? undefined : 'cast');
        const own = ownPaintPose?.get(fig.token);
        return { id: fig.token, radius: (visual?.radius ?? tokens.radius(fig.token)) / (own?.scale || 1),
          facing: (visual?.facing ?? tokens.facing(fig.token)) - (own?.turn ?? 0) };
      },
      area: e.area,
      forward: e.forward,
      repeatIndex: inst.r,
      targetIndex: inst.f,
      get quality() { return quality(); },
      reducedMotion,
    };
  }

  function create(e: Effect, inst: Instance): Fx2dBlock | null {
    const block = e.timeline.blocks[inst.block];
    const env = envOf(e, inst);
    if (block.type === 'code') return createCodeFx2d(block, env);
    for (const m of makers) if (m.supports(block.type)) return m.create(block, env);
    return null;
  }

  /** Reconstruct this cast's actor pose at an instance's launch, even when joining after that instant. */
  function motionAt(e: Effect, T: number): Map<Id, TokenPose2d> {
    const poses = new Map<Id, TokenPose2d>();
    const savedT = e.T; const savedAnchors = posedAnchors;
    e.T = T; posedAnchors = false;
    try {
      e.timeline.instances.forEach((i, index) => {
        const b = e.timeline.blocks[i.block];
        if (!posesFirst2d(b.type) || T < i.t0 || T >= i.t1 || (e.ev.committed && b.lasts !== null)) return;
        const slot = e.slots[index];
        if (slot.dead) return;
        slot.live ??= create(e, i);
        if (slot.live) addFramePoses2d(poses, slot.live.sample(T - i.t0).poses);
      });
    } finally { e.T = savedT; posedAnchors = savedAnchors; }
    return poses;
  }

  // ── One frame ─────────────────────────────────────────────────────────────

  const addPose = addPose2d;

  function frameOf(e: Effect, now: number, poses: Map<Id, TokenPose2d>, carries: boolean, pass: 0 | 1): void {
    const T = e.stopping ? e.T : e.manual ? manualTime(e.manual, now) : held ?? (now - e.localStart) / 1000;
    e.T = T;
    if (pass === 0) { e.under.length = 0; e.over.length = 0; e.screen.length = 0; }
    const fade = fadeOf(e, now);
    const { blocks, instances } = e.timeline;
    instances.forEach((inst, i) => {
      const block = blocks[inst.block];
      const slot = e.slots[i];
      const local = T - inst.t0;
      const life = inst.t1 - inst.t0;
      // a real cast leaves what lasts on the figurine to the lasting view
      const skip = e.ev.committed && block.lasts !== null;
      if (local < 0 || local > life || skip) {
        slot.live = null;
        if (local < block.sfxAt) slot.fired = false;
        return;
      }
      if (pass === 0 && !e.stopping && (block.sfx || block.type === 'sound')) {
        const at = block.type === 'sound' ? 0 : block.sfxAt;
        if (local >= at && !slot.fired) {
          slot.fired = true;
          if (local - at < SOUND_LATE && (!e.manual || (e.manual.sound && e.manual.since !== null))) {
            if (block.type === 'sound') {
              const p = block.p as { name?: string; gain?: number; pitch?: number; dur?: number };
              if (p.name) audio.play(p.name as never, { gain: p.gain, pitch: p.pitch, dur: p.dur });
            } else if (block.sfx) {
              audio.play(block.sfx, { gain: SFX_GAIN });
            }
          }
        }
      }
      if (slot.dead || NOT_DRAWN.has(block.type)) return;
      if (pass === 0 && !posesFirst2d(block.type)) return;
      if (pass === 1 && posesFirst2d(block.type) && block.type !== 'code') return;
      try {
        if (SCREEN_TYPES_2D.has(block.type)) {
          if (!slot.screen) {
            const env = envOf(e, inst);
            slot.screen = createScreenBlock2d(block, { ...env,
              get viewport() { const s = ctx.screen(); return { width: s.w, height: s.h }; },
              project(p) { const [x, y] = ctx.toScreen(p.x, p.z); return { x, y }; },
            });
          }
          if (slot.screen) e.screen.push(fadeScreenFrame2d(slot.screen.sample(local), fade));
          return;
        }
        slot.live ??= create(e, inst);
        if (!slot.live) {
          slot.dead = true;
          return;
        }
        ownPaintPose = pass === 1 && block.type === 'code' ? slot.pose : null;
        const f = slot.live.sample(local);
        if (pass === 1 || block.type !== 'code') { e.under.push(...f.under); e.over.push(...f.over); }
        if (pass === 0) {
          slot.pose = new Map();
          addFramePoses2d(slot.pose, f.poses, fade);
          for (const [id, pose] of slot.pose) addPose(poses, id, pose);
        }
      } catch (error) {
        slot.dead = true;
        slot.live = null;
        const key = `${block.type}:${block.code?.effect ?? ''}`;
        if (!warned.has(key)) {
          warned.add(key);
          console.warn('[fx2d]', e.ev.id, key, error);
        }
      } finally {
        ownPaintPose = null;
      }
    });
    // the caster's travel: drawn where the track is, over where the table already put it
    const track = e.timeline.track;
    const move = e.ev.move;
    // from the moment the cast arrives, LIMITS.castLeadMs before its zero: the table has already put the caster at
    // the landing, so until the track starts it is held at the start
    const Tc = Math.max(T, 0);
    if (pass === 0 && carries && move && track && Tc <= track.t1) {
      const at = tokens.at(e.ev.caster.token);
      const c = casterAt(e, Tc);
      if (at && c) {
        const k = track.t1 > track.t0 ? (Tc - track.t0) / (track.t1 - track.t0) : 1;
        const gone = track.mode === 'blink' && k > 0.15 && k < 0.85;
        addPose(poses, e.ev.caster.token, { dx: (c[0] - at[0]) * fade, dz: (c[1] - at[1]) * fade, alpha: gone ? 1 - fade : 1, chrome: !gone || fade < 0.99 });
      }
    }
    if (pass === 0 && e.auto && !reducedMotion) autoPoses(e, T, poses, fade);
  }

  /** The auto-view's shudder of the figurines the cast reached. */
  function autoPoses(e: Effect, T: number, poses: Map<Id, TokenPose2d>, fade: number): void {
    const k = (T / e.autoLen - 0.25) / 0.4;
    if (k <= 0 || k >= 1) return;
    const amp = 0.06 * (1 - k) * fade;
    for (const [i, t] of e.targets.entries()) {
      const phase = T * 55 + i;
      addPose(poses, t.token, { dx: Math.sin(phase) * amp, dz: Math.cos(phase * 1.3) * amp * 0.5 });
    }
  }

  const manualTime = (m: Manual, now: number): number => (m.since === null ? m.t : m.t + ((now - m.since) / 1000) * m.rate);

  /** Whether the effect is over; a repeated preview starts again instead. */
  function overAt(e: Effect, now: number): boolean {
    if (e.stopping) return now - e.stopping.at >= e.stopping.ms;
    const m = e.manual;
    if (!m) return held === null && (now - e.localStart) / 1000 > e.length;
    if (m.since === null || manualTime(m, now) <= e.length) return false;
    if (!m.loop) return true;
    m.t = 0;
    m.since = now;
    for (const s of e.slots) Object.assign(s, { live: null, screen: null, fired: false });
    return false;
  }

  const fadeOf = (e: Effect, now: number): number => (e.stopping ? clamp01(1 - (now - e.stopping.at) / Math.max(1, e.stopping.ms)) : 1);

  function tick(): boolean {
    if (disposed) return false;
    const now = performance.now();
    deps.beforeFrame?.();
    posedAnchors = false;
    const poses = new Map<Id, TokenPose2d>();
    // the newest cast of a caster carries it
    const carriers = new Map<Id, Effect>();
    for (const e of effects) if (e.ev.move && e.timeline.track) carriers.set(e.ev.caster.token, e);
    for (const e of effects.slice()) {
      if (overAt(e, now)) {
        remove(e);
        continue;
      }
      // a broken effect goes alone: the map and the other casts are drawn on
      try {
        frameOf(e, now, poses, carriers.get(e.ev.caster.token) === e, 0);
      } catch (error) {
        remove(e);
        warnOnce(`frame:${e.ev.name}`, e.ev.id, error);
      }
    }
    standPoses = poses;
    if (poses.size > 0 || posed) tokens.setPoses(poses, 'cast');
    posed = poses.size > 0;
    // Lasting drawings also follow the current cast pose; their own channel is excluded while sampling.
    deps.beforeFrame?.();
    posedAnchors = true;
    for (const e of effects.slice()) {
      try { frameOf(e, now, poses, carriers.get(e.ev.caster.token) === e, 1); }
      catch (error) { remove(e); warnOnce(`frame:${e.ev.name}`, e.ev.id, error); }
    }
    const frames = effects.flatMap((e) => (onFloor(e) ? e.screen : []));
    screen?.render(frames.length ? mergeScreenFrames2d(frames) : emptyScreenFrame2d());
    ctx.markDirty('under');
    ctx.markDirty('over');
    if (effects.length > 0) return true;
    ticking?.();
    ticking = null;
    return false;
  }

  function wake(): void {
    if (ticking || disposed) return;
    ticking = ctx.addFrame(tick);
  }

  function remove(e: Effect): void {
    const i = effects.indexOf(e);
    if (i >= 0) effects.splice(i, 1);
    e.manual?.end();
    if (byId.get(e.ev.id) === e) {
      byId.delete(e.ev.id);
      local.delete(e.ev.id);
    }
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  const paintWorld = (g: CanvasRenderingContext2D, f: DrawFrame, list: readonly Paint2d[], alpha: number): void => {
    if (list.length === 0 || alpha <= 0) return;
    const [ox, oy] = f.toScreen(0, 0);
    const s = f.view.scale;
    g.save();
    g.globalAlpha = alpha;
    g.transform(s, 0, 0, s, ox, oy);
    paintCodeFx2d(g, list, s * f.dpr, quality());
    g.restore();
  };

  /** The lab's stand-ins: a plain disc with a notch where it looks. */
  function drawStandIns(g: CanvasRenderingContext2D, f: DrawFrame): void {
    for (const s of standIns.values()) {
      const pose = standPoses.get(s.id);
      const [x, y] = f.toScreen(s.x + (pose?.dx ?? 0), s.z + (pose?.dz ?? 0));
      const r = s.r * f.view.scale * (pose?.scale ?? 1);
      g.save();
      g.globalAlpha = pose?.alpha ?? 1;
      g.fillStyle = s.color;
      g.strokeStyle = '#14171b';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      const ry = s.ry + (pose?.turn ?? 0);
      g.beginPath();
      g.moveTo(x + Math.sin(ry) * r * 0.35, y + Math.cos(ry) * r * 0.35);
      g.lineTo(x + Math.sin(ry) * r * 0.85, y + Math.cos(ry) * r * 0.85);
      g.stroke();
      g.restore();
    }
  }

  /** Whether anything of a cast is on the floor on the screen; a cast of this page's own always is. */
  const onFloor = (e: Effect): boolean =>
    e.manual !== null || local.has(e.ev.id) || [e.ev.caster.p, e.ev.point, ...e.targets.map((t) => t.p)].some((p) => ctx.floors.here(p[1]));

  const offUnder = ctx.addDraw('under', (g, f) => {
    const now = performance.now();
    drawStandIns(g, f);
    for (const e of effects) if (onFloor(e)) paintWorld(g, f, e.under, fadeOf(e, now));
  }, 20);
  const offOver = ctx.addDraw('over', (g, f) => {
    const now = performance.now();
    for (const e of effects) {
      if (!onFloor(e)) continue;
      const fade = fadeOf(e, now);
      paintWorld(g, f, e.over, fade);
      if (e.auto) drawAuto(g, f, e, fade);
    }
  }, 20);

  /** The card's view: the line to the target, the flash of the area, the icon over the caster. */
  function drawAuto(g: CanvasRenderingContext2D, f: DrawFrame, e: Effect, fade: number): void {
    const T = e.T;
    const L = e.autoLen;
    if (T < 0 || T > L) return;
    const color = e.ev.icon.color;
    const from = figureAt(e, e.ev.caster, null);
    const [cx, cy] = f.toScreen(from[0], from[1]);
    g.save();
    // the line to the target, drawn out from the caster over the first part of the view
    if (e.ev.kind !== 'self') {
      const to = e.ev.kind === 'token' && e.targets[0] && e.ev.picked ? figureAt(e, e.targets[0], null) : [e.ev.point[0], e.ev.point[2]];
      const grow = clamp01(T / (0.35 * L));
      const out = 1 - clamp01((T - 0.6 * L) / (0.4 * L));
      const [tx, ty] = f.toScreen(to[0], to[1]);
      g.globalAlpha = fade * out * 0.9;
      g.strokeStyle = color;
      g.lineWidth = 3;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + (tx - cx) * grow, cy + (ty - cy) * grow);
      g.stroke();
      if (grow >= 1) {
        g.beginPath();
        g.arc(tx, ty, 6 + 10 * clamp01((T - 0.35 * L) / (0.3 * L)), 0, Math.PI * 2);
        g.stroke();
      }
    }
    // the area flashes in its shape
    if (e.area) {
      const k = clamp01((T - 0.15 * L) / (0.85 * L));
      const pulse = Math.sin(k * Math.PI);
      traceArea(g, f, e.area);
      g.globalAlpha = fade * pulse * 0.35;
      g.fillStyle = color;
      g.fill();
      g.globalAlpha = fade * pulse * 0.9;
      g.strokeStyle = color;
      g.lineWidth = 2.5;
      g.stroke();
      const [mx, my] = f.toScreen(...areaMiddle(e.area));
      g.globalAlpha = fade * pulse * 0.5;
      g.beginPath();
      g.arc(mx, my, 6 + 26 * k, 0, Math.PI * 2);
      g.stroke();
    }
    // the icon beside the caster (over it stands the plate, which the canvas cannot cover): pops up, stays, fades
    const pop = clamp01(T / 0.18);
    const out = 1 - clamp01((T - 0.7 * L) / (0.3 * L));
    const size = 15 * (0.6 + 0.4 * pop) * (1 + 0.15 * Math.sin(Math.min(1, T / 0.3) * Math.PI));
    const rp = tokens.at(e.ev.caster.token) ? tokens.radius(e.ev.caster.token) * f.view.scale : 12;
    const ix = cx - rp - size - 8;
    const iy = cy - rp * 0.4;
    g.globalAlpha = fade * out;
    g.fillStyle = 'rgba(14,16,17,0.88)';
    g.beginPath();
    g.arc(ix, iy, size + 3, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = color;
    g.beginPath();
    g.arc(ix, iy, size, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = `600 ${Math.round(size * 1.15)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(e.ev.icon.glyph, ix, iy + 1);
    g.restore();
  }

  // ── Casts ─────────────────────────────────────────────────────────────────

  function play(ev: CastEvent): void {
    if (disposed || byId.has(ev.id)) return;
    // a cast that does not compile or place plays nothing, and the rest of the page goes on
    try {
      start(ev);
    } catch (error) {
      warnOnce(`play:${ev.name}`, ev.id, error);
    }
  }

  function start(ev: CastEvent, manual: Manual | null = null): Effect | null {
    const timeline = compileFx(ev.fx, {
      target: { kind: ev.kind, area: ev.area, relocate: ev.move ? 'caster' : 'none' },
      main: ev.icon.color,
      targets: ev.targets.length,
      extra: ev.gm?.hidden.length ?? 0,
      seed: ev.seed,
    });
    const now = performance.now();
    const localStart = now - (clock.now() - ev.at);
    const auto = timeline.blocks.some((b) => !drawn(b) && !(ev.committed && b.lasts !== null)) || timeline.instances.length === 0;
    const autoLen = Math.min(AUTO_MAX, Math.max(AUTO_MIN, ev.dur || 0));
    const last = timeline.instances.reduce((d, i) => Math.max(d, i.t1), timeline.duration);
    const length = Math.max(last, auto ? autoLen : 0, timeline.track?.t1 ?? 0);
    if (!manual && (now - localStart) / 1000 > length) return null;
    const ry = ev.face ?? ev.caster.ry;
    const [fx, fz] = ev.kind === 'self' ? [Math.sin(ry), Math.cos(ry)] : aimDir(ev.caster.p, ev.point, ry);
    const e: Effect = {
      manual,
      ev,
      timeline,
      localStart,
      length,
      slots: timeline.instances.map(() => ({ live: null, screen: null, pose: new Map(), dead: false, fired: false })),
      targets: ev.gm ? [...ev.targets, ...ev.gm.hidden] : ev.targets.slice(),
      area: ev.area ? resolveArea({ kind: ev.kind, area: ev.area }, ev.caster.p, ev.point, ry) : null,
      forward: { x: fx, z: fz },
      right: { x: -fz, z: fx },
      areaPoints: new Map(),
      auto,
      autoLen,
      stopping: null,
      under: [],
      over: [],
      screen: [],
      T: (now - localStart) / 1000,
    };
    history.push({ id: ev.id, name: ev.name, ev, auto, blocks: timeline.blocks.map((b) => (b.code ? `code:${b.code.effect}` : b.type)) });
    if (history.length > 10) history.shift();
    let live = effects.filter((x) => !x.stopping);
    while (live.length >= MAX_EFFECTS) {
      stopOne(live[0], STOP_FADE_MS);
      live = effects.filter((x) => !x.stopping);
    }
    effects.push(e);
    byId.set(ev.id, e);
    wake();
    return e;
  }

  function stopOne(e: Effect, fadeMs: number): void {
    if (fadeMs <= 0) {
      remove(e);
      wake();
      return;
    }
    if (!e.stopping) e.stopping = { at: performance.now(), ms: fadeMs };
  }

  return {
    audio,
    play,
    sync(events) {
      const listed = new Set(events.map((e) => e.id));
      // a moment held for a look (`hold`) keeps what it shows
      if (held === null) for (const e of effects.slice()) if (!listed.has(e.ev.id) && !local.has(e.ev.id)) stopOne(e, STOP_FADE_MS);
      for (const ev of events) if (!byId.has(ev.id)) play(ev);
      wake();
    },
    stop(id, fadeMs = 0) {
      const e = byId.get(id);
      if (e) stopOne(e, fadeMs);
      wake();
    },
    stopServer(fadeMs = 0) {
      for (const e of effects.slice()) if (!local.has(e.ev.id)) stopOne(e, fadeMs);
      wake();
    },
    live: () => effects.length,
    recent: () => history,
    hold(t) {
      held = t;
      wake();
    },
    playLocal(ev) {
      local.add(ev.id);
      play(ev);
    },
    playManual(ev, o = {}) {
      let ended = (): void => {};
      const done = new Promise<void>((resolve) => { ended = resolve; });
      const m: Manual = { t: 0, since: performance.now(), rate: o.rate ?? 1, loop: o.loop ?? false, sound: o.sound ?? false, end: () => ended() };
      local.add(ev.id);
      const e = start(ev, m)!;
      const over = (): boolean => byId.get(ev.id) !== e;
      const now = (): number => Math.min(e.length, manualTime(m, performance.now()));
      const hold = (t: number): void => {
        m.t = t;
        m.since = null;
        wake();
      };
      return {
        timeline: e.timeline,
        time: now,
        seek: (t) => hold(Math.max(0, Math.min(e.length, t))),
        pause: () => hold(now()),
        resume() {
          if (m.since !== null || over()) return;
          m.since = performance.now();
          wake();
        },
        stop() {
          if (!over()) remove(e);
          wake();
        },
        done,
      };
    },
    setStandIns(list) {
      standIns.clear();
      for (const s of list) standIns.set(s.id, s);
      ctx.markDirty('under');
    },
    replay(id) {
      const was = history.find((h) => h.id === id)?.ev;
      if (!was) return;
      // a replay is this page's own: the server's sync does not end it
      const again = { ...was, id: `${was.id}-again-${Math.round(performance.now())}`, at: clock.now() };
      local.add(again.id);
      play(again);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const e of effects) e.manual?.end();
      effects.length = 0;
      byId.clear();
      ticking?.();
      ticking = null;
      offUnder();
      offOver();
      tokens.setPoses(new Map(), 'cast');
      screen?.render(emptyScreenFrame2d());
      screen?.dispose();
      audio.dispose();
    },
  };
}
