import * as THREE from 'three';
import './style.css';
import './shell/shell.css';
import { CEILING_LAYER, attachCeilings, standableTop } from './ceiling.ts';
import { createMaterials, type Materials } from './core/materials';
import { setMaxAnisotropy } from './core/textures';
import { watchDpr } from './dpr.ts';
import { bindHome } from './home-key.ts';
import { levelAt, levelFrom } from './levels.ts';
import { lostBefore, watchContextLoss } from './context-loss.ts';
import { createInput, type Input, type InputMode } from './input.ts';
import { createLoop, type FrameHooks } from './loop.ts';
import { createParts, decorMode, decorPlace, type DecorPlace, type Parts } from './parts.ts';
import { installPerf } from './perf/install.ts';
import { openDiag } from './perf/diag.ts';
import { createBuilder, type ActionDef, type BuiltScene, type LevelDef, type Place, type SceneBuilder, type SceneDef, type Vec3, type ViewDef } from './scene';
import { sceneErrorText } from './scene-error.ts';
import { createScenePieces, type ScenePieces } from './scene-pieces.ts';
import { createSurfaces, type GroundAsk } from './surfaces.ts';
import { setupUI, showFatal, type ButtonDef, type UI } from './ui';
import { installShellDebug } from './shell/debug.ts';
import { POP_ESCAPE_ORDER } from './shell/pop.ts';
import { setupCamera, type CameraRig, type CameraView } from './world/camera';
import { isDouble } from './world/camera-aim.ts';
import { surfacePick } from './world/surface-pick.ts';
import { createLights, type SceneLights } from './world/lights';
import { createSky } from './world/sky.ts';
import { mixed, type LightPreset } from './world/time.ts';
import { createWeather, hazeFor, type Haze } from './world/weather.ts';
import { createPrecipitation } from './world/precipitation.ts';
import type { Weather } from '../shared/model.ts';
import { createSunShadows, type SunShadows } from './world/sun-shadows.ts';
import { createQualityApplier } from './settings/apply.ts';
import { applyTextureDetail, watchTextures } from './settings/textures.ts';
import { createQualityControl, type QualityControl } from './settings/control.ts';
import { openQualitySettings } from './settings/panel.ts';
import { governQuality } from './settings/governor.ts';
import { createProbe, createProbeGate } from './settings/probe.ts';
import { createLoadingCore } from './loading/core.ts';
import { mountLoadingScreen } from './loading/screen.ts';
import { listenLoads } from './loading/track.ts';
import { detailOf, legacyQuality, pageSwitches, sceneryReach, type QualitySettings } from './settings/quality.ts';
import { isSoftware, readGl, softwareOverride } from './settings/software.ts';
import { showSoftwareNotice } from './settings/notice.ts';
import { createSceneryCells } from './scenery-cells.ts';
import type { KeyValue } from './shell/prefs.ts';
import { createRuler } from './world/ruler';
import type { WheelMode } from './world/wheel';
import { t } from '../shared/i18n.ts';

const root = document.getElementById('app') as HTMLElement;

export type { FrameHooks };

/** The floors of a raised map, which come and go while the page runs (engine/map3d/storeys.ts): levels over the built one, one of them looked at. */
export interface Storeys {
  /** The levels over the built one, the lowest first, with the places of all; the places of a level taken away go with it. `ground`: the built one's name now. */
  set(levels: ReadonlyArray<{ def: LevelDef; group: THREE.Group }>, places: readonly Place[], ground: string): void;
  /** The place of the level looked at, 0 the built one: those over it are hidden. */
  show(i: number): void;
  /**
   * Whoever asks for a level to be seen (a place, a figurine to look at) asks `go`, which chooses that one alone; the
   * rest answers for the context.
   */
  lead(by: { go(i: number): void } & Pick<AppContext, 'covered' | 'floorEnd'>): void;
}

export interface AppContext {
  root: HTMLElement;
  def: SceneDef;
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  m: Materials;
  built: BuiltScene;
  rig: CameraRig;
  ui: UI;
  /**
   * Switch states by id: cutaway, labels, ruler, motion, quality, `level:<id>` and the extra switches of AppOptions.
   * `quality` (every caster casts in the player's choice, see legacyQuality) and `motion` (decorative animation in force,
   * the governor's lowering included) follow the graphics settings (settings/quality.ts `pageSwitches`).
   */
  state: Record<string, boolean>;
  /** Something in the scene changed: redraw on the next frame, with both shadow maps rendered again (world/sun-shadows.ts). */
  markDirty(): void;
  /** Something of the table that casts (a figurine, a table object, a rig, an effect) moved, appeared, vanished or changed: redraw with the moving shadow map rendered again. */
  markShadows(): void;
  /** Only the view changed (camera, labels, an overlay): redraw over the cached shadow map. */
  redraw(): void;
  place(id: string): Place | undefined;
  /** Hides the places the function names, their labels and their rows of the scene menu (the fog of a raised map); null: none. */
  veilPlaces(fn: ((p: Place) => boolean) | null): void;
  focusPlace(place: Place | null, fly?: boolean): void;
  /** Re-render the caption of the focused place, e.g. after `describe` changes its answer. */
  refreshCaption(): void;
  setToggle(id: string, value: boolean): void;
  /** Make a level and every level under it visible. */
  showLevel(id: string): void;
  /** Whether something standing at height `y` (world) is visible right now. */
  shownAt(y: number): boolean;
  /** Whether a floor shown over a point hides it from above: the floors of a raised map, never those of a scene of code. */
  covered(p: { x: number; y: number; z: number }): boolean;
  /** How far from a spot along (dx, dz), a unit, its floor goes on, looked at up to `far` metres: an upper floor of a raised map ends. */
  floorEnd(p: Vec3, dx: number, dz: number, far: number): number;
  storeys: Storeys;
  /** Whether a surface shown now is right under a point: the top steps of a stair to a hidden level are. */
  footing(p: THREE.Vector3): boolean;
  /** Same as the action's button in the scene menu. */
  playAction(id: string): void;
  /** World point on the nearest visible surface under a screen position (walls count). */
  pickPoint(clientX: number, clientY: number): THREE.Vector3 | null;
  /** The place a mark or the ruler means: like pickPoint, but on the edge of a cut wall or on a rail it is the floor a figurine would be put on. */
  pickSpot(clientX: number, clientY: number): THREE.Vector3 | null;
  /** Metres from the camera to the first surface drawn and not looked through (glass, water) under a screen position: the scene, its roof, what `addScreens` gives. Infinity: none. */
  depthAt(clientX: number, clientY: number): number;
  /** Objects outside the scene's levels that hide what is behind them, asked at every `depthAt`; returns the removal. */
  addScreens(list: () => readonly THREE.Object3D[]): () => void;
  /** Whether the table lets one stand on a thing of the scene file; null from it: as the scene says (`walk`). */
  setWalk(fn: ((key: string) => boolean | null) | null): void;
  /** Called after any switch of the scene menu changes, including programmatic ones. */
  /** Returns the removal. */
  onToggle(fn: (id: string, value: boolean) => void): () => void;

