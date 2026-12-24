// The 2D client's app: the map picture on canvas layers, the camera from above (pan, wheel, pinch, Home — the whole
// map), frames on demand, the screen's regions and panels of the shell, the loading screen. It is the TableHost of a
// 2D page (engine/table/host.ts): the table and its panels mount on it as on the 3D app.

import '../engine/style.css';
import '../engine/shell/shell.css';
import './app.css';
import { bindHome } from '../engine/home-key.ts';
import { watchDpr } from '../engine/dpr.ts';
import type { InputMode } from '../engine/input-core.ts';
import { createFloors, type Floor, type Floors } from '../engine/floors/core.ts';
import { mountFloorSwitcher, type FloorSwitcher } from '../engine/floors/switcher.ts';
import { createInput, type Input } from '../engine/input.ts';
import { createLoadingCore } from '../engine/loading/core.ts';
import { mountLoadingScreen } from '../engine/loading/screen.ts';
import { listenLoads, trackLoad } from '../engine/loading/track.ts';
import { installShellDebug } from '../engine/shell/debug.ts';
import { POP_ESCAPE_ORDER } from '../engine/shell/pop.ts';
import type { KeyValue } from '../engine/shell/prefs.ts';
import type { TableHost, TableStage } from '../engine/table/host.ts';
import { setupUI, showFatal, type ButtonDef, type UI, type UiPlace } from '../engine/ui.ts';
import type { Map2d, MapPlace, ScenePage } from '../shared/map2d.ts';
import type { Vec3 } from '../shared/model.ts';
import { drawGrid } from './grid.ts';
import { CLOSE_PX, createRulerPath, drawRuler, rulerLines, rulerPoint } from './ruler.ts';
import { blend, clampView, createFitRoom, fitView, lookAt, panBy, toMap, toScreen, viewOnScreenChange, wheelFactor, zoomAt, type Size, type View } from './view.ts';
import type { ScreenView2d } from './fx/screen/types.ts';
import { t } from '../shared/i18n.ts';

/** The canvas layers from the bottom up. */
export const LAYERS = ['map', 'grid', 'under', 'tokens', 'over', 'fog', 'tools'] as const;
export type LayerName = (typeof LAYERS)[number];

/** What a drawing gets each frame it is asked for. */
export interface DrawFrame {
  view: View;
  /** CSS pixels. */
  screen: Size;
  /** Device pixels per CSS pixel. */
  dpr: number;
  /** The view is being moved: what is dear to draw well may be drawn cheaply, a still frame follows. */
  moving: boolean;
  /** The map's size, metres. */
  map: Size;
  /** A map point (metres) on the screen (CSS pixels). */
  toScreen(x: number, z: number): [number, number];
}
/** Draws into a layer's context; the transform is CSS pixels (dpr applied). */
export type Draw = (g: CanvasRenderingContext2D, f: DrawFrame) => void;

/** A hook asked every frame while it says true: animations, glides. `dt` seconds, `time` ms. */
export type Tick = (dt: number, time: number) => boolean;

export interface App2dOptions {
  /** Extra switches of the scene menu. */
  toggles?: Array<ButtonDef & { on?: boolean }>;
  extend?(ctx: App2d): void;
}

