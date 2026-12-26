// The runtime's only door to the rest of the engine, so that the runtime, the lab and aiming never reach into
// the app context themselves. fxHostFromApp builds it.
import type * as THREE from 'three';
import type { AppContext, FrameHooks } from '../app.ts';
import type { InputMode, KeyPress } from '../input-core.ts';
import type { ServerClock } from '../net/clock.ts';
import { enterCasts } from '../stage-keys.ts';
import type { TokenActors } from '../table/tokens/types.ts';

export interface AimHandlers {
  /** Pointer position over the scene, at most once per frame (InputMode.hover). `touch`: a finger or a pen. */
  move(clientX: number, clientY: number, touch: boolean): void;
  /** A plain click or tap on the scene, not a camera drag (InputMode.click). */
  click(clientX: number, clientY: number, touch: boolean): void;
  /** The key Enter. */
  confirm(): void;
  /** Any other key; true when the aim used it. */
  key?(k: KeyPress): boolean;
  /** The mode ended: InputMode.exit with 'cancel' or 'replaced'. */
  cancel(): void;
}

export interface FxHost {
  scene: THREE.Scene;
  /** ctx.rig.camera */
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  /** #app: the overlay canvas is added to it. */
  root: HTMLElement;
  /** ctx.ui.labelLayer: HTML that follows scene points. */
  labelLayer: HTMLElement;
  markDirty(): void;
  /** Whether something at height y is on a visible level. */
  shownAt(y: number): boolean;
  /** ctx.onToggle, for the level switches and quality, and every change of the graphics settings. */
  onSwitch(fn: () => void): void;
  /** Effect detail is high: the graphics setting «Эффекты» (ctx.state.quality on a context without settings). */
  quality(): boolean;
  /** Share of every effect's particles drawn on this screen (the setting «Частицы»); 1 when absent. */
  density?(): number;
  /** The pooled lights of effects may shine (the setting «Дополнительный свет»); true when absent. */
  extraLights?(): boolean;
  /** ctx.device.reducedMotion */
  reducedMotion: boolean;
  pickGround(clientX: number, clientY: number): THREE.Vector3 | null;
  groundBelow(p: THREE.Vector3): THREE.Vector3 | null;
  /** The engine's frame hooks. Only the lab calls it, for its stand-ins: createFx and createAiming register nothing, attachAbilities registers them. */
  addFrame(hooks: FrameHooks): () => void;
  /** Enters the input mode `aim`; the returned function leaves it. */
  capture(handlers: AimHandlers): () => void;
  /** ctx.ui.flashHint */
  hint(text: string): void;
  actors: TokenActors;
  clock: ServerClock;
}

/**
 * The host as an effect on figurines that stand high over their floor has it (Token.height; `lift`, metres): what is drawn in
 * the air by them belongs to the floor they are of, not to a storey that lies as high.
 */
export function hostAbove<H extends Pick<FxHost, 'shownAt'>>(host: H, lift: () => number): H {
  const shownAt = (y: number): boolean => {
    if (host.shownAt(y)) return true;
    const up = lift();
    return up > 0 && host.shownAt(y - up);
  };
  return Object.create(host, { shownAt: { value: shownAt } }) as H;
}

const AIM = 'aim';

export function fxHostFromApp(ctx: AppContext, deps: { actors: TokenActors; clock: ServerClock }): FxHost {
  function capture(handlers: AimHandlers): () => void {
    // A later aim takes over the same mode id, so a release that arrives after this aim was replaced must not end it.
    let active = true;
    const mode: InputMode = {
      id: AIM,
      bodyClass: 'aiming',
      cursor: 'crosshair',
      hover(p) {
        handlers.move(p.x, p.y, !p.mouse);
        return null;
      },
      click(p) {
        handlers.click(p.x, p.y, !p.mouse);
        return true;
      },
      key(k) {
        if (k.code !== 'Enter' && k.code !== 'NumpadEnter') return handlers.key?.(k) ?? false;
        if (!enterCasts()) return false;
        // held down, the Enter that began the aim must not cast it
        if (!k.repeat) handlers.confirm();
        return true;
      },
      exit(why) {
        active = false;
        if (why !== 'leave') handlers.cancel();
      },
    };
    ctx.input.enter(mode);
    return () => {
      if (!active) return;
      active = false;
      ctx.input.leave(AIM);
    };
  }

  return {
    scene: ctx.scene,
    camera: ctx.rig.camera,
    renderer: ctx.renderer,
    root: ctx.root,
    labelLayer: ctx.ui.labelLayer,
    // effects pose figurines: the moving shadow map
    markDirty: () => ctx.markShadows(),
    shownAt: (y) => ctx.shownAt(y),
    onSwitch(fn) {
      ctx.onToggle((id) => {
        if (id === 'quality' || id.startsWith('level:')) fn();
      });
      ctx.quality?.onChange(() => fn());
    },
    quality: () => (ctx.quality ? ctx.quality.get().fx === 'high' : ctx.state.quality !== false),
    density: () => ctx.quality?.get().particles ?? 1,
    extraLights: () => ctx.quality?.get().lights ?? true,
    reducedMotion: ctx.device.reducedMotion,
    pickGround: (x, y) => ctx.pickGround(x, y),
    groundBelow: (p) => ctx.groundBelow(p),
    addFrame: (hooks) => ctx.addFrame(hooks),
    capture,
    hint: (text) => ctx.ui.flashHint(text),
    actors: deps.actors,
    clock: deps.clock,
  };
}