  /** Who gets pointer and key input on the canvas. */
  input: Input;
  /** Per-frame hooks; returns a function that removes them. Hooks run in registration order. */
  addFrame(hooks: FrameHooks): () => void;
  /**
   * Like pickPoint, but only upward-facing faces (world normal.y > 0.55): what lies on the scene lies on one.
   * `feet`: where a figurine may be put (engine/surfaces.ts).
   */
  pickGround(clientX: number, clientY: number, ask?: GroundAsk): THREE.Vector3 | null;
  /** Standable surface straight below a world point, looked for from `reach` metres above it (default 1.2). */
  groundBelow(p: THREE.Vector3, reach?: number, ask?: GroundAsk): THREE.Vector3 | null;
  /** Where figurines enter the scene: `b.spawn(...)` dropped onto the floor, else the first view's target. A fresh vector. */
  spawnPoint(): THREE.Vector3;
  /** Make every level up to height `y` visible. */
  showLevelAt(y: number): void;
  /** Device traits decided at start. */
  /**
   * `software`: the browser draws without the video card (settings/software.ts); such a device is also `weak`.
   * `renderer`: the name of the WebGL renderer, as the browser gave it (null when it gave none).
   */
  device: { coarse: boolean; reducedMotion: boolean; weak: boolean; software: boolean; renderer: string | null };
  /** Sun and sky fill, for effects that tint the light, and the time of day (`lights.day`). */
  lights: SceneLights;
  /** The time of day the GM chose; null: the scene's own. `smooth`: over a few seconds, not at once. */
  setTime(time: LightPreset | null, smooth: boolean): void;
  /** The weather the GM chose, over a few seconds or at once. */
  setWeather(weather: Weather, smooth: boolean): void;
  /** The graphics settings of this browser: presets, manual settings, the automatic choice. */
  quality: QualityControl;
  /** Holds the graphics probe back until what will be played is in the scene (the table: its first snapshot); returns the release. */
  holdProbe(): () => void;
  /** Whether the start probe of the graphics settings is waiting for its moment or measuring. */
  probing(): boolean;
  /**
   * Stops the start probe for a measurement of its own (perf/diag.ts) so no preset changes under it; the release
   * starts it again if it was running. Calls while paused nest.
   */
  pauseProbe(): () => void;
  /** The loading screen: `waitForPlayer(true)` while the page waits for the player's own step (the workshop's start). */
  loading?: { waitForPlayer(on: boolean): void };
  /** The addressable geometry of the scene file. */
  readonly pieces: ScenePieces;
  /**
   * The map parts and which of them the view draws (engine/parts.ts): `list()` gives `[{ id, min, max }]`, the same
   * list as `mapParts` for the sight file; `shown(id)`, `onChange(fn)`.
   */
  readonly parts: Parts;
  /** Like pickPoint, with the world normal of the face, the mesh that was hit and the index of the face in it. */
  pickFace(clientX: number, clientY: number): { point: THREE.Vector3; normal: THREE.Vector3; object: THREE.Object3D; faceIndex: number } | null;
  /**
   * A call made on every frame threw and is stopped until the page loads again: one neutral line on the page, once, and
   * the error in the console. For what keeps many such calls behind one frame hook (the rigs of the figurines).
   */
  broke(what: string, err: unknown): void;
  /** Opens «Диагностика графики» (engine/perf/diag.ts): a measurement the player runs and sends back as text. */
  diagnose(): void;
}

export interface AppOptions {
  /** Called once the scene is built, before kits are merged and the UI lists the places; may add places. */
  prepare?(b: SceneBuilder): void;
  /** Custom caption body for a focused place; return null to show its note. */
  describe?(place: Place): Node | null;
  /** Called once everything is running. */
  extend?(ctx: AppContext): void;
  /** Extra switches of the scene menu, placed after the built-in ones. `on` is the start state (default true). */
  toggles?: Array<ButtonDef & { on?: boolean }>;
}

/** The day turns into the night in this many seconds. */
const TIME_S = 2.5;
/** The weather comes and goes in this many seconds. */
const WEATHER_S = 4;
const WHEEL_KEY = 'dnd3d-wheel';