export interface App2d extends TableHost {
  ui: UI;
  input: Input;
  map: Map2d;
  /** The map's size, metres. */
  size: Size;
  /** The picture of the floor looked at, once it has loaded. */
  readonly image: HTMLImageElement;
  /** The floors of the map the viewer knows of and the one on the screen: what stands on another is not drawn. */
  floors: Floors;
  floorButtons: FloorSwitcher;
  view(): View;
  /** A new view, limits applied; `glide`: over a short time. */
  setView(v: View, glide?: boolean): void;
  /** The whole map (Home, «Вся карта»), beside the docked panel when one is open. */
  fit(glide?: boolean): void;
  /** The view to a map point, keeping the scale unless it is far out. */
  lookAt(x: number, z: number, glide?: boolean): void;
  screen(): Size;
  /** The part of the screen nothing covers: between the top row, the bottom panel and the docked panel. CSS pixels. */
  room(): { x: number; y: number; w: number; h: number };
  toScreen(x: number, z: number): [number, number];
  toMap(px: number, py: number): [number, number];
  /** A drawing on a layer, in order (lower first); returns its removal. */
  addDraw(layer: LayerName, draw: Draw, order?: number): () => void;
  /** The layer drawn again on the next frame; no name: every layer. */
  markDirty(layer?: LayerName): void;
  addFrame(tick: Tick): () => void;
  /** After each change of the view or of the screen. */
  onView(fn: () => void): () => void;
  /** The players' camera held by the GM: no pan or zoom by hand. */
  setLocked(on: boolean): void;
  /**
   * The table's switch «Сетка» (`Settings.grid`, the GM's for everyone): the grid is drawn while it is on and the map
   * shows one (`map.grid.show`).
   */
  setGrid(on: boolean): void;
  /** While the GM sets the map up, its grid and the labels of its places are not drawn: the draft stands in for them, and «Глазами игрока» waits. */
  setEditing(on: boolean): void;
  editing(): boolean;
  locked(): boolean;
  place(id: string): MapPlace | undefined;
  focusPlace(p: MapPlace | null): void;
  /** Labels of the places this says hide (the fog over them, on a player's screen); null shows them all. `floor`: by its id, null the map itself. */
  veilPlaces(fn: ((at: readonly [number, number], floor: string | null) => boolean) | null): void;
  /** The discs of the figurines, metres: a place's label steps aside for one that stands on it, or it would take its clicks. */
  coverPlaces(discs: ReadonlyArray<{ x: number; z: number; r: number }>): void;
  loading: { waitForPlayer(on: boolean): void };
  device: { coarse: boolean; reducedMotion: boolean };
  /** World-anchored text below fog; presentation above fog. The shell is outside both. */
  fx: { labels: HTMLElement; screen: HTMLElement; applyView(view: ScreenView2d): void };
}

/** The top row of the screen (the scene button, the round bar), CSS pixels: «Вся карта» leaves it free. */
const TOP_ROW_PX = 56;
/** The bottom panel at its usual height, CSS pixels: «Вся карта» leaves it free. */
const BOTTOM_PANEL_PX = 92;
/** The view glides this long to a place or a figurine, ms. */
/** The view rests this long after its last move: then one frame is drawn well. */
const REST_MS = 160;
const GLIDE_MS = 380;
/** A place or a figurine is looked at no farther out than this share of the closest look past the whole map. */
const LOOK_SCALE = 2.4;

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

const BASE_HELP: Array<[string, string]> = [
  [t('Сдвиг карты'), t('тяните мышью за пустое место карты')],
  [t('Приближение'), t('колесо мыши или два пальца на тачпаде')],
  [t('Вся карта'), t('клавиша Home или «Вся карта» в меню сцены')],
  [t('Места'), t('кнопка с названием сцены слева вверху: щёлкните по месту — карта покажет его')],
  [t('Линейка'), t('«Инструменты» на нижней панели или клавиша R')],
];
/** The same for a screen worked with fingers. */
const TOUCH_HELP: Array<[string, string]> = [
  [t('Сдвиг карты'), t('ведите одним пальцем по пустому месту карты')],
  [t('Приближение'), t('разведите или сведите два пальца')],
  [t('Вся карта'), t('«Вся карта» в меню сцены')],
  [t('Места'), t('кнопка с названием сцены слева вверху: коснитесь места — карта покажет его')],
  [t('Линейка'), t('«Инструменты» на нижней панели')],
];

const uiPlace = (p: MapPlace, floor: string | null = null): UiPlace => ({ id: p.id, name: p.name, note: p.note, level: floor ?? '', gm: p.gm === true });

