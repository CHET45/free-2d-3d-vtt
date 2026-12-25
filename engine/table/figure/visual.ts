// Chooses what stands for a look, loads it and swaps it in behind one stable object.

import * as THREE from 'three';
import { defaultFigure, figureKey, normalizeFigure } from '../../../shared/figure.ts';
import type { FigureSpec, Look, ModelYaw, StandeeSpec } from '../../../shared/figure.ts';
import type { AssetId } from '../../../shared/model.ts';
import { createAssembledFigure } from './assemble.ts';
import { cachedBitmap, loadBitmap } from './images.ts';
import type { LoadError } from './images.ts';
import { setFigureLighting } from './material.ts';
import { acquireModel, createModelFigure, modelSide } from './model.ts';
import type { ModelTemplate } from './model.ts';
import { createPawn } from './pawn.ts';
import type { Rig, RigFactory } from './rig-contract.ts';
import { createStandee, monogramOf, reuseStandee, standeeBitmapSide } from './standee.ts';
import type { FigurineVisual, Skin, VisualEnv, VisualInfo, VisualMetrics, VisualSlot } from './types.ts';
import { t } from '../../../shared/i18n.ts';

/** The disc a figurine stands on is this thick. */
const BASE_LIFT = 0.05;
/** The sash of the pawn that stands for a character nobody has told this screen about yet. */
const UNKNOWN_COLOR = '#8a8f98';
/** The waits before the further tries of a download that failed for want of a connection. */
const RETRY_AFTER_MS = [2_000, 8_000, 30_000];
const NO_MODEL = t('Модель не выбрана');
/** For a failure that came without a message of its own. */
const MODEL_FAILED = t('Модель не загрузилась');
const PICTURE_FAILED = t('Картинка не загрузилась');
const NO_RIG = t('Риг не выбран');
const rigMissing = (id: string) => t`В сцене нет рига «${id}»`;

/** What can be drawn without a model. Two plans with one `key` are drawn by the same object. */
type Drawn =
  | { draws: 'pawn'; key: string; color: string }
  | { draws: 'figure'; key: string; spec: FigureSpec }
  | { draws: 'standee'; key: string; look: Look; info: VisualInfo; source: AssetId | null; monogram: string }
  /** A rig the scene makes in code; one it does not offer is a grey pawn with `problem` said (`RigPlan`). */
  | { draws: 'rig'; key: string; id: string; make: RigFactory };

/** A look of kind model: the model, and what stands for it when it cannot be shown. */
interface ModelPlan {
  draws: 'model';
  id: AssetId | null;
  yaw: ModelYaw;
  /** The pawn of this colour stands in while the model loads. */
  color: string;
  fallback: Drawn;
}

/** A look of kind rig whose rig the scene does not offer: the grey pawn, and why. */
interface MissingRig { draws: 'no-rig'; key: string; problem: string }

type Plan = Drawn | ModelPlan | MissingRig;
/** What is drawn now. */
type Shown = Drawn | { draws: 'model'; key: string; template: ModelTemplate; yaw: ModelYaw };