function loadWheelMode(): WheelMode {
  try {
    const v = localStorage.getItem(WHEEL_KEY);
    return v === 'mouse' || v === 'touchpad' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

function saveWheelMode(mode: WheelMode): void {
  try {
    localStorage.setItem(WHEEL_KEY, mode);
  } catch {
    /* private mode: back to auto next time */
  }
}

const WHEEL_HINTS = {
  touchpad: t('Тачпад: два пальца — сдвиг, щипок — приближение, Shift + два пальца — поворот'),
  mouse: t('Мышь: колесо — приближение, левая кнопка — поворот, правая — сдвиг'),
};

/** The lines about a stopped animation and lowered graphics stay on the screen this long, ms. */
const NOTE_MS = 12_000;
/** Frames in a row that ended in an error of the engine itself: the picture stands, and the page says so. */
const LOST_FRAMES = 3;

/** The flight to a detail hears a click after the figurines (100) and before the objects (90) and the places (0). */
const DETAIL_ORDER = 98;

const toView = (v: ViewDef): CameraView => ({ position: new THREE.Vector3(...v.position), target: new THREE.Vector3(...v.target) });

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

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

  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Without the video card (settings/software.ts) every pixel is shaded on the processor: no smoothing, the lowest
  // preset first, and the player is told (settings/notice.ts). `?debug&software=on|off` forces it for measurements
  const gl = readGl();
  const softwareDevice = softwareOverride(location.search) ?? isSoftware(gl);
  // Only the first guess of the graphics preset: the probe on the loaded scene decides (settings/probe.ts)
  const weakDevice = softwareDevice || (coarse && Math.min(screen.width, screen.height) < 820) || (navigator.hardwareConcurrency ?? 8) <= 4;
  const kv: KeyValue = {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {
        // kept as long as this page then
      }
    },
  };
  // the page before this one lost its graphics (context-loss.ts): this one starts with less, and says so
  const afterLoss = lostBefore(kv);
  const quality = createQualityControl(kv, { weak: weakDevice, reducedMotion, software: softwareDevice, afterLoss });
  const debug = new URLSearchParams(location.search).has('debug');
  // `?debug&parts=off`: no map parts at all, as without them (the level static whole, nothing hidden, every loop runs)
  const partsOn = !(debug && new URLSearchParams(location.search).get('parts') === 'off');
  // The scenery's static in cells (engine/scenery-cells.ts) only on a weak device, where drawing less of it pays: a
  // video card draws the whole wood for nothing, and one batch is fewer draw calls. `?debug&cells=on|off` forces it
  const cellsParam = debug ? new URLSearchParams(location.search).get('cells') : null;
  const cellsOn = cellsParam === 'on' || (cellsParam !== 'off' && weakDevice);

  // The loading screen (engine/loading/): up from the page's first paint until the scene, the table's first snapshot,
  // the models and pictures it asked for and the shader warm-up are done and the frames have calmed down
  let probeBusy = (): boolean => false;
  const loading = createLoadingCore({
    now: () => performance.now(),
    visible: () => document.visibilityState === 'visible',
    busy: () => probeBusy(),
  });
  const releaseBuild = loading.hold('build');
  const stopListening = listenLoads((p) => void loading.track(p));
  let loaded = false;
  let uiUp: UI | null = null;
  /** Lines for the user that wait until the scene can be seen. */
  const notes: string[] = [];
  const showNotes = (): void => {
    if (!loaded || uiUp === null || notes.length === 0) return;
    uiUp.flashHint(notes.splice(0).join(' '), NOTE_MS);
  };
  const note = (text: string): void => {
    notes.push(text);
    showNotes();
  };
  /** What an error stopped on this page, for `?debug`. */
  const broken: string[] = [];
  const broke = (what: string, err: unknown): void => {
    broken.push(`${what}: ${sceneErrorText(err)}`);
    console.error(`${what}: stopped until the page loads again`, err);
    const said = broken.length === 1 ? t('Часть анимации сцены остановлена из-за ошибки.') : '';
    if (said || debug) note(debug ? `${said} ${broken[broken.length - 1]}`.trim() : said);
  };
  if (quality.info().transient) note(t('Браузер сбросил графику, поэтому сейчас стоит «Низкое» качество. Поменять его можно в меню «⋯» → «Настройки».'));
  const loadingScreen = mountLoadingScreen(loading, () => {
    stopListening();
    loaded = true;
    uiUp?.ready();
    showNotes();
    // once the scene is up: the card that says the browser draws without the video card, and what helps
    if (softwareDevice) showSoftwareNotice(kv);
  });

  let renderer: THREE.WebGLRenderer;
  try {
    // `?debug&aa=on|off`: smoothing forced either way, for measurements
    const aa = debug ? new URLSearchParams(location.search).get('aa') : null;
    renderer = new THREE.WebGLRenderer({ antialias: aa === 'on' || (aa !== 'off' && !weakDevice && !afterLoss), powerPreference: 'high-performance' });
  } catch {
    showFatal(root, t('Не удалось запустить 3D'), t('Браузер не смог создать WebGL-контекст. Закройте другие тяжёлые вкладки или включите аппаратное ускорение и обновите страницу.'));
    return;
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // The sun's map is cached: loop.ts asks for a shadow pass only when something that casts or receives changed
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = def.exposure ?? 1.05;
  root.appendChild(renderer.domElement);
  setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  // its colour, and the background's, are the sky's (world/sky.ts), made with the lights below
  if (def.fog !== null) scene.fog = new THREE.Fog(0xffffff, ...(def.fog ?? [110, 560]));

  // ── Build the scene ───────────────────────────────────────────────────────
  const m = createMaterials();
  const { builder, finish } = createBuilder(def, scene, m, { parts: partsOn, cells: cellsOn });
  let built: BuiltScene;
  try {
    def.build(builder);
    opts.prepare?.(builder);
    built = finish();
  } catch (err) {
    // a mistake in the scene's own code: say what and where on the page instead of leaving it blank
    console.error(err);
    renderer.domElement.remove();
    renderer.dispose();
    showFatal(root, t('Ошибка в коде сцены'), t`${sceneErrorText(err).replace(/\.$/, '')}. Подробности — в консоли браузера (F12).`);
    return;
  }
  // a piece written into or out of the merged meshes changes the scene's casters; the loop is made further down
  let piecesChanged = () => {};
  const pieces = createScenePieces(built, { changed: () => piecesChanged() });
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
    renderer.domElement.remove();
    renderer.dispose();
    showFatal(root, t('Не удалось включить свет сцены'), t('Похоже, установлена другая версия three.js. Запустите npm ci в папке стола и соберите его заново.'));
    return;
  }

  const bounds = def.bounds
    ? new THREE.Box3(new THREE.Vector3(...def.bounds.min), new THREE.Vector3(...def.bounds.max))
    : new THREE.Box3(new THREE.Vector3(-60, -1, -60), new THREE.Vector3(60, 30, 60));
  const views = new Map(def.views.map((v) => [v.id, v]));
  const startView = def.views[0];
  const room = def.cameraBox
    ? new THREE.Box3(new THREE.Vector3(...def.cameraBox.min), new THREE.Vector3(...def.cameraBox.max))
    : undefined;
  const rig = setupCamera(renderer.domElement, toView(startView), bounds, { room });
  // the ceilings of b.ceiling live on a layer of their own, which rays skip unless they ask (engine/ceiling.ts)
  rig.camera.layers.enable(CEILING_LAYER);
  // ── Map parts: what the view draws, and where the decorative loops are (engine/parts.ts) ──
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  // distances and textures follow the choice, not the governor's lowering (settings/governor.ts)
  let detail = detailOf(quality.chosen(), maxAnisotropy);
  // a hidden part keeps its sun shadow: the scene's shadow map holds every part (world/sun-shadows.ts)
  const parts = createParts(scene, built.levels.map((l) => l.group), {
    far: built.partFar,
    // nothing shows past the far end of the fog (it is the sky's colour), so parts in the view may hide there
    fogFar: def.fog === null ? null : (def.fog ?? [110, 560])[1],
    // their visibility is decided elsewhere: the ceilings by the camera under them, wall uppers by the cutaway
    exclude: [...built.ceilings.map((c) => c.group), ...built.walls.map((w) => w.upper)],
  });
  const partIds = new Set(parts.list().map((p) => p.id));
  // only a loop that names its part rests with it; one placed by its point alone follows its distance
  const decorPlaces: DecorPlace[] = built.loops.map((l) => {
    if (l.part !== null && !partIds.has(l.part)) console.warn(`animate: no map part "${l.part}"; the loop is placed by its point only`);
    return decorPlace(l, parts);
  });
  const camWorld = new THREE.Vector3();
  const updateParts = (): boolean => {
    if (!partsOn) return false;
    rig.camera.updateMatrixWorld();
    return parts.update(rig.camera, root.clientHeight);
  };
  // The scenery's cells: three's culling leaves out those behind the camera; at the lowest detail the far ones go
  // (settings/quality.ts `sceneryReach`) and the fog closes in over their edge. A scene without fog keeps them all
  const sceneryCells = createSceneryCells(built.sceneryCells);
  const sceneFog = scene.fog instanceof THREE.Fog ? { near: scene.fog.near, far: scene.fog.far } : null;
  /** The scene's haze at this detail; the weather draws it closer (`applyHaze`). */
  let ownHaze: Haze | null = sceneFog;
  let reach: number | null = null;
  const setReach = (s: QualitySettings) => {
    reach = sceneFog ? sceneryReach(s) : null;
    if (!sceneFog) return;
    const far = reach === null ? sceneFog.far : Math.min(sceneFog.far, reach * FOG_REACH);
    ownHaze = { near: reach === null ? sceneFog.near : Math.min(sceneFog.near, far * FOG_NEAR), far };
    applyHaze();
  };
  const weather = createWeather();
  /** The haze of the scene and the weather for where the camera is. A scene without one has it only while the weather brings it: every material compiles again then. */
  const applyHaze = (): void => {
    const haze = hazeFor(ownHaze, weather.mix.mist, rig.camera.position.distanceTo(rig.controls.target));
    if (haze === null) {
      scene.fog = null;
      return;
    }
    if (!(scene.fog instanceof THREE.Fog)) {
      scene.fog = new THREE.Fog(0xffffff);
      sky.apply(lights.day.mix, weather.mix);
    }
    Object.assign(scene.fog as THREE.Fog, haze);
  };
  const updateView = (): boolean => {
    const partsChanged = updateParts();
    return sceneryCells.update(rig.camera.getWorldPosition(camWorld), reach) || partsChanged;
  };

  const placesById = new Map(built.places.map((p) => [p.id, p]));
  const actionsById = new Map(built.actions.map((a) => [a.id, a]));
  const levels = built.levels;

  // ── Switches ──────────────────────────────────────────────────────────────
  const levelKey = (id: string) => `level:${id}`;
  const extraToggles = opts.toggles ?? [];
  const toggles: ButtonDef[] = [];
  let roofHasMesh = false;
  built.roof.traverse((o) => (roofHasMesh ||= (o as THREE.Mesh).isMesh === true));
  const hasCutaway = built.walls.length > 0 || roofHasMesh;
  if (hasCutaway) toggles.push({ id: 'cutaway', label: t('Срез'), tip: t('Скрывать крышу и стены, обращённые к камере') });
  for (const l of levels.slice(1)) {
    toggles.push({ id: levelKey(l.def.id), label: l.def.toggle ?? l.def.name, tip: t`Показать или скрыть: ${l.def.name.toLowerCase()} и всё выше` });
  }
  if (built.places.length) toggles.push({ id: 'labels', label: t('Подписи'), tip: t('Названия мест поверх сцены') });
  // The ruler is a switch too, but its button is in «Инструменты» of the bottom panel (engine/table/table.ts)
  if (built.tickers.length) toggles.push({ id: 'motion', label: t('Анимация'), tip: t('Декоративное движение сцены: пыль, вентиляторы, мерцание') });
  for (const t of extraToggles) toggles.push({ id: t.id, label: t.label, tip: t.tip });
  // «Качество» grew into the graphics settings (settings/panel.ts): the menu «⋯» → «Настройки»

  const state: Record<string, boolean> = {
    cutaway: true,
    labels: !coarse,
    ruler: false,
    motion: quality.get().decor,
    // the choice: the governor's lowering never flips «Качество» (dice, figurine textures, zones keep the choice)
    quality: legacyQuality(quality.chosen()),
  };
  for (const l of levels.slice(1)) state[levelKey(l.def.id)] = true;
  for (const t of extraToggles) {
    if (Object.hasOwn(state, t.id)) throw new Error(`Switch id "${t.id}" is already taken`);
    state[t.id] = t.on ?? true;
  }

  const levelIndex = (id: string) => Math.max(0, levels.findIndex((l) => l.def.id === id));
  const levelShown = (i: number) => levels.slice(1, i + 1).every((l) => state[levelKey(l.def.id)]);
  const shownAt = (y: number) => {
    for (let i = 1; i < levels.length; i++) {
      if (!levelShown(i)) return y < levelFrom(levels[i], built.origin.y);
    }
    return true;
  };
  /** The floors of a raised map choose the level themselves (`Storeys.lead`). */
  let lead: Parameters<Storeys['lead']>[0] | null = null;
  /** The highest level shown. */
  const topShown = () => {
    let i = 0;
    while (i + 1 < levels.length && levelShown(i + 1)) i++;
    return i;
  };
  let veiled: ((p: Place) => boolean) | null = null;
  const placeShown = (p: Place) => {
    const i = levelIndex(p.level);
    return levelShown(i) && (lead === null || i === topShown()) && veiled?.(p) !== true;
  };

  let closeTimer = 0;
  // a flight the hand broke off may have left the camera inside: the walls it was to close behind itself stay open
  rig.controls.addEventListener('start', () => window.clearTimeout(closeTimer));
  const actionBusy = new Set<ActionDef>();
  /** The actions an error stopped: they start no more. */
  const actionsOver = new Set<ActionDef>();
  /** One call of an action; an error in it ends the action for good. */
  const guarded = (a: ActionDef, call: () => boolean): boolean => {
    try {
      return call();
    } catch (err) {
      actionsOver.add(a);
      broke(`action "${a.id}"`, err);
      return false;
    }
  };

  // ── Render on demand (loop.ts); the parts run only from the first frame on, when everything below exists ──
  const loop = createLoop({
    camera: (dt) => rig.update(dt),
    actions: (dt) => {
      const playing = actionBusy.size > 0;
      // a Set may lose the entry being visited: no copy per frame
      for (const a of actionBusy) {
        if (guarded(a, () => a.update(dt))) continue;
        actionBusy.delete(a);
        ui.setActionBusy(a.id, false);
      }
      return playing;
    },
    input: () => input.frame(),
    view: updateView,
    tickers: built.loops,
    tickerShadows: built.tickerShadows,
    tickerMode: (i) => (partsOn ? decorMode(decorPlaces[i], rig.camera.getWorldPosition(camWorld), parts, detail.scale) : 'run'),
    decor: () => state.motion,
    prepare: () => {
      rig.camera.updateMatrixWorld();
      const walls = updateWalls();
      updateLabels();
      return { width: root.clientWidth, height: root.clientHeight, walls };
    },
    render: (sceneMap, movingMap) => {
      sunShadows.fit(rig.camera, rig.camera.position.distanceTo(rig.controls.target));
      applyHaze();
      if (sceneMap) falling.stale();
      if (falling.falling) falling.frame(fallen, rig.camera, rig.controls.target, renderer.domElement.height);
      fallen = 0;
      sunShadows.due(sceneMap, movingMap);
      renderer.render(scene, rig.camera);
      // textures made after the last settings change (figurines, dice, pattern copies) take the current detail
      checkTextures();
    },
    failed: (what, err, stopped) => (stopped ? broke(what, err) : console.error(what, err)),
  });
  const checkTextures = watchTextures(() => renderer.info.memory.textures, () => applyTextureDetail(scene, detail));
  const markDirty = loop.markDirty;
  piecesChanged = markDirty;

  // The time of day (world/time.ts): the sky follows the lights, and the shadow maps are drawn once, when the sun turns
  const sky = createSky(scene, { own: def.lighting ?? 'day', sky: def.sky, mix: lights.day.mix });
  let aimed = lights.day.mix.aimed;
  // what falls: rain and snow (world/precipitation.ts); under the scene's roofs, hidden or not, it stays dry
  const falling = createPrecipitation(renderer, scene, {
    bounds: builtBounds(built, def),
    only: def.fog === null,
    hides: () => [built.roof, ...built.ceilings.map((c) => c.group), ...built.walls.map((w) => w.upper), ...levels.map((l) => l.group)],
  });
  for (const l of levels) falling.markCover(l.group);
  falling.markCover(built.roof, true);
  falling.markCover(built.scenery);
  for (const c of built.ceilings) falling.markCover(c.group, true);
  /** Seconds of falling since the last drawn frame. */
  let fallen = 0;
  const drops = new THREE.Color();
  const applyWeather = (): void => {
    const day = lights.day.mix;
    lights.setClouds(weather.mix.dull);
    sky.apply(day, weather.mix);
    drops.setRGB(mixed(day, (t) => DROPS[t][0]), mixed(day, (t) => DROPS[t][1]), mixed(day, (t) => DROPS[t][2]));
    falling.tone(drops);
    showFalling();
    loop.redraw();
  };
  /** Nothing falls while «Анимация» is off or the page's governor stopped the decoration: a frozen rain tells nothing, the haze stays. */
  const showFalling = (): void => {
    const share = state.motion ? quality.get().particles : 0;
    falling.show(weather.mix.rain * share, weather.mix.snow * share);
  };
  loop.addFrame({
    tick: (dt) => {
      if (weather.step(dt)) applyWeather();
      if (falling.falling) fallen += dt;
      return falling.falling;
    },
    shadows: false,
  });
  lights.day.onMix((mix) => {
    applyWeather();
    if (mix.aimed === aimed) return loop.redraw();
    aimed = mix.aimed;
    sunShadows.aim();
    loop.redraw();
  });
  loop.addFrame({ tick: (dt) => lights.day.step(dt), shadows: false });

  // The graphics settings: the renderer and the scene here; the figurines, objects, zones and effects follow the
  // switches `quality` and `motion`, and the fx host reads the settings themselves
  const applySettings = createQualityApplier({ renderer, lights, scene, extraLights: built.extraLights, dpr: () => window.devicePixelRatio, maxAnisotropy });
  let dprNow = window.devicePixelRatio;
  const applyQuality = (s: QualitySettings) => {
    dprNow = window.devicePixelRatio;
    // `s` is in force, the governor's lowering included: the canvas resolution, shadows, particles and decor follow it;
    // the textures and distances keep the choice's detail, so the governor's steps never upload a texture again
    const chosen = quality.chosen();
    applySettings(s, chosen);
    lights.setShading(s.shading === 'simple');
    setReach(chosen);
    // the parts and loops take the new distances on the next frame (markDirty draws it, with one shadow pass)
    detail = detailOf(chosen, maxAnisotropy);
    markDirty();
  };
  const applyLevels = () => {
    levels.forEach((l, i) => (l.group.visible = levelShown(i)));
    // a hidden level is no floor for the camera, a shown one is
    rig.refloor();
    markDirty();
  };
  const applyCutaway = () => {
    built.roof.visible = !state.cutaway;
    markDirty();
  };

  const ui = setupUI(root, {
    coarse,
    title: def.title,
    subtitle: def.subtitle,
    places: built.places,
    levels: levels.map((l) => ({ id: l.def.id, name: l.def.name })),
    views: def.views.map((v) => ({ id: v.id, label: v.label, tip: v.tip })),
    actions: built.actions.map((a) => ({ id: a.id, label: a.label, tip: a.tip })),
    toggles,
    help: [
      ...(levels.length > 1 ? [[t('Ярусы'), t('переключатели ярусов в меню сцены скрывают верхние этажи')] as [string, string]] : []),
      ...(def.help ?? []),
    ],
  }, state, {
    onView: showView,
    onPlace(id) {
      const p = placesById.get(id);
      if (p) focusPlace(p, true);
    },
    onToggle(id, value) {
      // the menu's «Анимация» is the player's own choice of decorative animation: kept like the settings panel's
      if (id === 'motion') quality.set({ decor: value });
      else setToggle(id, value);
      if (id.startsWith('level:') || id === 'cutaway') ui.setView(null);
    },
    onAction: playAction,
    onWheelMode(mode) {
      rig.wheel.setMode(mode);
      saveWheelMode(mode);
      ui.setWheel(mode, rig.wheel.device());
      if (mode !== 'auto') ui.flashHint(WHEEL_HINTS[mode]);
    },
    prefs: kv,
  });
  rig.wheel.setMode(loadWheelMode());
  ui.setWheel(rig.wheel.mode(), rig.wheel.device());
  // Each device's controls are hinted once, the first time it is noticed
  const hinted = new Set<string>();
  rig.wheel.onDevice((d) => {
    ui.setWheel(rig.wheel.mode(), d);
    if (!hinted.has(d)) ui.flashHint(WHEEL_HINTS[d]);
    hinted.add(d);
  });

  function showView(id: string): void {
    const v = views.get(id);
    if (!v) return;
    window.clearTimeout(closeTimer);
    const top = v.level ? levelIndex(v.level) : levels.length - 1;
    if (lead === null) levels.slice(1).forEach((l, i) => setToggle(levelKey(l.def.id), i + 1 <= top));
    if (!v.closed && !state.cutaway && hasCutaway) setToggle('cutaway', true);
    focusPlace(null);
    const pose = v === startView ? rig.fit(toView(v)) : toView(v);
    if (lead !== null) {
      // the same look at the floor chosen
      const lift = levels[topShown()].def.y;
      pose.position.y += lift;
      pose.target.y += lift;
    }
    const duration = rig.flyTo(pose, reducedMotion);
    // Close the walls only once the camera is outside, so it never flies through them
    if (v.closed && hasCutaway) closeTimer = window.setTimeout(() => setToggle('cutaway', false), duration * 1000);
    ui.setView(id);
  }

  function showLevel(id: string): void {
    const i = levelIndex(id);
    if (lead !== null) return lead.go(i);
    levels.slice(1, i + 1).forEach((l) => !state[levelKey(l.def.id)] && setToggle(levelKey(l.def.id), true));
  }

  function showLevelAt(y: number): void {
    if (lead !== null) return lead.go(levelAt(levels, y, built.origin.y));
    for (const l of levels.slice(1)) {
      if (y >= levelFrom(l, built.origin.y) && !state[levelKey(l.def.id)]) setToggle(levelKey(l.def.id), true);
    }
  }

  function playAction(id: string): void {
    const a = actionsById.get(id);
    if (!a) return;
    const f = a.focus;
    if (f && 'place' in f) {
      const p = placesById.get(f.place);
      if (p) focusPlace(p, true);
    } else if (f) {
      focusPlace(null);
      if (hasCutaway && !state.cutaway) setToggle('cutaway', true);
      rig.flyTo({ position: new THREE.Vector3(...f.position), target: new THREE.Vector3(...f.target) }, reducedMotion);
      ui.setView(null);
    }
    if (actionsOver.has(a) || !guarded(a, () => (a.start(), true))) return;
    actionBusy.add(a);
    ui.setActionBusy(a.id, true);
    markDirty();
  }

  function setToggle(id: string, value: boolean): void {
    // From a script (the perf harness): a temporary layer over the graphics settings, never kept; their change
    // listener below sets the switch and tells the listeners
    if (id === 'quality' || id === 'motion') {
      quality.override(id, value);
      if (id === 'motion') showMotion();
      else ui.setToggle(id, state[id]);
      return;
    }
    if (state[id] === value && id !== 'ruler') {
      ui.setToggle(id, value);
      return;
    }
    state[id] = value;
    ui.setToggle(id, value);
    if (id.startsWith('level:')) applyLevels();
    if (id === 'cutaway') applyCutaway();
    if (id === 'ruler') {
      ruler.setActive(value);
      if (value) {
        input.enter(rulerMode);
        ui.flashHint(t('Линейка: щёлкайте по точкам пути, двойной щелчок — конец, Esc — стереть'));
      } else {
        input.leave('ruler');
      }
    }
    toggleListeners.forEach((fn) => fn(id, value));
    markDirty();
  }
  const toggleListeners: Array<(id: string, value: boolean) => void> = [];

  // The menu's «Анимация» shows the choice, marked while the governor holds decor off; `state.motion` is in force
  // (the loops, zones and rigs follow it). A click is then always a real change of the choice
  function showMotion(): void {
    const sw = pageSwitches(quality.chosen(), quality.get());
    ui.setToggle('motion', sw.motionShown);
    ui.setToggleNote('motion', sw.motionLowered ? t('сейчас остановлена: кадры шли медленно') : null);
  }
  quality.onChange((s) => {
    applyQuality(s);
    const sw = pageSwitches(quality.chosen(), s);
    for (const [id, value] of [['quality', sw.quality], ['motion', sw.motion]] as const) {
      if (state[id] === value) continue;
      state[id] = value;
      if (id === 'quality') ui.setToggle(id, value);
      toggleListeners.forEach((fn) => fn(id, value));
    }
    showFalling();
    showMotion();
  });

  // ── Where figurines enter the scene ───────────────────────────────────────
  scene.updateMatrixWorld();
  const standOn = [...levels.map((l) => l.group), built.scenery];
  const spawn = (built.home ?? toView(startView).target).clone();
  spawn.y += 3;
  // a fresh raycaster asks layer 0 alone: a ceiling over the spawn is no floor
  const below = new THREE.Raycaster(spawn, new THREE.Vector3(0, -1, 0)).intersectObjects(standOn, true)
    .find((hit) => !built.skip.includes(hit.object));
  spawn.y = below ? below.point.y : spawn.y - 3;

  let focused: Place | null = null;
  function focusPlace(p: Place | null, fly = false): void {
    if (p) window.clearTimeout(closeTimer);
    focused = p;
    ui.setPlace(p, p ? opts.describe?.(p) : null);
    if (!p) return;
    showLevel(p.level);
    if (hasCutaway && !state.cutaway) setToggle('cutaway', true);
    if (fly) {
      rig.flyTo({ position: p.target.clone().add(p.offset), target: p.target.clone() }, reducedMotion);
      ui.setView(null);
    }
  }

  ui.setView(startView.id);
  applyQuality(quality.get());
  applyLevels();
  applyCutaway();

  // ── Picking: places, surfaces, standable ground ───────────────────────────
  const surfaces = createSurfaces({ camera: rig.camera, canvas: renderer.domElement, standOn, built, pieces });
  const { floorUnder, pickSpot } = surfaces;
  rig.setFloor(floorUnder, standableTop(standOn));
  // What the camera turns about, holds in a pan, zooms and flies to: the first drawn surface under the pointer, as a
  // click on the scene finds it, a shown ceiling included (it may be turned about; it is still no floor). One look
  // per gesture start or wheel burst (camera.ts), never per frame
  rig.setPick(surfacePick(surfaces.raycaster, standOn, () => surfaces.rayLayers(true), surfaces.accept));
  const pick = (clientX: number, clientY: number): Place | null => {
    const ray = surfaces.aim(clientX, clientY);
    const candidates = built.picking.children.filter((c) => {
      const p = placesById.get(c.userData.place);
      return p && placeShown(p);
    });
    const hit = ray.intersectObjects(candidates, false)[0];
    return hit ? placesById.get(hit.object.userData.place) ?? null : null;
  };

  // ── The floors of a raised map ────────────────────────────────────────────
  const ground = { levels: levels.length, top: bounds.max.y };
  const storeys: Storeys = {
    set(over, places, name) {
      if (focused && !places.includes(focused)) focusPlace(null);
      for (const l of levels.splice(ground.levels)) l.group.removeFromParent();
      levels.push(...over);
      for (const l of over) {
        scene.add(l.group);
        state[levelKey(l.def.id)] ??= false;
      }
      standOn.splice(0, standOn.length, ...levels.map((l) => l.group), built.scenery);
      for (const p of built.places) if (!places.includes(p)) for (const m of p.proxies) m.removeFromParent();
      built.places.splice(0, built.places.length, ...places);
      placesById.clear();
      for (const p of places) placesById.set(p.id, p);
      ui.setPlaces(places, levels.map((l, i) => ({ id: l.def.id, name: (i === 0 ? name : l.def.name) || t`Этаж ${i + 1}` })));
      if (veiled) ctx.veilPlaces(veiled);
      const top = over[over.length - 1]?.def.y ?? 0;
      bounds.max.y = ground.top + top;
      sunShadows.raise(top);
      scene.updateMatrixWorld();
      rig.setFloor(floorUnder, standableTop(standOn));
    },
    show(i) {
      levels.slice(ground.levels).forEach((l, k) => (state[levelKey(l.def.id)] = k + ground.levels <= i));
      applyLevels();
      for (const fn of toggleListeners) fn('level:', true);
    },
    lead(by) {
      lead = by;
    },
  };

  // ── Input: one arbiter decides who gets a click, a drag or a key ──────────
  const input = createInput({
    canvas: renderer.domElement,
    showTooltip: ui.showTooltip,
    hideTooltip: ui.hideTooltip,
    blocked: () => document.querySelector('.help-overlay.open, [data-modal]') !== null,
  });
  // An open popover takes Escape before the tool mode and every other binding (input-core.ts, OVER_MODE).
  // A field inside the popover answers its own Escape (pop.ts).
  input.bindKey('Escape', () => ui.shell.pop.escape(), POP_ESCAPE_ORDER);
  input.layer({
    click: (p) => {
      focusPlace(pick(p.x, p.y), true);
      return true;
    },
    hover: (p) => {
      const place = pick(p.x, p.y);
      return place ? { tip: place.name, cursor: 'pointer' } : null;
    },
  }, 0);

  // A double click (or a double tap) on the scene flies close to what is under it. A click on a figurine stays the
  // figurines' own (a second one takes it in hand); the first click of the two still selects an object or a place.
  // Its ray is kept from the first click, which may already have started a flight to a place
  let lastClick: { x: number; y: number; t: number; ray: THREE.Ray; cutaway: boolean } | null = null;
  let detailHinted = false;
  input.layer({
    click: (p) => {
      const prev = lastClick;
      lastClick = null;
      if (prev && isDouble(prev, p)) {
        // A locked camera flies nowhere: the click goes on as an ordinary one, and nothing here changes
        if (rig.isLocked()) return false;
        // The first click may have focused a place, which switches the cutaway on and hides the wall the detail hangs
        // on. The look is taken with the walls as they were aimed at; only when it finds something to fly to is the
        // place let go and that cutaway kept, otherwise the walls go back as they are now
        const now = state.cutaway;
        state.cutaway = prev.cutaway;
        updateWalls();
        const flew = rig.detail(prev.ray, reducedMotion);
        state.cutaway = now;
        if (!flew) {
          updateWalls();
          return false;
        }
        focusPlace(null);
        setToggle('cutaway', prev.cutaway);
        ui.setView(null);
        if (!detailHinted) ui.flashHint(t('Назад к общему плану — клавиша Home или «Общий план» в меню сцены'));
        detailHinted = true;
        return true;
      }
      lastClick = { x: p.x, y: p.y, t: p.t, ray: rig.rayAt(p.x, p.y), cutaway: state.cutaway };
      return false;
    },
  }, DETAIL_ORDER);
  // «Общий план» in one key: the first view of the scene; not from a text field, nor a key a control used itself (the
  // turn bar's first portrait); a focused button does not keep it. Under the GM's lock the camera stays
  bindHome(input, { locked: () => rig.isLocked(), show: () => showView(startView.id) });

  // ── Frame hooks ───────────────────────────────────────────────────────────
  const addFrame = loop.addFrame;

  // ── Ceilings seen from below (b.ceiling): a fade is a redraw, they cast no shadow ──
  if (built.ceilings.length) {
    addFrame(attachCeilings(built.ceilings, {
      camera: () => rig.camera.position,
      looksUpUnder: (top, minDeg) => rig.looksUpUnder(top, minDeg),
      reducedMotion,
    }));
  }

  // ── Ruler for movement: a path of clicked points ──────────────────────────
  const ruler = createRuler({
    canvas: renderer.domElement,
    rig,
    labelLayer: ui.labelLayer,
    pick: pickSpot,
  });
  scene.add(ruler.group);
  const rulerMode: InputMode = {
    id: 'ruler',
    bodyClass: 'measuring',
    click: (p) => ruler.click(p.x, p.y),
    hover: () => ({ tip: ruler.hint(), cursor: 'crosshair' }),
    // Escape with nothing measured comes back unused, and the arbiter ends the mode
    key: (k) => ruler.key(k.code),
    exit: (why) => {
      if (why !== 'leave') setToggle('ruler', false);
    },
  };
  addFrame({ tick: () => ruler.step(), place: (w, h) => ruler.place(w, h), shadows: false });
  input.bindKey('KeyR', (k) => {
    if (k.repeat) return false;
    setToggle('ruler', !state.ruler);
    return true;
  });

  // ── Resize ────────────────────────────────────────────────────────────────
  const resize = () => {
    const w = root.clientWidth;
    const h = root.clientHeight;
    // the browser's zoom or another monitor: another number of pixels to a CSS pixel
    if (window.devicePixelRatio !== dprNow) applyQuality(quality.get());
    renderer.setSize(w, h, false);
    rig.resize(w, h);
    loop.redraw();
  };
  new ResizeObserver(resize).observe(root);
  resize();
  watchDpr(resize);
  rig.flyTo(rig.fit(toView(startView)), true);

  // the loop stops at once; when the browser gives the context back the page loads again (the table is on the server)
  watchContextLoss(renderer.domElement, {
    stop: () => renderer.setAnimationLoop(null),
    lost: () => showFatal(root, t('Графика остановлена'), t('Браузер сбросил 3D-контекст (обычно из-за нехватки видеопамяти). Страница обновится сама, когда браузер вернёт графику, или обновите её вручную. Она начнёт с «Низкого» качества.')),
    reload: () => location.reload(),
    kv,
    after: (fn, ms) => {
      const timer = window.setTimeout(fn, ms);
      return () => window.clearTimeout(timer);
    },
  });

  // ── Loop ─────────────────────────────────────────────────────────────────
  const timer = new THREE.Timer();
  timer.connect(document);
  const tmp = new THREE.Vector3();
  const toLabel = new THREE.Vector3();
  const camDir = new THREE.Vector3();

  /** True when a wall was shown or hidden: the shadow map then needs a pass. */
  const updateWalls = (): boolean => {
    let changed = false;
    for (const w of built.walls) {
      const outside = tmp.copy(rig.camera.position).sub(w.point).dot(w.outward) > 0;
      const visible = !state.cutaway || !outside;
      if (w.upper.visible !== visible) changed = true;
      w.upper.visible = visible;
    }
    return changed;
  };

  const updateLabels = () => {
    const show = state.labels && (state.cutaway || !hasCutaway);
    const width = root.clientWidth;
    const height = root.clientHeight;
    rig.camera.getWorldDirection(camDir);
    for (const p of built.places) {
      const l = ui.labels.get(p.id);
      if (!l) continue;
      if (!show || !placeShown(p)) {
        l.classList.add('hidden');
        continue;
      }
      tmp.copy(p.target);
      tmp.y += 0.35;
      const behind = toLabel.copy(tmp).sub(rig.camera.position).dot(camDir) < 0;
      tmp.project(rig.camera);
      const dist = rig.camera.position.distanceTo(p.target);
      if (behind || Math.abs(tmp.x) > 1.05 || Math.abs(tmp.y) > 1.05 || dist > 110) {
        l.classList.add('hidden');
        continue;
      }
      l.classList.remove('hidden');
      const x = (tmp.x * 0.5 + 0.5) * width;
      const y = (-tmp.y * 0.5 + 0.5) * height;
      l.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  };

  // The probe starts once the page has started and the table has applied its first snapshot (ctx.holdProbe). A debug
  // page keeps its settings for measurements and screenshots: there `__quality.probe()` runs it
  let started = false;
  const probeGate = createProbeGate(() => {
    started = true;
    // after a loss the page stays on «Низкое»: the probe would climb back to what the card could not hold
    if (!debug && !afterLoss) probe.start(PROBE_DELAY_MS);
  });

  // The frame-time governor (settings/governor.ts): told of every animation frame and whether it was drawn, it lowers
  // the settings in force under the choice on sustained slow frames. It never asks for a frame. A debug page keeps its
  // settings for measurements and screenshots, as with the probe: there `__quality.governor.on(true)` turns it on
  let governing = !debug;
  const governor = governQuality(quality, { started: () => started, probing: () => probe.running(), allowed: () => governing });

  let lostFrames = 0;
  renderer.setAnimationLoop((time) => {
    timer.update(time);
    // behind the loading screen every frame is drawn: textures go up and shaders compile before the player looks
    if (!loadingScreen.closed()) {
      loading.frame(time);
      loop.redraw();
    }
    // the calls of the scene and the table are guarded in the loop; an error that comes this far is the engine's own
    try {
      governor.frame(time, loop.frame(Math.min(timer.getDelta(), 0.1), time));
      lostFrames = 0;
    } catch (err) {
      lostFrames++;
      if (lostFrames <= LOST_FRAMES) console.error('frame', err);
      if (lostFrames === LOST_FRAMES) note(t('Картинка остановилась из-за ошибки. Обновите страницу.'));
    }
  });

  const ctx: AppContext = {
    root, def, scene, renderer, m, built, rig, ui, state,
    markDirty,
    markShadows: loop.markShadows,
    redraw: loop.redraw,
    place: (id) => placesById.get(id),
    setTime(time, smooth) {
      lights.day.set(time, smooth && !reducedMotion ? TIME_S : 0);
      loop.redraw();
    },
    setWeather(next, smooth) {
      if (weather.set(next, smooth && !reducedMotion ? WEATHER_S : 0)) applyWeather();
    },
    veilPlaces(fn) {
      veiled = fn;
      ui.hidePlaces(fn === null ? null : (id) => {
        const p = placesById.get(id);
        return p !== undefined && fn(p);
      });
      loop.redraw();
    },
    focusPlace,
    refreshCaption: () => ui.setPlace(focused, focused ? opts.describe?.(focused) : null),
    setToggle,
    showLevel,
    shownAt,
    covered: (p) => lead?.covered(p) === true,
    floorEnd: (p, dx, dz, far) => lead?.floorEnd(p, dx, dz, far) ?? Infinity,
    storeys,
    footing: surfaces.footing,
    playAction,
    pickPoint: surfaces.pickPoint,
    pickSpot,
    depthAt: surfaces.depthAt,
    addScreens: surfaces.addScreens,
    setWalk: surfaces.setWalk,
    onToggle: (fn) => {
      toggleListeners.push(fn);
      return () => {
        const i = toggleListeners.indexOf(fn);
        if (i >= 0) toggleListeners.splice(i, 1);
      };
    },
    input,
    addFrame,
    pickGround: surfaces.pickGround,
    groundBelow: surfaces.groundBelow,
    spawnPoint: () => spawn.clone(),
    showLevelAt,
    device: { coarse, reducedMotion, weak: weakDevice, software: softwareDevice, renderer: gl.renderer },
    lights,
    quality,
    holdProbe: () => {
      const probeRelease = probeGate.hold();
      const screenRelease = loadingScreen.closed() ? null : loading.hold('table');
      return () => {
        probeRelease();
        screenRelease?.();
      };
    },
    probing: () => probe.running(),
    pauseProbe: () => {
      const was = probe.running();
      if (was) probe.stop();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        if (was) probe.start(PROBE_AGAIN_MS);
      };
    },
    pieces,
    parts,
    pickFace: surfaces.pickFace,
    loading: { waitForPlayer: (on) => loading.pause(on) },
    broke,
    diagnose: () => openDiag(ctx),
  };
  // `?diag` in the address opens the measurement at once, on any page
  if (new URLSearchParams(location.search).has('diag')) openDiag(ctx);

  // The start preset: a short frame-time probe on the loaded scene, in the visible tab, in automatic mode only
  const probe = createProbe({
    visible: () => document.visibilityState === 'visible',
    onVisibility(fn) {
      document.addEventListener('visibilitychange', fn);
      return () => document.removeEventListener('visibilitychange', fn);
    },
    addFrame,
    now: () => performance.now(),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (h) => window.clearTimeout(h as number),
    // the display's refresh, learnt by the governor from the frames this page did not draw (settings/refresh.ts)
    period: () => governor.period(),
  }, quality);

  if (debug) {
    Object.assign(window, {
      __scene: { renderer, scene, rig, built, ctx, shadows: sunShadows, broken },
      __quality: {
        get: () => quality.get(),
        chosen: () => quality.chosen(),
        lowered: () => quality.lowered(),
        info: () => quality.info(),
        choose: quality.choose,
        set: quality.set,
        auto: quality.auto,
        probe: (delayMs = 0) => probe.start(delayMs),
        probing: () => probe.running(),
        open: () => openQualitySettings(ctx),
        /** false: a shadow pass on every drawn frame, as before the cache (before/after measurements). */
        shadowCache: (on: boolean) => loop.setShadowCache(on),
        governor: {
          /** On or off on this debug page (off by default here; the player's switch is `quality.setGovernor`). */
          on: (v: boolean) => {
            governing = v;
          },
          level: () => governor.level(),
          /** Feeds one animation frame by hand (a hidden pane has none): its timestamp and whether it was drawn. */
          frame: (time: number, drawn: boolean) => governor.frame(time, drawn),
        },
      },
    });
    Object.assign(window, {
      __parts: {
        list: () => parts.list(),
        shown: () => parts.shownIds(),
        members: (id: string) => parts.members(id),
        /** Decides the parts for the camera as it is now (a hidden page draws no frame). */
        update: updateParts,
        detail: () => ({ ...detail }),
        decor: () => decorPlaces.map((p) => decorMode(p, rig.camera.getWorldPosition(camWorld), parts, detail.scale)),
      },
    });
    installPerf(ctx);
    // the hit audit of the HUD and rectangles for an acceptance record, on both pages
    installShellDebug(ui.hud);
  }

  opts.extend?.(ctx);

  // Every material of the scene compiles while the screen is up, not on the first look at it
  loading.onLoaded(() => (typeof renderer.compileAsync === 'function' ? renderer.compileAsync(scene, rig.camera) : undefined));
  probeBusy = () => probe.running();
  // First frame is up: the build's gate opens. A debug page keeps its quick start for measurements and screenshots
  uiUp = ui;
  if (loaded) ui.ready();
  showNotes();
  setTimeout(debug ? loadingScreen.close : releaseBuild, 60);
  probeGate.ready();
}