export function startApp2d(scene: ScenePage, opts: App2dOptions): void {
  const root = document.getElementById('app') as HTMLElement;
  const debug = new URLSearchParams(location.search).has('debug');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const { map, size } = scene;
  document.title = scene.meta.title;

  // ── The loading screen: up until the picture, the table's first snapshot and calm frames ──
  const loading = createLoadingCore({ now: () => performance.now(), visible: () => document.visibilityState === 'visible' });
  const releaseBuild = loading.hold('build');
  const stopListening = listenLoads((p) => void loading.track(p));
  let loaded = false;
  let uiUp: UI | null = null;
  const loadingScreen = mountLoadingScreen(loading, () => {
    stopListening();
    loaded = true;
    uiUp?.ready();
  });

  // ── Canvas layers ─────────────────────────────────────────────────────────
  const stack = document.createElement('div');
  stack.className = 'map2d';
  // Keep the map's internal layer indices below the separate HUD stacking context.
  stack.style.zIndex = '0';
  root.appendChild(stack);
  const layers = new Map<LayerName, { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; draws: Array<{ draw: Draw; order: number }> }>();
  for (const name of LAYERS) {
    const canvas = document.createElement('canvas');
    canvas.className = `map2d-${name}`;
    canvas.style.zIndex = String(LAYERS.indexOf(name) * 10);
    const g = canvas.getContext('2d');
    if (!g) {
      showFatal(root, t('Не удалось открыть карту'), t('Браузер не дал рисовать на странице. Обновите её или попробуйте свежую версию Chrome, Firefox, Edge или Safari.'));
      return;
    }
    stack.appendChild(canvas);
    layers.set(name, { canvas, g, draws: [] });
  }
  const top = layers.get('tools')!.canvas;
  const fxLabels = document.createElement('div');
  fxLabels.className = 'map2d-fx-labels';
  fxLabels.style.zIndex = '45';
  const fxScreen = document.createElement('div');
  fxScreen.className = 'map2d-fx-screen';
  fxScreen.style.zIndex = '55';
  stack.append(fxLabels, fxScreen);
  top.tabIndex = -1;

  const floors = createFloors({ places: map.places, image: scene.image }, map.ground);
  const image = new Image();
  image.decoding = 'async';
  image.src = scene.image;
  /** The pictures of the floors, each from the moment it is looked at; the map itself at once. */
  const pictures = new Map([[scene.image, image]]);
  const pictureNow = (): HTMLImageElement => {
    const { image: src } = floors.now();
    let img = pictures.get(src);
    if (img === undefined) {
      img = new Image();
      img.decoding = 'async';
      img.addEventListener('load', () => markDirty(), { once: true });
      img.addEventListener('error', () => {
        // asked for again the next time the floor is looked at
        pictures.delete(src);
        ui.flashHint(t('Картинка этажа не загрузилась'));
      }, { once: true });
      img.src = src;
      pictures.set(src, img);
    }
    return img;
  };
  const pictureIn = (): void => markDirty('map');
  void trackLoad(image.decode().then(pictureIn, () => new Promise<void>((done) => {
    // a decode a browser refuses (a background tab, an old engine) may still end in a loaded picture
    const failed = (): void => {
      console.warn('map picture did not load', scene.image);
      ui.flashHint(t('Картинка карты не загрузилась — обновите страницу'));
      done();
    };
    if (image.complete && image.naturalWidth > 0) {
      pictureIn();
      return done();
    }
    // complete without a size: its error has fired already (Firefox, Safari), no event will come
    if (image.complete) return failed();
    image.addEventListener('load', () => {
      pictureIn();
      done();
    }, { once: true });
    image.addEventListener('error', failed, { once: true });
  })));

  // ── The view ──────────────────────────────────────────────────────────────
  let screen: Size = { w: Math.max(1, root.clientWidth), h: Math.max(1, root.clientHeight) };
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  /** Of the docked panel on the right: the sheet, the GM's console. */
  let dockWidth = (): number => 0;
  const fitRoom = createFitRoom({ top: TOP_ROW_PX, bottom: BOTTOM_PANEL_PX, dock: () => dockWidth(), width: () => screen.w });
  let view: View = fitView(size, screen, fitRoom.fit());
  /** The view is the whole map, until a hand moves it: a resize or a turned phone fits it again, a panel over the map never does. */
  let whole = true;
  let glide: { from: View; to: View; t0: number } | null = null;
  let locked = false;
  const viewListeners: Array<() => void> = [];
  const dirty = new Set<LayerName>(LAYERS);
  const ticks: Tick[] = [];

  const rect = (): DOMRect => root.getBoundingClientRect();
  const resize = (): void => {
    const now = { w: Math.max(1, root.clientWidth), h: Math.max(1, root.clientHeight) };
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const [w, h] = [Math.round(now.w * ratio), Math.round(now.h * ratio)];
    // a size set anew wipes a canvas, even when it is the same one
    if (now.w === screen.w && now.h === screen.h && ratio === dpr && top.width === w && top.height === h) return;
    screen = now;
    dpr = ratio;
    for (const { canvas } of layers.values()) {
      canvas.width = w;
      canvas.height = h;
    }
    fitRoom.resized();
    view = viewOnScreenChange(view, whole, glide !== null, size, screen, whole ? fitRoom.fit() : fitRoom.limits());
    // a glide on its way to the whole map ends at the whole map of the new size
    if (glide && whole) glide.to = clampView(fitView(size, screen, fitRoom.fit()), screen, size, fitRoom.limits());
    markDirty();
    for (const fn of viewListeners) fn();
    // in this very frame: until the next one the wiped canvases would show as a flash of nothing
    drawDirty();
  };

  /** The view moved a moment ago: the map and the discs are drawn the cheap way until it rests. */
  let moving = false;
  let resting: ReturnType<typeof setTimeout> | undefined;
  const stir = (): void => {
    moving = true;
    clearTimeout(resting);
    resting = setTimeout(() => {
      moving = false;
      markDirty('map');
      markDirty('tokens');
    }, REST_MS);
  };

  const setView = (v: View, smooth = false): void => {
    const next = clampView(v, screen, size, fitRoom.limits());
    if (smooth && !reducedMotion) {
      glide = { from: view, to: next, t0: performance.now() };
      request();
      return;
    }
    glide = null;
    view = next;
    stir();
    markDirty();
    for (const fn of viewListeners) fn();
  };
  const fit = (smooth = false): void => {
    fitRoom.ask();
    setView(fitView(size, screen, fitRoom.fit()), smooth);
    whole = true;
  };
  const look = (x: number, z: number, smooth = true): void => {
    const near = Math.max(view.scale, fitView(size, screen, fitRoom.fit()).scale * LOOK_SCALE);
    setView(lookAt(screen, size, x, z, near), smooth);
    whole = false;
  };
  /** A move by hand: the view stops being «the whole map». */
  const moveBy = (v: View): void => {
    whole = false;
    setView(v);
  };

  // ── Frames on demand ──────────────────────────────────────────────────────
  let raf = 0;
  let last = 0;
  function request(): void {
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function markDirty(layer?: LayerName): void {
    if (layer) dirty.add(layer);
    else for (const l of LAYERS) dirty.add(l);
    request();
  }
  const drawFrame = (): DrawFrame => ({ view, screen, dpr, moving, map: size, toScreen: (x, z) => toScreen(view, screen, x, z) });
  /** Draws the layers marked; true when a drawing marked one more. */
  function drawDirty(): boolean {
    if (dirty.size === 0) return false;
    const f = drawFrame();
    // a drawing may mark a layer for the next frame (the speed ring follows the figurines): taken apart first
    const due = LAYERS.filter((l) => dirty.has(l));
    dirty.clear();
    for (const name of due) {
      const { canvas, g, draws } = layers.get(name)!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      for (const d of draws) {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.save();
        try {
          d.draw(g, f);
        } catch (e) {
          console.error('draw', name, e);
        }
        g.restore();
      }
    }
    return dirty.size > 0;
  }
  function frame(time: number): void {
    raf = 0;
    const dt = last ? Math.min(0.1, (time - last) / 1000) : 0;
    last = time;
    let again = false;
    if (glide) {
      const k = (time - glide.t0) / GLIDE_MS;
      const ease = k >= 1 ? 1 : 1 - (1 - k) ** 3;
      view = blend(glide.from, glide.to, ease);
      stir();
      if (k >= 1) glide = null;
      else again = true;
      dirty.clear();
      for (const l of LAYERS) dirty.add(l);
      for (const fn of viewListeners) fn();
    }
    for (const t of [...ticks]) if (t(dt, time)) again = true;
    input.frame();
    if (drawDirty()) again = true;
    // behind the loading screen frames go on: the screen measures their calm before it goes
    if (!loadingScreen.closed()) {
      loading.frame(time);
      again = true;
    }
    if (again) request();
    else last = 0;
  }
  const addDraw = (layer: LayerName, draw: Draw, order = 0): (() => void) => {
    const list = layers.get(layer)!.draws;
    const entry = { draw, order };
    list.push(entry);
    list.sort((a, b) => a.order - b.order);
    markDirty(layer);
    return () => {
      const i = list.indexOf(entry);
      if (i >= 0) list.splice(i, 1);
      markDirty(layer);
    };
  };
  const addFrame = (tick: Tick): (() => void) => {
    ticks.push(tick);
    request();
    return () => {
      const i = ticks.indexOf(tick);
      if (i >= 0) ticks.splice(i, 1);
    };
  };

  /** The GM's settings of the map are open: the grid and the labels are theirs to draw. */
  let editing = false;

  // ── The map and its grid ──────────────────────────────────────────────────
  addDraw('map', (g, f) => {
    g.fillStyle = '#15191a';
    g.fillRect(0, 0, f.screen.w, f.screen.h);
    const [x0, y0] = f.toScreen(0, 0);
    const picture = pictureNow();
    if (!picture.complete || picture.naturalWidth === 0) {
      g.fillStyle = '#23292b';
      g.fillRect(x0, y0, size.w * f.view.scale, size.h * f.view.scale);
      return;
    }
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = f.moving ? 'low' : 'high';
    g.drawImage(picture, x0, y0, size.w * f.view.scale, size.h * f.view.scale);
  });
  addDraw('grid', (g, f) => {
    if (state.grid && !editing) drawGrid(g, f, map.grid, size);
  });

  // ── Switches ──────────────────────────────────────────────────────────────
  const toggles: ButtonDef[] = [];
  const state: Record<string, boolean> = { ruler: false, grid: map.grid.show };
  if (map.places.length) toggles.push({ id: 'labels', label: t('Подписи'), tip: t('Названия мест поверх карты') });
  state.labels = true;
  for (const t of opts.toggles ?? []) {
    toggles.push({ id: t.id, label: t.label, tip: t.tip });
    state[t.id] = t.on ?? true;
  }
  const toggleListeners: Array<(id: string, value: boolean) => void> = [];
  function setToggle(id: string, value: boolean): void {
    if (state[id] === value && id !== 'ruler') {
      ui.setToggle(id, value);
      return;
    }
    state[id] = value;
    ui.setToggle(id, value);
    if (id === 'ruler') {
      ruler.clear();
      markDirty('tools');
      if (value) {
        input.enter(rulerMode);
        ui.flashHint(coarse
          ? t('Линейка: касайтесь точек пути; второе касание последней — конец')
          : t('Линейка: щёлкайте по точкам пути, двойной щелчок — конец, Alt — не по клеткам, Esc — стереть'));
      } else {
        input.leave('ruler');
      }
    }
    if (id === 'labels') placeLabels();
    for (const fn of toggleListeners) fn(id, value);
    request();
  }

  // ── The screen's regions and panels ───────────────────────────────────────
  /** The places of every floor, each with its own. */
  const placesById = new Map<string, { place: MapPlace; floor: Floor }>();
  const readPlaces = (): void => {
    placesById.clear();
    for (const floor of floors.list()) for (const place of floor.places) placesById.set(place.id, { place, floor });
  };
  readPlaces();
  let focused: MapPlace | null = null;
  let placeVeiled: ((at: readonly [number, number], floor: string | null) => boolean) | null = null;
  const ui = setupUI(root, {
    title: scene.meta.title,
    subtitle: scene.meta.subtitle,
    places: map.places.map((p) => uiPlace(p)),
    levels: [],
    views: [{ id: 'all', label: t('Вся карта'), tip: t('Вся карта на экране (клавиша Home)') }],
    actions: [],
    toggles,
    help: [],
    baseHelp: coarse ? TOUCH_HELP : BASE_HELP,
    helpTitle: t('Как смотреть карту'),
  }, state, {
    onView: () => {
      focusPlace(null);
      fit(true);
    },
    onPlace(id) {
      const p = placesById.get(id)?.place;
      if (p) focusPlace(p, true);
    },
    onToggle: setToggle,
    onAction: () => {},
    prefs: kv,
  });
  function focusPlace(p: MapPlace | null, move = false): void {
    const on = p ? placesById.get(p.id)?.floor : undefined;
    if (on && move && !locked) floors.show(floors.list().indexOf(on));
    focused = p;
    ui.setPlace(p ? uiPlace(p) : null);
    if (p && move && !locked) look(p.at[0], p.at[1]);
  }
  /** Half the width and the height of a place's label, CSS pixels: its text and its font never change. */
  const labelHalf = new Map<string, number>();
  const LABEL_HALF_H = 11;
  let discs: ReadonlyArray<{ x: number; z: number; r: number }> = [];
  const covered = (id: string, l: HTMLElement, x: number, y: number): boolean => {
    if (discs.length === 0) return false;
    let half = labelHalf.get(id) ?? 0;
    if (half === 0) labelHalf.set(id, half = l.offsetWidth / 2);
    return discs.some((d) => {
      const [dx, dy] = toScreen(view, screen, d.x, d.z);
      return Math.hypot(Math.max(0, Math.abs(dx - x) - half), Math.max(0, Math.abs(dy - y) - LABEL_HALF_H)) < d.r * view.scale;
    });
  };
  function placeLabels(): void {
    for (const { place: p, floor } of placesById.values()) {
      const l = ui.labels.get(p.id);
      if (!l) continue;
      if (floor !== floors.now()) {
        l.classList.add('hidden');
        continue;
      }
      const [x, y] = toScreen(view, screen, p.at[0], p.at[1]);
      const off = x < -40 || y < -20 || x > screen.w + 40 || y > screen.h + 40;
      l.classList.toggle('hidden', !state.labels || editing || off || placeVeiled?.(p.at, floor.id) === true || covered(p.id, l, x, y));
      if (!off) l.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }
  viewListeners.push(placeLabels);

  // ── Input: one arbiter decides who gets a click, a drag or a key; the rest moves the map ──
  const input = createInput({
    canvas: top,
    showTooltip: ui.showTooltip,
    hideTooltip: ui.hideTooltip,
    blocked: () => document.querySelector('.help-overlay.open, [data-modal]') !== null,
  });
  input.bindKey('Escape', () => ui.shell.pop.escape(), POP_ESCAPE_ORDER);
  input.layer({
    click: () => {
      if (focused) focusPlace(null);
      return false;
    },
  }, 0);
  bindHome(input, { locked: () => locked, show: () => fit(true) });

  // ── The floors of the map ─────────────────────────────────────────────────
  const floorButtons = mountFloorSwitcher(ui.hud, floors, input, { held: () => locked || input.dragging() });
  const hidePlaces = (): void => {
    const fn = placeVeiled;
    ui.hidePlaces(fn === null ? null : (id) => {
      const p = placesById.get(id);
      return fn(p?.place.at ?? [0, 0], p?.floor.id ?? null);
    });
  };
  let known = floors.list();
  floors.onChange(() => {
    if (focused) focusPlace(null);
    if (known !== floors.list()) {
      known = floors.list();
      readPlaces();
      labelHalf.clear();
      ui.setPlaces([...placesById.values()].map(({ place, floor }) => uiPlace(place, floor.id)), known.map((f, i) => ({ id: f.id ?? '', name: f.name || t`Этаж ${i + 1}` })));
      hidePlaces();
    }
    if (ruler.points().length > 0) ruler.clear();
    placeLabels();
    markDirty();
  });

  // ── The ruler: a path of clicked points (ruler.ts) ────────────────────────
  const ruler = createRulerPath();
  const rulerLabel = document.createElement('div');
  rulerLabel.className = 'ruler-label path hidden';
  ui.labelLayer.appendChild(rulerLabel);
  const rulerAt = (px: number, py: number, alt: boolean) => {
    const [x, z] = toMap(view, screen, px, py);
    return rulerPoint(x, z, map.grid, size.w, size.h, alt);
  };
  const rulerMode: InputMode = {
    id: 'ruler',
    bodyClass: 'measuring',
    click(p) {
      const pts = ruler.points();
      const last = pts[pts.length - 1];
      const near = last !== undefined && (() => {
        const [lx, ly] = toScreen(view, screen, last[0], last[1]);
        return Math.hypot(p.x - lx, p.y - ly) < CLOSE_PX;
      })();
      ruler.click(rulerAt(p.x, p.y, p.alt), near);
      markDirty('tools');
      return true;
    },
    hover(p) {
      ruler.hover(rulerAt(p.x, p.y, p.alt));
      markDirty('tools');
      return { tip: ruler.hint(), cursor: 'crosshair' };
    },
    // Escape with nothing measured comes back unused, and the arbiter ends the mode
    key(k) {
      const used = k.code === 'Escape' ? ruler.clear() : k.code === 'Backspace' ? ruler.back() : false;
      if (used) markDirty('tools');
      return used;
    },
    exit(why) {
      ruler.clear();
      markDirty('tools');
      if (why !== 'leave') setToggle('ruler', false);
    },
  };
  addDraw('tools', (g, f) => {
    const end = drawRuler(g, f, ruler);
    const all = ruler.cursor() ? [...ruler.points(), ruler.cursor()!] : ruler.points();
    const lines = rulerLines(all, ruler.done(), map.grid.step);
    if (!end || lines.length === 0) {
      rulerLabel.classList.add('hidden');
      return;
    }
    rulerLabel.replaceChildren(...lines.map((t) => Object.assign(document.createElement('div'), { textContent: t })));
    rulerLabel.classList.remove('hidden');
    rulerLabel.style.transform = `translate(${end[0].toFixed(1)}px, ${(end[1] - 14).toFixed(1)}px) translate(-50%, -100%)`;
  }, 50);
  input.bindKey('KeyR', (k) => {
    if (k.repeat) return false;
    setToggle('ruler', !state.ruler);
    return true;
  });

  // The camera: what the arbiter lets through (its capture listener stops what a layer takes) pans and pinches the map
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; cx: number; cy: number } | null = null;
  const pinchOf = () => {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };
  top.addEventListener('pointerdown', (e) => {
    if (locked || (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1 && e.button !== 2)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      top.setPointerCapture(e.pointerId);
    } catch {
      /* a scripted pointer */
    }
    pinch = pointers.size === 2 ? pinchOf() : null;
    top.classList.add('panning');
  });
  top.addEventListener('pointermove', (e) => {
    request();
    const was = pointers.get(e.pointerId);
    if (!was) return;
    const now = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, now);
    glide = null;
    if (pointers.size === 1) {
      moveBy(panBy(view, now.x - was.x, now.y - was.y));
    } else if (pointers.size === 2 && pinch) {
      const next = pinchOf();
      const panned = panBy(view, next.cx - pinch.cx, next.cy - pinch.cy);
      moveBy(zoomAt(panned, screen, size, next.cx - rect().left, next.cy - rect().top, pinch.d > 0 ? next.d / pinch.d : 1, fitRoom.limits()));
      pinch = next;
    }
  });
  const release = (e: PointerEvent): void => {
    if (!pointers.delete(e.pointerId)) return;
    pinch = pointers.size === 2 ? pinchOf() : null;
    if (!pointers.size) top.classList.remove('panning');
  };
  top.addEventListener('pointerup', release);
  top.addEventListener('pointercancel', release);
  top.addEventListener('lostpointercapture', release);
  top.addEventListener('contextmenu', (e) => e.preventDefault());
  top.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (locked) return;
    glide = null;
    // a touchpad's pinch comes as the wheel with Ctrl: its small steps zoom more each
    const factor = e.ctrlKey ? Math.exp(-e.deltaY * 0.01) : wheelFactor(e.deltaY, e.deltaMode);
    moveBy(zoomAt(view, screen, size, e.clientX - rect().left, e.clientY - rect().top, factor, fitRoom.limits()));
  }, { passive: false });

  dockWidth = () => ui.shell.dock.width();
  new ResizeObserver(resize).observe(root);
  resize();
  watchDpr(resize);

  const ctx: App2d = {
    root,
    ui,
    input,
    state,
    setToggle,
    onToggle: (fn) => {
      toggleListeners.push(fn);
      return () => {
        const i = toggleListeners.indexOf(fn);
        if (i >= 0) toggleListeners.splice(i, 1);
      };
    },
    holdProbe: () => (loadingScreen.closed() ? () => {} : loading.hold('table')),
    map,
    size,
    get image() {
      return pictureNow();
    },
    floors,
    floorButtons,
    view: () => view,
    // a view set from outside (the GM's «Смотрите сюда») is no longer the whole map: a resize keeps it (REVIEW-2)
    setView(v, smooth) {
      whole = false;
      setView(v, smooth);
    },
    fit,
    lookAt: look,
    screen: () => screen,
    room() {
      return { x: 0, y: TOP_ROW_PX, w: Math.max(1, screen.w - dockWidth()), h: Math.max(1, screen.h - TOP_ROW_PX - BOTTOM_PANEL_PX) };
    },
    toScreen: (x, z) => toScreen(view, screen, x, z),
    toMap: (px, py) => toMap(view, screen, px, py),
    addDraw,
    markDirty,
    addFrame,
    onView(fn) {
      viewListeners.push(fn);
      return () => {
        const i = viewListeners.indexOf(fn);
        if (i >= 0) viewListeners.splice(i, 1);
      };
    },
    setLocked(on) {
      locked = on;
      if (on) {
        pointers.clear();
        pinch = null;
        top.classList.remove('panning');
      }
    },
    locked: () => locked,
    setGrid(on) {
      const shown = on && map.grid.show;
      if (state.grid === shown) return;
      state.grid = shown;
      markDirty('grid');
      request();
    },
    editing: () => editing,
    setEditing(on) {
      editing = on;
      if (on) focusPlace(null);
      placeLabels();
      for (const layer of ['grid', 'under', 'tokens', 'fog', 'over'] as const) markDirty(layer);
    },
    place: (id) => placesById.get(id)?.place,
    focusPlace: (p) => focusPlace(p, true),
    veilPlaces(fn) {
      if (fn === null && placeVeiled === null) return;
      placeVeiled = fn;
      placeLabels();
      hidePlaces();
    },
    coverPlaces(list) {
      if (placesById.size === 0 || (discs.length === 0 && list.length === 0)) return;
      discs = list;
      placeLabels();
    },
    loading: { waitForPlayer: (on) => loading.pause(on) },
    device: { coarse, reducedMotion },
    fx: {
      labels: fxLabels, screen: fxScreen,
      applyView({ dim, shake }) {
        const shade = Math.max(0, 1 - dim);
        const limit = Math.min(screen.w, screen.h) * 0.04;
        const dx = Math.max(-limit, Math.min(limit, shake.x));
        const dy = Math.max(-limit, Math.min(limit, shake.y));
        for (const name of ['map', 'grid', 'tokens'] as const) {
          const canvas = layers.get(name)!.canvas;
          canvas.style.filter = shade < 1 ? `brightness(${shade})` : '';
        }
        // Move the entire map image, including its fog/FX, so their relative positions stay exact.
        for (const { canvas } of layers.values()) if (canvas !== top) canvas.style.transform = dx || dy ? `translate(${dx}px, ${dy}px)` : '';
        fxLabels.style.transform = dx || dy ? `translate(${dx}px, ${dy}px)` : '';
      },
    },
  };

  if (debug) {
    Object.assign(window, { __map2d: { ctx, view: () => view, setView, fit, frame: () => frame(performance.now()) } });
    installShellDebug(ui.hud);
  }

  opts.extend?.(ctx);

  uiUp = ui;
  if (loaded) ui.ready();
  setTimeout(debug ? loadingScreen.close : releaseBuild, 60);
}

/** The scene side of a 2D table: the view glides to a figurine on its floor, one enters in the middle of the floor on the screen. */
export function stage2d(ctx: App2d): TableStage {
  return {
    focus(p: Vec3, free: boolean) {
      if (ctx.locked() && !free) return;
      ctx.floors.show(ctx.floors.of(p[1]));
      ctx.lookAt(p[0], p[2]);
    },
    spawn: (): Vec3 => [ctx.size.w / 2, ctx.floors.now().y, ctx.size.h / 2],
    ground: (p: Vec3): Vec3 => [Math.min(ctx.size.w, Math.max(0, p[0])), ctx.floors.now().y, Math.min(ctx.size.h, Math.max(0, p[2]))],
    richRolls: () => true,
  };
}