/** One download and the waits before its further tries. */
interface Job {
  /** Counts the starts and the stops: an answer for an older one is not used. */
  run: number;
  loading: boolean;
  /** The last try failed for want of a connection. */
  retryable: boolean;
  tries: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const pawnPlan = (color: string): Drawn => ({ draws: 'pawn', key: `pawn|${color}`, color });

function figurePlan(look: Look): Drawn {
  // a whole copy: the figure may be built long after the caller has gone on to change its own objects
  const spec = look.figure === null ? defaultFigure(look.color) : normalizeFigure(look.figure);
  return { draws: 'figure', key: `figure|${figureKey(spec)}`, spec };
}

function standeePlan(look: Look, info: VisualInfo): Drawn {
  const source = look.image ?? info.portrait;
  const monogram = monogramOf(info.name);
  // copies: a picture may arrive long after the caller has gone on to change its own objects
  const standee: StandeeSpec | null = look.standee === null ? null : { frame: look.standee.frame, focus: [look.standee.focus[0], look.standee.focus[1]] };
  const key = source === null ? `monogram|${monogram}|${look.color}` : `picture|${source}|${look.color}|${JSON.stringify(standee)}`;
  return { draws: 'standee', key, look: { ...look, standee }, info: { name: info.name, portrait: info.portrait }, source, monogram };
}

/** What stands for a model that cannot be shown: its picture or the portrait, else the stored figure, else the pawn. */
function fallbackPlan(look: Look, info: VisualInfo): Drawn {
  if ((look.image ?? info.portrait) !== null) return standeePlan(look, info);
  if (look.figure !== null) return figurePlan(look);
  return pawnPlan(look.color);
}

function planOf(look: Look | null, info: VisualInfo, env: VisualEnv): Plan {
  if (look === null) return pawnPlan(UNKNOWN_COLOR);
  if (look.kind === 'figure') return figurePlan(look);
  if (look.kind === 'standee') return standeePlan(look, info);
  if (look.kind === 'rig') {
    const make = look.rig === undefined ? null : env.rig?.(look.rig) ?? null;
    if (look.rig !== undefined && make !== null) return { draws: 'rig', key: `rig|${look.rig}`, id: look.rig, make };
    return { draws: 'no-rig', key: `pawn|${UNKNOWN_COLOR}`, problem: look.rig === undefined ? NO_RIG : rigMissing(look.rig) };
  }
  return { draws: 'model', id: look.model, yaw: look.modelYaw, color: look.color, fallback: fallbackPlan(look, info) };
}

/** A rig keeps the size its rules give it: the scale of the look does not apply. */
function sizeOf(look: Look | null): number {
  return look !== null && look.kind !== 'rig' && look.scale > 0 && Number.isFinite(look.scale) ? look.scale : 1;
}

/** A rig as a visual of the slot. */
function rigVisual(rig: Rig): FigurineVisual {
  return {
    kind: 'rig',
    object: rig.object,
    metrics: rig.metrics,
    billboard: false,
    setSkin: (skin) => rig.setSkin(skin),
    setQuality: (high) => rig.setQuality(high),
    stats: () => rig.stats(),
    dispose: () => rig.dispose(),
  };
}

const newJob = (): Job => ({ run: 0, loading: false, retryable: false, tries: 0, timer: null });

/** The Russian text of a failed download; anything that is not a LoadError gets the general one. */
function reasonOf(err: unknown, general: string): string {
  const said = err instanceof Error && typeof (err as Partial<LoadError>).retry === 'boolean' ? err.message : '';
  return said !== '' ? said : general;
}

const retries = (err: unknown) => err instanceof Error && (err as Partial<LoadError>).retry === true;

/**
 * A visual for `look`, returned at once; what cannot be shown yet is swapped in when it has loaded.
 * A figure is built at once. A standee shows its picture (`look.image`, else the portrait), and the monogram card
 * while there is none. A model shows a pawn in the colour of the look while it loads; one that cannot be shown
 * falls back to the standee when there is a picture, else to the stored figure, else to the pawn. A look that is
 * not known yet is a grey pawn.
 */
export function createVisualSlot(look: Look | null, info: VisualInfo, env: VisualEnv): VisualSlot {
  // the light floor is one value for every lit figurine of the page, and a page has one lighting
  setFigureLighting(env.lighting);

  const object = new THREE.Group();
  object.name = 'figurine';
  object.position.y = BASE_LIFT;

  const listeners = new Set<() => void>();
  const skin: Skin = { opacity: 1, tint: new THREE.Color(), tintAmount: 0 };
  /** Until somebody sets a skin, materials are left as they were made. */
  let skinned = false;
  let quality = env.quality;
  let disposed = false;

  let plan = planOf(look, info, env);
  let scale = sizeOf(look);
  // set by judge(): the assertion keeps the compiler from pinning the first value
  let status = 'ready' as VisualSlot['status'];
  let problem: string | null = null;

  /** The model of a model look, once it has loaded; it is always the model the plan names. */
  let held: { template: ModelTemplate; release(): void } | null = null;
  /** Why the model the plan names cannot be shown. */
  let modelFailure: string | null = null;
  const model = newJob();

  /** The monogram card is shown in place of a picture that is on its way or did not come. */
  let standIn = false;
  /** Why the picture of the standee drawn now did not come. */
  let pictureFailure: string | null = null;
  const picture = newJob();

  /** The rig drawn now, when the slot draws one. */
  let rig: Rig | null = null;
  let drawn = target();
  let shown = build(drawn);
  object.scale.setScalar(scale);
  object.add(shown.object);
  let metrics = measure();
  judge();
  if (standIn) loadPicture();
  startModel();

  /** What the plan asks to be drawn, as far as the model has come. */
  function target(): Shown {
    if (plan.draws === 'no-rig') return pawnPlan(UNKNOWN_COLOR);
    if (plan.draws !== 'model') return plan;
    if (plan.id === null) return plan.fallback;
    if (held !== null) return { draws: 'model', key: `model|${plan.id}@${held.template.side}|${plan.yaw}`, template: held.template, yaw: plan.yaw };
    return modelFailure === null ? pawnPlan(plan.color) : plan.fallback;
  }

  function judge(): void {
    const tell = (s: VisualSlot['status'], p: string | null): void => {
      status = s;
      problem = p;
    };
    if (plan.draws === 'no-rig') {
      tell('fallback', plan.problem);
    } else if (plan.draws === 'model') {
      if (plan.id === null) tell('fallback', NO_MODEL);
      else if (held !== null) tell('ready', null);
      else if (modelFailure !== null) tell('fallback', modelFailure);
      else tell('loading', null);
    } else if (standIn) {
      tell(pictureFailure === null ? 'loading' : 'fallback', pictureFailure);
    } else {
      tell('ready', null);
    }
  }

  /** What can stand for `next` right now. A picture that is not at hand is stood in for by the monogram card. */
  function build(next: Shown): FigurineVisual {
    standIn = false;
    pictureFailure = null;
    rig = null;
    if (next.draws === 'rig') {
      rig = next.make(env);
      return rigVisual(rig);
    }
    if (next.draws === 'pawn') return createPawn(next.color, env);
    if (next.draws === 'figure') return createAssembledFigure(next.spec, env);
    if (next.draws === 'model') return createModelFigure(next.template, next.yaw, env);
    if (next.source !== null) {
      const baked = reuseStandee(next.look, next.info, env);
      if (baked) return baked;
      const bitmap = cachedBitmap(next.source, standeeBitmapSide());
      if (bitmap) return createStandee(next.look, next.info, bitmap, env);
      standIn = true;
    }
    return createStandee(next.look, next.info, null, env);
  }

  /** The measures of what is shown, at the size of the look and above the floor under the disc. */
  function measure(): VisualMetrics {
    const m = shown.metrics;
    return {
      height: m.height * scale + BASE_LIFT,
      chest: m.chest * scale + BASE_LIFT,
      head: m.head * scale + BASE_LIFT,
      hand: [m.hand[0] * scale, m.hand[1] * scale + BASE_LIFT, m.hand[2] * scale],
      radius: m.radius * scale,
    };
  }

  function put(visual: FigurineVisual): void {
    object.remove(shown.object);
    shown.dispose();
    shown = visual;
    if (skinned) shown.setSkin(skin);
    shown.setQuality(quality);
    object.add(shown.object);
    metrics = measure();
  }

  /** Draws what the plan asks for when it is not drawn yet. True when the child was swapped. */
  function show(): boolean {
    const next = target();
    const before = drawn;
    if (next.key === before.key) {
      drawn = next;
      // the same picture is still awaited or still missing: only the card in its place follows the name
      if (!standIn || next.draws !== 'standee' || before.draws !== 'standee' || next.monogram === before.monogram) return false;
      put(createStandee(next.look, next.info, null, env));
      return true;
    }
    stop(picture);
    const visual = build(next);
    drawn = next;
    put(visual);
    if (standIn) loadPicture();
    return true;
  }

  function emit(): void {
    // a copy: a listener may take itself off while it is called
    for (const fn of [...listeners]) fn();
  }

  function stop(job: Job): void {
    job.run++;
    if (job.timer !== null) clearTimeout(job.timer);
    job.timer = null;
    job.loading = false;
    job.retryable = false;
    job.tries = 0;
  }

  /** Marks a job failed and, after a failure of the connection, sets the wait before its next try. */
  function failed(job: Job, err: unknown, again: () => void): void {
    job.loading = false;
    job.retryable = retries(err);
    if (job.retryable && job.tries < RETRY_AFTER_MS.length) {
      job.timer = setTimeout(() => {
        job.timer = null;
        again();
      }, RETRY_AFTER_MS[job.tries++]);
    }
  }

  function loadPicture(): void {
    if (drawn.draws !== 'standee' || drawn.source === null) return;
    const { look: wanted, info: who, source } = drawn;
    const mine = ++picture.run;
    picture.loading = true;
    loadBitmap(source, standeeBitmapSide(), env).then(
      (bitmap) => {
        if (mine !== picture.run) return;
        picture.loading = false;
        picture.retryable = false;
        standIn = false;
        pictureFailure = null;
        put(createStandee(wanted, who, bitmap, env));
        judge();
        env.invalidate();
        emit();
      },
      (err: unknown) => {
        if (mine !== picture.run) return;
        failed(picture, err, loadPicture);
        const reason = reasonOf(err, PICTURE_FAILED);
        // a try that fails as the one before it did is no news
        if (pictureFailure === reason) return;
        pictureFailure = reason;
        const told = [status, problem];
        judge();
        // a picture that stands in for a model does not change what the slot tells: the model's reason stays
        if (status !== told[0] || problem !== told[1]) emit();
      },
    );
  }

  function loadModel(): void {
    if (plan.draws !== 'model' || plan.id === null) return;
    const mine = ++model.run;
    model.loading = true;
    acquireModel(plan.id, env).then(
      (got) => {
        if (mine !== model.run) {
          got.release();
          return;
        }
        model.loading = false;
        model.retryable = false;
        // the copy of the model at the textures of the quality before, drawn until now (`sharpen`)
        const before = held;
        held = got;
        modelFailure = null;
        judge();
        if (show()) env.invalidate();
        before?.release();
        emit();
        // the quality changed while it loaded
        sharpen();
      },
      (err: unknown) => {
        if (mine !== model.run) return;
        failed(model, err, loadModel);
        const reason = reasonOf(err, MODEL_FAILED);
        if (modelFailure === reason) return;
        modelFailure = reason;
        judge();
        if (show()) env.invalidate();
        emit();
      },
    );
  }

  /**
   * The model drawn has poorer textures than the page's quality now asks for (env.quality, which the table changes with
   * the setting): its sharper copy is loaded and takes its place once it is there. Lowered, the page keeps what it
   * has: a second copy would take memory just when the player saves it. A load on its way is then called off.
   */
  function sharpen(): void {
    if (held === null) return;
    if (held.template.side >= modelSide(env)) {
      if (model.loading || model.timer !== null) stop(model);
      modelFailure = null;
      return;
    }
    stop(model);
    loadModel();
  }

  /** Starts the download of the model the plan names, unless it is held, on its way, waiting or given up on. */
  function startModel(): void {
    if (plan.draws !== 'model' || plan.id === null || held !== null || model.loading || model.timer !== null || modelFailure !== null) return;
    loadModel();
  }

  return {
    object,
    get kind() {
      return shown.kind;
    },
    get status() {
      return status;
    },
    get problem() {
      return problem;
    },
    get billboard() {
      return shown.billboard;
    },
    get metrics() {
      return metrics;
    },
    get rig() {
      return rig;
    },
    setLook(next, who) {
      if (disposed) return;
      const before = plan;
      const size = sizeOf(next);
      const resized = size !== scale;
      plan = planOf(next, who, env);
      scale = size;
      object.scale.setScalar(size);
      let dropped: { release(): void } | null = null;
      const sameModel = plan.draws === 'model' && before.draws === 'model' && plan.id === before.id;
      if (!sameModel) {
        stop(model);
        modelFailure = null;
        dropped = held;
        held = null;
      }
      const told = [status, problem];
      const swapped = show();
      // the figure made from a model is gone with the swap; only now may the model itself go
      dropped?.release();
      judge();
      startModel();
      if (swapped || resized || status !== told[0] || problem !== told[1]) {
        if (!swapped) metrics = measure();
        emit();
      }
    },
    setSkin(next) {
      if (disposed) return;
      skinned = true;
      // a copy: the caller may write the next frame's skin into the same object
      skin.opacity = next.opacity;
      skin.tint.copy(next.tint);
      skin.tintAmount = next.tintAmount;
      shown.setSkin(skin);
    },
    setQuality(high) {
      if (disposed) return;
      quality = high;
      shown.setQuality(high);
      sharpen();
    },
    retry() {
      if (disposed) return;
      for (const [job, load] of [[picture, loadPicture], [model, loadModel]] as const) {
        if (job.loading || !job.retryable) continue;
        if (job.timer !== null) clearTimeout(job.timer);
        job.timer = null;
        job.tries = 0;
        load();
      }
    },
    onChange(fn) {
      // a wrapper per call: a function that listens twice is taken off once per call
      const listener = (): void => fn();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stats: () => shown.stats(),
    dispose() {
      if (disposed) return;
      disposed = true;
      stop(picture);
      stop(model);
      listeners.clear();
      object.remove(shown.object);
      shown.dispose();
      rig = null;
      held?.release();
      held = null;
    },
  };
}