/**
 * At the lowest detail the fog's far end is this share of the scenery's reach: the fog is a depth along the view, so the
 * edges of the screen reach a little farther than its middle, and a cell must be lost in the fog before it goes.
 */
const FOG_REACH = 0.9;
/** The fog's near end there: this share of its far end, so what stands well inside the reach stays clear. */
const FOG_NEAR = 0.6;

/** After a measurement that paused the probe, the scene settles again before the probe measures it. */
const PROBE_AGAIN_MS = 800;

/** After the gate opens, the scene settles (shader compiles, texture and model uploads) before the probe measures it. */
const PROBE_DELAY_MS = 1500;

/** The rain and the snow by the time of day, as the screen shows them. */
const DROPS: Record<LightPreset, [number, number, number]> = { day: [0.88, 0.92, 0.95], dusk: [0.8, 0.72, 0.72], night: [0.56, 0.62, 0.73] };

/** What is built (levels, scenery, roof), inside the scene's declared bounds when it has them: where shadows fall. */
function builtBounds(built: BuiltScene, def: SceneDef): THREE.Box3 {
  const box = new THREE.Box3();
  for (const l of built.levels) box.expandByObject(l.group);
  box.expandByObject(built.scenery);
  box.expandByObject(built.roof);
  if (def.bounds) {
    const declared = new THREE.Box3(new THREE.Vector3(...def.bounds.min), new THREE.Vector3(...def.bounds.max));
    if (box.isEmpty()) return declared;
    box.intersect(declared);
  }
  if (box.isEmpty()) box.setFromCenterAndSize(built.origin, new THREE.Vector3(60, 20, 60));
  return box;
}
