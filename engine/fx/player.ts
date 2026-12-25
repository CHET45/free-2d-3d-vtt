// One effect on its clock. Each frame it finds fx time T, carries the caster along its track and keeps exactly the
// instances alive whose window contains T, in either direction of time, so that a late joiner, a scrub and a live
// viewer draw the same picture at the same T.
import * as THREE from 'three';
import { BLOCKS } from '../../shared/fx/catalog.ts';
import { CODE_FX } from '../../shared/fx/code-catalog.ts';
import type { CompiledBlock, Instance, Timeline } from '../../shared/fx/compile.ts';
import type { ParamDesc } from '../../shared/fx/desc.ts';
import type { Place } from '../../shared/fx/types.ts';
import type { Id } from '../../shared/model.ts';
import type { CastEvent, CastFigure } from '../../shared/protocol.ts';
import { mulberry32 } from '../../shared/rng.ts';
import type { TokenActor, TokenActors } from '../table/tokens/types.ts';
import type { FxAudio } from './audio.ts';
import type { BlockEnv, BlockInstance } from './blocks/types.ts';
import type { CastContext } from './context.ts';
import type { Grade, GradeSlot } from './grade.ts';
import { hostAbove, type FxHost } from './host.ts';
import type { FxHandle, FxLevel, FxQuality } from './index.ts';
import type { LightPool } from './lights.ts';
import type { Poses } from './poses.ts';
import type { Prim, Prims } from './prims/index.ts';
import type { ScreenLayer } from './screen.ts';

export interface EffectDeps {
  host: FxHost;
  poses: Poses;
  prims: Prims;
  screen: ScreenLayer;
  grade: Grade;
  lights: LightPool;
  audio: FxAudio;
  /** One instance of the drawn block `env.block`; null when it draws nothing. */
  create(env: BlockEnv): BlockInstance | null;
  quality(): FxQuality;
  level(): FxLevel;
  /** Shared counters of the runtime. */
  stats: { dropped: number; errors: number };
  /** performance.now() */
  now(): number;
  /** The effect has ended or was stopped; called once. */
  onEnd(effect: Effect): void;
}

export interface EffectOptions {
  manual: boolean;
  actors: TokenActors;
  sound: boolean;
  loop: boolean;
  rate: number;
  solo: number | null;
  /** Server clock: performance.now() at fx time zero. */
  localStart: number;
}

export interface Effect {
  readonly ev: CastEvent;
  readonly handle: FxHandle;
  readonly manual: boolean;
  /** Stopped and fading out. */
  readonly stopping: boolean;
  /**
   * One frame at performance.now() `now`. `carry`: this effect draws the caster's travel (and a blink's vanishing) this
   * frame; `turn`: it draws the caster's facing. False once it has ended.
   */
  frame(now: number, carry: boolean, turn: boolean): boolean;
  /** Instances alive right now. */
  live(): number;
  /** Ends it at once (fadeMs 0), or lets world blocks fade over fadeMs. */
  stop(fadeMs: number): void;
}

/** A sound more than this late is skipped: a late joiner hears only what is happening now. */
const SOUND_LATE = 0.15;
const SFX_GAIN = 0.7;
const GROUND_HEIGHT = 1.7;
const UP = new THREE.Vector3(0, 1, 0);

const wrapAngle = (a: number): number => a - Math.PI * 2 * Math.floor((a + Math.PI) / (Math.PI * 2));

function partHeight(part: Place['part'], h: number): number {
  switch (part) {
    case 'feet':
      return 0.03;
    case 'center':
      return 0.55 * h;
    case 'head':
      return 0.92 * h;
    case 'top':
      return h + 0.3;
  }
}

function paramsOf(block: CompiledBlock): { descs: Record<string, ParamDesc>; values: Record<string, unknown> } | null {
  if (block.type === 'code') {
    if (!block.code) return null;
    const desc = (CODE_FX as Record<string, { params: Record<string, ParamDesc> }>)[block.code.effect];
    return desc ? { descs: desc.params, values: block.code.p } : null;
  }
  const desc = (BLOCKS as Record<string, { params: Record<string, ParamDesc> }>)[block.type];
  return desc ? { descs: desc.params, values: block.p } : null;
}

interface Slot {
  live: BlockInstance | null;
  dead: boolean;
  fired: boolean;
  prims: Prim[];
  lights: THREE.PointLight[];
  slots: GradeSlot[];
}

