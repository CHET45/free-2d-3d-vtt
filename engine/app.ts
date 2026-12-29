// The 3D page of one scene, put together: from the top a list of what is joined to what, in the order it starts. What
// each part does and keeps is in its own module of engine/app/; what the rest of the client gets of them is `AppContext`.

import * as THREE from 'three';
import './style.css';
import './shell/shell.css';
import './shell/contrast.css';
import { t } from '../shared/i18n.ts';
import { createActions } from './app/actions.ts';
import { createAir } from './app/air.ts';
import { builtBounds, createCamera, toView } from './app/camera.ts';
import { bindClicks } from './app/clicks.ts';
import type { AppContext, AppOptions } from './app/context.ts';
import { createCutaway } from './app/cutaway.ts';
import { installDebug } from './app/debug.ts';
import { createFaultCard } from './app/fault-card.ts';
import { runFrames } from './app/frames.ts';
import { createGraphics } from './app/graphics.ts';
import { keepView, reloaded } from './app/keep-view.ts';
import { createLevels } from './app/levels.ts';
import { startLoading } from './app/loading.ts';
import { createLooks } from './app/looks.ts';
import { createNotes } from './app/notes.ts';
import { createPace } from './app/pace.ts';
import { readPage, webglAvailable } from './app/page.ts';
import { createPicking, entranceOf, standables } from './app/picking.ts';
import { createPlaces } from './app/places.ts';
import { createRenderer, followSize, giveUp, watchLoss } from './app/renderer.ts';
import { attachRuler } from './app/ruler.ts';
import type { FigureUnder } from './world/ruler.ts';
import { createStoreys } from './app/storeys.ts';
import { createSwitches, hasCutawayOf, switchesOf } from './app/switches.ts';
import { createView } from './app/view.ts';
import { bindWheel } from './app/wheel.ts';
import { attachCeilings } from './ceiling.ts';
import { cameBackText, lostBefore } from './context-loss.ts';
import { reachByTab } from './stage-keys.ts';
import { createMaterials } from './core/materials.ts';
import { createInput } from './input.ts';
import { createLoop } from './loop.ts';
import { buildSteps, createBuilder, type BuiltScene, type SceneDef } from './scene.ts';
import { loadAssets, type SceneAssets } from './scene-assets.ts';
import { sceneErrorText, sceneFilesText } from './scene-error.ts';
import { createScenePieces } from './scene-pieces.ts';
import { curtain } from './net/scene-curtain.ts';
import { createQualityControl } from './settings/control.ts';
import { detailOf } from './settings/quality.ts';
import { runSliced } from './core/steps.ts';
import { setupUI, showFatal } from './ui.ts';
import { createLights, type SceneLights } from './world/lights.ts';
import { createSunShadows, type SunShadows } from './world/sun-shadows.ts';

export type { AppContext, AppOptions, Storeys } from './app/context.ts';
export type { FrameHooks } from './loop.ts';

declare const __SCENE_ID__: string;
const root = document.getElementById('app') as HTMLElement;

export function startApp(def: SceneDef, opts: AppOptions = {}): void {
  document.title = def.title;
  if (!webglAvailable()) {
    showFatal(root, t('Не удалось запустить 3D'), t('Браузер или видеокарта не поддерживают WebGL. Попробуйте свежую версию Chrome, Firefox, Edge или Safari и включите аппаратное ускорение.'));
    return;
  }
  if (!def.views?.length) {
    showFatal(root, t('Ошибка в коде сцены'), t('В сцене нет ни одного вида камеры: добавьте хотя бы один в список views.'));
    return;
  }

  const start = startPage(opts);
  // a scene of code alone is built at once; one with files waits for them
  if (Object.keys(def.assets ?? {}).length === 0) void assemble(def, opts, start);
  else {
    // the textures of the files take the detail of the settings now while the screen is up, not in the scene's first frame
    const half = detailOf(start.quality.chosen(), 1).half;
    start.loading.needs(loadAssets(def.assets!, { weak: start.page.device.weak, half })).then((assets) => assemble(def, opts, start, assets), (err) => {
      console.error(err);
      showFatal(root, t('Сцена не загрузилась'), sceneFilesText(err));
    });
  }
}