export function createEffect(ev: CastEvent, timeline: Timeline, cast: CastContext, o: EffectOptions, deps: EffectDeps): Effect {
  const { blocks, instances } = timeline;
  const duration = instances.reduce((d, i) => Math.max(d, i.t1), timeline.duration);
  const actors = o.actors;
  const slots: Slot[] = instances.map(() => ({ live: null, dead: false, fired: false, prims: [], lights: [], slots: [] }));
  const actorPass: number[] = [];
  const otherPass: number[] = [];
  instances.forEach((inst, i) => (BLOCKS[blocks[inst.block].type]?.layer === 'actor' ? actorPass : otherPass).push(i));
  const warned = new Set<number>();

  let t = 0;
  let held = o.manual;
  let heldAt = 0;
  let last = deps.now();
  let curT = 0;
  let ended = false;
  let fade: { start: number; ms: number; T: number } | null = null;
  let resolveDone = (): void => {};
  const done = new Promise<void>((r) => (resolveDone = r));
  const tmp = new THREE.Vector3();
  const want = new THREE.Vector3();

  // A block's sounds, its own and its sfx, keep quiet while the effect is held (a scrub) or muted for this play.
  const audio: FxAudio = {
    play(name, opts) {
      if (o.sound && !held && !fade) deps.audio.play(name, opts);
    },
    setVolume: () => {},
    volume: () => deps.audio.volume(),
    get unlocked() {
      return deps.audio.unlocked;
    },
    dispose: () => {},
  };

  function time(now: number): number {
    if (fade) return fade.T;
    if (o.manual) return t;
    if (held) return heldAt;
    return (now - o.localStart) / 1000;
  }

  // ── Anchors ───────────────────────────────────────────────────────────────

  const liftOf = (token: Id): number => actors.handle(token)?.lift?.() ?? 0;
  const above = hostAbove(deps.host, () => Math.max(liftOf(ev.caster.token), ...cast.targets.map((f) => liftOf(f.token))));

  /** Where a figurine is drawn this frame: its feet plus what effects have already added to its pose. */
  function liveFeet(a: TokenActor, out: THREE.Vector3): THREE.Vector3 {
    a.feet(out, false);
    out.y += a.lift?.() ?? 0;
    const sum = deps.poses.peek(a);
    if (sum) out.add(sum.carry).add(sum.offset);
    return out;
  }

  function casterFeet(out: THREE.Vector3, latchAt: number | null): THREE.Vector3 {
    // a latched anchor of a relocating cast is a function of the event alone: where the track was at the instance's start
    if (latchAt !== null && ev.move && cast.casterAt(latchAt, out)) return out.setY(out.y + liftOf(ev.caster.token));
    const a = actors.handle(ev.caster.token);
    if (a) return liveFeet(a, out);
    if (ev.move && cast.casterAt(Math.max(curT, 0), out)) return out;
    return out.set(ev.caster.p[0], ev.caster.p[1], ev.caster.p[2]);
  }

  /** The figurine behind an anchor base, or null for a ground anchor. */
  function figureOf(p: Place, inst: Instance): CastFigure | null {
    switch (p.base) {
      case 'caster':
        return ev.caster;
      case 'target':
        if (ev.kind === 'self') return ev.caster;
        return ev.kind === 'token' ? (cast.targets[0] ?? null) : null;
      case 'targets':
        return cast.targets[inst.f >= 0 ? inst.f : 0] ?? null;
      default:
        return null;
    }
  }

  function resolve(p: Place, inst: Instance, out: THREE.Vector3, latchAt: number | null): THREE.Vector3 {
    const fig = figureOf(p, inst);
    let height = GROUND_HEIGHT;
    if (fig) {
      const a = actors.handle(fig.token);
      height = a ? a.height : fig.h;
      if (fig === ev.caster) casterFeet(out, latchAt);
      else if (a) liveFeet(a, out);
      else out.set(fig.p[0], fig.p[1], fig.p[2]);
    } else if (p.base === 'area') {
      cast.areaPoint(inst.r, out);
    } else if (p.base === 'path') {
      cast.pathPoint(inst.r, blocks[inst.block].repeat, out);
    } else {
      out.copy(cast.point);
    }
    out.y += partHeight(p.part, height);
    const [right, up, forward] = p.offset;
    return out.addScaledVector(cast.right, right).addScaledVector(UP, up).addScaledVector(cast.forward, forward);
  }

  function makeEnv(index: number): BlockEnv {
    const inst = instances[index];
    const block = blocks[inst.block];
    const slot = slots[index];
    const latched = new Map<Place, THREE.Vector3>();
    const own = <T>(list: T[], item: T | null): T | null => {
      if (item) list.push(item);
      return item;
    };
    const drop = <T>(list: T[], item: T): void => {
      const i = list.indexOf(item);
      if (i >= 0) list.splice(i, 1);
    };
    const prims: Prims = {
      sprite: () => own(slot.prims, deps.prims.sprite()),
      particles: (n) => own(slot.prims, deps.prims.particles(n)),
      ribbon: () => own(slot.prims, deps.prims.ribbon()),
      disc: () => own(slot.prims, deps.prims.disc()),
      mesh: (geo, side) => own(slot.prims, deps.prims.mesh(geo, side)),
      release(p) {
        drop(slot.prims, p);
        deps.prims.release(p);
      },
      paint: (p, style, color, color2) => deps.prims.paint(p, style, color, color2),
      pattern: (name) => deps.prims.pattern(name),
      used: () => deps.prims.used(),
      setQuality: () => {},
      setDensity: () => {},
      prewarm: () => Promise.resolve(),
      dispose: () => {},
    };
    const lights: LightPool = {
      acquire: () => own(slot.lights, deps.lights.acquire()),
      release(light) {
        drop(slot.lights, light);
        deps.lights.release(light);
      },
      get size() {
        return deps.lights.size;
      },
      dispose: () => {},
    };
    const grade: Grade = {
      push() {
        const s = deps.grade.push();
        slot.slots.push(s);
        return {
          get dim() {
            return s.dim;
          },
          set dim(v) {
            s.dim = v;
          },
          get sky() {
            return s.sky;
          },
          set sky(v) {
            s.sky = v;
          },
          release() {
            drop(slot.slots, s);
            s.release();
          },
        };
      },
      apply: () => {},
      dispose: () => {},
    };
    const env: BlockEnv = {
      host: above,
      cast,
      block,
      inst,
      prims,
      screen: deps.screen,
      grade,
      lights,
      audio,
      quality: deps.quality(),
      level: deps.level(),
      life: block.life,
      rand: mulberry32(inst.seed),
      place(p, out) {
        const fixed = latched.get(p);
        return fixed ? out.copy(fixed) : resolve(p, inst, out, null);
      },
      figure(p) {
        const fig = figureOf(p, inst);
        if (!fig) return null;
        const a = actors.handle(fig.token);
        return { token: fig.token, actor: a, height: a ? a.height : fig.h, radius: a ? a.radius : fig.r };
      },
      pose(token: Id) {
        const a = actors.handle(token);
        return a ? deps.poses.of(a) : null;
      },
    };
    const params = paramsOf(block);
    if (params) {
      for (const [key, d] of Object.entries(params.descs)) {
        const value = params.values[key] as Place | undefined;
        if (d.kind !== 'anchor' || !d.latch || !value || typeof value !== 'object') continue;
        latched.set(value, resolve(value, inst, new THREE.Vector3(), inst.t0));
      }
    }
    return env;
  }

  // ── Instances ─────────────────────────────────────────────────────────────

  function release(index: number): void {
    const slot = slots[index];
    if (slot.live) {
      try {
        slot.live.release();
      } catch {
        // release must not throw; what it left is taken back below
      }
      slot.live = null;
    }
    for (const p of slot.prims.splice(0)) deps.prims.release(p);
    for (const l of slot.lights.splice(0)) deps.lights.release(l);
    for (const s of slot.slots.splice(0)) s.release();
  }

  function fail(index: number, error: unknown): void {
    const block = blocks[instances[index].block];
    deps.stats.errors++;
    slots[index].dead = true;
    release(index);
    if (warned.has(block.index)) return;
    warned.add(block.index);
    console.warn('[fx]', ev.id, block.type, error);
  }

  function allowed(block: CompiledBlock): boolean {
    if (o.solo !== null && block.index !== o.solo) return false;
    // a real cast leaves what lasts on the figurine to the lasting layer (engine/fx/lasting.ts), which plays it from the
    // same moment for as long as the server keeps it; a preview plays the block for its own length
    if (ev.committed && block.lasts) return false;
    return deps.level() !== 'off' || BLOCKS[block.type]?.info === true;
  }

  function run(list: readonly number[], T: number): void {
    for (const index of list) {
      const inst = instances[index];
      const block = blocks[inst.block];
      const slot = slots[index];
      const local = T - inst.t0;
      const life = inst.t1 - inst.t0;
      if (local < 0 || local > life || !allowed(block)) {
        if (slot.live) release(index);
        if (local < block.sfxAt) slot.fired = false;
        continue;
      }
      if (block.sfx) {
        if (local < block.sfxAt) slot.fired = false;
        else if (!slot.fired && !held) {
          slot.fired = true;
          if (local - block.sfxAt < SOUND_LATE) audio.play(block.sfx, { gain: SFX_GAIN });
        }
      }
      if (slot.dead) continue;
      if (!slot.live) {
        try {
          slot.live = deps.create(makeEnv(index));
        } catch (error) {
          fail(index, error);
          continue;
        }
        if (!slot.live) {
          slot.dead = true;
          deps.stats.dropped++;
          release(index);
          continue;
        }
      }
      try {
        slot.live.update(local, life > 0 ? local / life : 1);
      } catch (error) {
        fail(index, error);
      }
    }
  }

  // ── The caster's track ────────────────────────────────────────────────────

  function track(T: number, carries: boolean, turns: boolean): void {
    const a = actors.handle(ev.caster.token);
    if (!a) return;
    const move = carries ? ev.move : null;
    const tr = timeline.track;
    // A standee always turns to the camera; a pose yaw on top would hold the card away from it for the whole cast.
    const turn = turns && ev.face !== null && a.kind !== 'standee';
    if (!turn && !(move && tr)) return;
    const pose = deps.poses.of(a);
    if (turn) pose.yaw += wrapAngle((ev.face as number) - a.facing());
    if (!move || !tr) return;
    let has = true;
    if (T > tr.t1) {
      if (ev.committed) has = false;
      else want.set(move.to[0], move.to[1], move.to[2]);
    } else {
      cast.casterAt(T, want);
      const k = tr.t1 > tr.t0 ? (T - tr.t0) / (tr.t1 - tr.t0) : 1;
      if (tr.mode === 'blink' && k > 0.15 && k < 0.85) {
        pose.visible = false;
        pose.chrome = false;
      }
    }
    if (has) pose.carry.add(want.sub(a.feet(tmp, false)));
  }

  // ── Life ──────────────────────────────────────────────────────────────────

  function finish(): void {
    if (ended) return;
    ended = true;
    for (let i = 0; i < slots.length; i++) release(i);
    resolveDone();
    deps.onEnd(effect);
  }

  function stop(fadeMs: number): void {
    if (ended || fade) return;
    if (!(fadeMs > 0)) {
      finish();
      return;
    }
    const now = deps.now();
    fade = { start: now, ms: fadeMs, T: time(now) };
    instances.forEach((inst, i) => {
      if (slots[i].live && BLOCKS[blocks[inst.block].type]?.layer !== 'world') release(i);
    });
  }

  function fadeFrame(now: number): boolean {
    const f = fade as { start: number; ms: number; T: number };
    const k = (now - f.start) / f.ms;
    if (k >= 1) {
      finish();
      return false;
    }
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (!slot.live) continue;
      const inst = instances[i];
      const life = inst.t1 - inst.t0;
      const local = Math.min(Math.max(f.T - inst.t0, 0), life);
      try {
        slot.live.update(local, life > 0 ? local / life : 1);
      } catch (error) {
        fail(i, error);
        continue;
      }
      for (const p of slot.prims) {
        const u = p.uniforms.uAlpha;
        if (u) u.value *= 1 - k;
      }
      for (const l of slot.lights) l.intensity *= 1 - k;
    }
    return true;
  }

  const handle: FxHandle = {
    id: ev.id,
    timeline,
    time: () => time(deps.now()),
    seek(to) {
      if (!o.manual || ended || fade) return;
      t = Math.min(Math.max(Number.isFinite(to) ? to : 0, 0), duration);
      held = true;
    },
    pause() {
      if (held || ended) return;
      heldAt = time(deps.now());
      held = true;
    },
    resume() {
      held = false;
      last = deps.now();
    },
    stop: (fadeMs = 0) => stop(fadeMs),
    done,
  };

  const effect: Effect = {
    ev,
    handle,
    manual: o.manual,
    get stopping() {
      return fade !== null;
    },
    frame(now, carries, turns) {
      if (ended) return false;
      if (fade) return fadeFrame(now);
      if (o.manual && !held) t += (o.rate * (now - last)) / 1000;
      last = now;
      let T = time(now);
      if (T > duration) {
        if (o.manual && o.loop && duration > 0) {
          t %= duration;
          T = t;
        } else {
          finish();
          return false;
        }
      }
      curT = T;
      // The track runs from the moment the effect exists (through the lead), so a screen that joins inside the lead
      // does not show the caster at the destination first; blocks wait for T >= 0.
      if (carries || turns) track(Math.max(T, 0), carries, turns);
      if (T >= 0) {
        run(actorPass, T);
        run(otherPass, T);
      }
      return true;
    },
    live: () => slots.reduce((n, s) => n + (s.live ? 1 : 0), 0),
    stop,
  };
  return effect;
}