/** The page before its scene: its device, its settings, the loading screen. */
function startPage(opts: AppOptions) {
  const page = readPage();
  const { device, debug, kv } = page;
  // the page before this one lost its graphics (context-loss.ts): this one starts with less, and says so
  const afterLoss = lostBefore(kv);
  const quality = createQualityControl(kv, { weak: device.weak || page.tv, reducedMotion: device.reducedMotion, software: device.software, afterLoss });
  // dev mode (`--dev`): an error in the scene's code comes on a card with its file and line; a built page has no card in it
  const fault = import.meta.env?.DEV ? createFaultCard() : undefined;
  /** `built`: the scene, once it is; what breaks later is told with it. */
  const now: { built?: BuiltScene } = {};
  const notes = createNotes(debug, { tell: opts.tellBroken && ((what, err) => opts.tellBroken!(what, err, now.built!)), show: fault });
  const cameBack = cameBackText(quality);
  if (cameBack) notes.note(cameBack);
  return { page, afterLoss, quality, fault, now, notes, loading: startLoading(page, notes) };
}

/**
 * The scene and everything around it, from the renderer to the first frame. The merging of the scene's geometry runs in
 * slices of time (engine/core/steps.ts): a heavy level does not stop the loading screen.
 */
async function assemble(def: SceneDef, opts: AppOptions, { page, afterLoss, quality, fault, now, notes, loading }: ReturnType<typeof startPage>, assets?: SceneAssets): Promise<void> {
  const { device, debug, kv } = page;
  const { coarse, reducedMotion } = device;

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = createRenderer(root, { smoothing: page.smoothing ?? (!device.weak && !afterLoss), exposure: def.exposure ?? 1.05 });
  } catch {
    showFatal(root, t('Не удалось запустить 3D'), t('Браузер не смог создать WebGL-контекст. Закройте другие тяжёлые вкладки или включите аппаратное ускорение и обновите страницу.'));
    return;
  }
  // from now on, also while the scene is merged: a heavy level is what takes the memory
  const lost = watchLoss(root, renderer, kv, quality);
  const canvas = renderer.domElement;
  // Tab reaches the scene: there it chooses the viewer's figurines, the arrows lead them or move the camera (stage-keys.ts)
  reachByTab(canvas);
  canvas.setAttribute('aria-label', t('Сцена: Tab — своя фигурка, стрелки — ход или камера'));
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

  // ── Build the scene ───────────────────────────────────────────────────────
  const scene = new THREE.Scene();
  const ownFog = def.fog === null ? null : (def.fog ?? [110, 560]);
  // its colour, and the background's, are the sky's (world/sky.ts), made with the lights below
  if (ownFog !== null) scene.fog = new THREE.Fog(0xffffff, ...ownFog);
  const m = createMaterials();
  const { builder, finishSteps } = createBuilder(def, scene, m, { parts: page.parts, cells: page.cells, assets });
  let built: BuiltScene;
  try {
    // the loading screen moves on between the slices, and its clock stops: a slow machine is not a page that hangs
    now.built = built = await loading.building((async () => {
      await runSliced(buildSteps(def, builder));
      opts.prepare?.(builder);
      return runSliced(finishSteps());
    })());
    // the screen that says so is up, and the page loads again once the browser gives the graphics back
    if (lost()) return;
  } catch (err) {
    // a mistake in the scene's own code: say what and where on the page instead of leaving it blank
    console.error(err);
    fault?.('build()', err);
    giveUp(root, renderer, t('Ошибка в коде сцены'), t`${sceneErrorText(err).replace(/\.$/, '')}. Подробности — в консоли браузера (F12).`);
    return;
  }
  // a piece written into or out of the merged meshes changes the scene's casters; the loop is made further down
  const pieces = createScenePieces(built, { changed: () => loop.markDirty() });
  const shadowCenter = def.shadow?.center ? new THREE.Vector3(...def.shadow.center) : built.origin.clone();
  let lights: SceneLights;
  let sunShadows: SunShadows;
  try {
    lights = createLights(scene, renderer, def.lighting, def.shadow?.radius ?? 30, shadowCenter);
    // the sun's two maps: the scene's casters are what is built now; the table's figurines and objects come later
    sunShadows = createSunShadows(renderer, scene, lights.sun, builtBounds(built, def));
    sunShadows.markScene(scene);
  } catch (err) {
    // both change three.js's own shaders and refuse a version whose text is another
    console.error(err);
    giveUp(root, renderer, t('Не удалось включить свет сцены'), t('Похоже, установлена другая версия three.js. Запустите npm ci в папке стола и соберите его заново.'));
    return;
  }

  // ── The camera and what it draws ──────────────────────────────────────────
  const { rig, bounds } = createCamera(canvas, def);
  const view = createView({ scene, camera: rig.camera, root, built, fogFar: ownFog && ownFog[1], partsOn: page.parts, maxAnisotropy }, quality.chosen());
  const hasCutaway = hasCutawayOf(built);
  const { buttons, state } = switchesOf(built, { hasCutaway, storeys: def.storeys === true, coarse, quality, extra: opts.toggles ?? [] });
  const cutaway = createCutaway({ built, camera: rig.camera, state, ...(def.storeys ? { topShown: () => levels.shownAt(Infinity) } : {}) });

  // ── Render on demand (loop.ts); the parts run only from the first frame on, when everything below exists ──
  const loop = createLoop({
    camera: (dt) => rig.update(dt),
    actions: (dt) => actions.step(dt),
    input: () => input.frame(),
    view: view.update,
    tickers: built.loops,
    tickerShadows: built.tickerShadows,
    tickerMode: view.tickerMode,
    decor: () => state.motion,
    prepare: () => {
      rig.camera.updateMatrixWorld();
      const walls = cutaway.walls();
      const [width, height] = [root.clientWidth, root.clientHeight];
      places.labels(state.labels && (state.cutaway || !hasCutaway), rig.camera, width, height);
      return { width, height, walls };
    },
    render: (sceneMap, movingMap) => {
      sunShadows.fit(rig.camera, rig.camera.position.distanceTo(rig.controls.target));
      air.draw(sceneMap);
      sunShadows.due(sceneMap, movingMap);
      renderer.render(scene, rig.camera);
      graphics.checkTextures();
    },
    failed: (what, err, stopped) => (stopped ? notes.broke(what, err) : console.error(what, err)),
  });
  const { addFrame, markDirty, redraw } = loop;
  const air = createAir({
    scene, renderer, def, built, lights, rig, reducedMotion, addFrame, redraw,
    share: () => (state.motion ? quality.get().particles : 0),
    sunTurned: () => sunShadows.aim(),
  });
  const graphics = createGraphics({ renderer, scene, lights, built, maxAnisotropy, quality, view, air, markDirty });

  // ── The interface, and what its switches do ───────────────────────────────
  const ui = setupUI(root, {
    coarse,
    title: def.title,
    subtitle: def.subtitle,
    places: built.places,
    levels: built.levels.map((l) => ({ id: l.def.id, name: l.def.name })),
    views: def.views.map((v) => ({ id: v.id, label: v.label, tip: v.tip })),
    actions: built.actions.map((a) => ({ id: a.id, label: a.label, tip: a.tip })),
    toggles: buttons,
    help: [
      ...(built.levels.length > 1 && !def.storeys ? [[t('Ярусы'), t('переключатели ярусов в меню сцены скрывают верхние этажи')] as [string, string]] : []),
      ...(def.help ?? []),
    ],
  }, state, {
    onView: (id) => looks.view(id),
    onPlace(id) {
      const p = places.get(id);
      if (p) looks.focus(p, true);
    },
    onToggle(id, value) {
      // the menu's «Анимация» is the player's own choice of decorative animation: kept like the settings panel's
      if (id === 'motion') quality.set({ decor: value });
      else switches.set(id, value);
      if (id.startsWith('level:') || id === 'cutaway') ui.setView(null);
    },
    onAction: (id) => actions.play(id),
    onWheelMode: (mode) => chooseWheel(mode),
    prefs: kv,
  });
  const chooseWheel = bindWheel(rig.wheel, ui);
  const switches = createSwitches({
    state, ui, quality, markDirty,
    level: () => levels.apply(),
    cutaway: () => applyCutaway(),
    ruler: (on) => useRuler(on),
  });
  const applyCutaway = () => {
    cutaway.roof();
    markDirty();
  };
  const levels = createLevels({
    built, state,
    set: switches.set,
    changed() {
      if (def.storeys) cutaway.roof();
      // a hidden level is no floor for the camera, a shown one is
      rig.refloor();
      markDirty();
    },
  });
  const places = createPlaces({ built, ui, open: levels.open, redraw });
  const looks = createLooks({ def, rig, ui, state, switches, levels, places, cutaway, hasCutaway, reducedMotion, describe: opts.describe });
  const actions = createActions(built.actions, { look: looks.action, busy: ui.setActionBusy, broke: notes.broke, markDirty });
  quality.onChange((s) => {
    graphics.apply(s);
    switches.follow(s);
    air.showFalling();
    switches.showMotion();
  });

  // ── Where figurines enter the scene ───────────────────────────────────────
  scene.updateMatrixWorld();
  const standOn = standables(built);
  const spawn = entranceOf(built, standOn, toView(def.views[0]).target);

  ui.setView(def.views[0].id);
  graphics.apply(quality.get());
  levels.apply();
  applyCutaway();

  // ── Picking, and the floors of a raised map ───────────────────────────────
  const picking = createPicking({ rig, canvas, built, pieces, standOn });
  const { surfaces } = picking;
  const storeys = createStoreys({ scene, built, rig, reducedMotion, state, bounds, levels, places, looks, picking, switches, sunShadows });

  // ── Input: one arbiter decides who gets a click, a drag or a key ──────────
  const input = createInput({
    canvas,
    showTooltip: ui.showTooltip,
    hideTooltip: ui.hideTooltip,
    blocked: () => document.querySelector('.help-overlay.open, [data-modal]') !== null,
  });
  bindClicks(input, { rig, ui, state, looks, place: (x, y) => places.pick(surfaces, x, y) });

  // ── Ceilings seen from below (b.ceiling): a fade is a redraw, they cast no shadow ──
  if (built.ceilings.length) {
    addFrame(attachCeilings(built.ceilings, {
      camera: () => rig.camera.position,
      looksUpUnder: (top, minDeg) => rig.looksUpUnder(top, minDeg),
      reducedMotion,
    }));
  }
  let figureAt: FigureUnder | null = null;
  const useRuler = attachRuler({ canvas, rig, ui, coarse, scene, input, addFrame, pick: surfaces.pickSpot, figureAt: (x, y) => figureAt?.(x, y) ?? null, on: () => state.ruler, set: (on) => switches.set('ruler', on) });

  // ── The frames ────────────────────────────────────────────────────────────
  followSize(root, renderer, {
    before: graphics.followRatio,
    resized(w, h) {
      rig.resize(w, h);
      redraw();
    },
  });
  rig.flyTo(rig.fit(toView(def.views[0])), true);
  const pace = createPace(quality, { debug, afterLoss, addFrame });
  // a scene drawn without a video card would take the processor from the server that starts on the next one
  runFrames(renderer, { hidden: curtain.hides, loading: loading.frame, redraw, frame: loop.frame, told: pace.frame, note: notes.note });

  const ctx: AppContext = {
    root, def, scene, renderer, m, built, rig, ui, state,
    markDirty,
    markShadows: loop.markShadows,
    redraw,
    place: places.get,
    setTime: air.setTime,
    setWeather: air.setWeather,
    veilPlaces: places.veil,
    labelsYield: places.yieldTo,
    focusPlace: looks.focus,
    refreshCaption: looks.refreshCaption,
    setToggle: switches.set,
    showLevel: levels.show,
    shownAt: levels.shownAt,
    covered: levels.covered,
    veiled: levels.veiled,
    walkedAt: levels.walkedAt,
    floorEnd: levels.floorEnd,
    storeys,
    footing: surfaces.footing,
    playAction: actions.play,
    pickPoint: surfaces.pickPoint,
    pickSpot: surfaces.pickSpot,
    depthAt: surfaces.depthAt,
    setFigureAt: (fn) => void (figureAt = fn),
    addScreens: surfaces.addScreens,
    coversOf: surfaces.coversOf,
    lidOf: surfaces.lidOf,
    setHole: surfaces.setHole,
    setWalk: surfaces.setWalk,
    onToggle: switches.onChange,
    input,
    addFrame,
    pickGround: surfaces.pickGround,
    groundBelow: surfaces.groundBelow,
    spawnPoint: () => spawn.clone(),
    showLevelAt: levels.showAt,
    device,
    lights,
    quality,
    holdProbe: () => {
      const probeRelease = pace.hold();
      const screenRelease = loading.holdTable();
      return () => {
        probeRelease();
        screenRelease();
      };
    },
    probing: pace.probing,
    pauseProbe: pace.pause,
    pieces,
    parts: view.parts,
    pickFace: surfaces.pickFace,
    loading: { waitForPlayer: loading.waitForPlayer },
    broke: notes.broke,
    // its own piece of the bundle, words and all: few ever open it
    diagnose: () => void import('./perf/diag.ts').then((m) => m.openDiag(ctx), () => ui.flashHint(t('Обновите страницу. Если не поможет, проверьте, что сервер запущен.'))),
  };
  if (page.diag) ctx.diagnose();
  // dev mode: the look at the scene stays over the reload a saved file brings
  if (import.meta.env?.DEV) keepView(ctx, { key: `dnd3d:${__SCENE_ID__}:view:${location.pathname}`, storage: sessionStorage, reloaded: reloaded(), window });
  if (debug) installDebug(ctx, { shadows: sunShadows, broken: notes.broken, loop, view, pace });

  opts.extend?.(ctx);

  loading.warmUp(renderer, scene, rig.camera);
  loading.built(ui, pace.probing);
  pace.ready();
}
