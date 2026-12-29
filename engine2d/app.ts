// The 2D client's app: the map picture on canvas layers, the camera from above (pan, wheel, pinch, Home — the whole
// map), frames on demand, the screen's regions and panels of the shell, the loading screen. It is the TableHost of a
// 2D page (engine/table/host.ts): the table and its panels mount on it as on the 3D app.

import '../engine/style.css';
import '../engine/shell/shell.css';
import '../engine/shell/contrast.css';
import './app.css';
import { bindHome } from '../engine/home-key.ts';
import { CALM_MS, forgetStuck, onAsideLost, watchCanvasLoss, watchReturn, worthReload } from '../engine/shell/canvas-loss.ts';
import { uiScale } from '../engine/shell/ui-scale.ts';
import { barBottom, bindStageKeys, BOTTOM_PANEL_PX, openStage, reachByTab, TOP_ROW_PX, underBar } from '../engine/stage-keys.ts';
import { watchDpr } from '../engine/dpr.ts';
import type { InputMode } from '../engine/input-core.ts';
import { createFloors, type Floor, type Floors } from '../engine/floors/core.ts';
import { mountFloorSwitcher, type FloorSwitcher } from '../engine/floors/switcher.ts';
import { createInput, type Input } from '../engine/input.ts';
import { createLoadingCore, FLAT_PACE } from '../engine/loading/core.ts';
import { mountLoadingScreen, SHORT_FADE_MS } from '../engine/loading/screen.ts';
import { listenLoads, trackLoad } from '../engine/loading/track.ts';
import { curtain, onCurtain } from '../engine/net/scene-curtain.ts';
import { installShellDebug } from '../engine/shell/debug.ts';
import { POP_ESCAPE_ORDER } from '../engine/shell/pop.ts';
import type { KeyValue } from '../engine/shell/prefs.ts';
import type { TableHost, TableStage } from '../engine/table/host.ts';
import { setupUI, showFatal, type ButtonDef, type UI, type UiPlace } from '../engine/ui.ts';
import { openFlatSettings } from '../engine/settings/hints-view.ts';
import type { Map2d, MapPlace, ScenePage } from '../shared/map2d.ts';
import type { Vec3 } from '../shared/model.ts';
import { drawGrid } from './grid.ts';
import { borderOf, planShift, shakeWithin, shiftOf, snapView, type Kept } from './shift.ts';
import { createPictures, createSource, drawPicture } from './pictures.ts';
import { CLOSE_PX, CLOSE_TOUCH_PX, createRulerPath, drawRuler, rulerLines, rulerOn, rulerPoint } from './ruler.ts';
import type { FigureAt } from './ruler.ts';
import { restView, turnView, type Eased } from './turn-view.ts';
import { blend, clampView, createBeside, createFitRoom, ctrlWheelFactor, fitView, lookAt, overBox, panBy, toMap, toScreen, viewOnScreenChange, wheelFactor, zoomAt, type Size, type View } from './view.ts';
import type { ScreenView2d } from './fx/screen/types.ts';
import { t } from '../shared/i18n.ts';

/** The canvas layers from the bottom up. */
export const LAYERS = ['map', 'grid', 'under', 'tokens', 'over', 'fog', 'tools'] as const;
export type LayerName = (typeof LAYERS)[number];
/** Those drawn for one view and shifted together (shift.ts). The labels over the map go with the figurines. */
const GROUPS: readonly (readonly LayerName[])[] = [['map', 'grid'], ['fog'], ['under', 'tokens', 'over', 'tools']];
const FOG = 1;
const FIGURES = 2;

/** What a drawing gets each frame it is asked for. */
export interface DrawFrame {
  view: View;
  /** CSS pixels. */
  screen: Size;
  /** Device pixels per CSS pixel. */
  dpr: number;
  /** The view is being moved: what is dear to draw well may be drawn cheaply, a still frame follows. */
  moving: boolean;
  /** So far past each edge of the screen is drawn too, CSS pixels: what is left out as off the screen is off this. */
  pad: number;
  /** From the canvas's corner to the screen's, device pixels: for a drawing that sets a transform of its own. */
  edge: number;
  /** The map's size, metres. */
  map: Size;
  /** A map point (metres) on the screen (CSS pixels). */
  toScreen(x: number, z: number): [number, number];
}
/** Draws into a layer's context; the transform is CSS pixels (dpr applied). */
export type Draw = (g: CanvasRenderingContext2D, f: DrawFrame) => void;

/** A hook asked every frame while it says true: animations, glides. `dt` seconds, `time` ms. */
export type Tick = (dt: number, time: number) => boolean;

/** What leaves a mark on a canvas. */
const INKS = ['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage', 'putImageData'] as const;
interface Layer { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; draws: Array<{ draw: Draw; order: number }>; /** Whether anything is on it: an empty one is neither wiped nor shown. */ inked: boolean }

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
  /** The view a glide on its way ends at, else the one there is. */
  aim(): View;
  /** A new view, limits applied; `glide`: over a short time. */
  setView(v: View, glide?: boolean): void;
  /** The whole map (Home, «Вся карта»), beside the docked panel when one is open. */
  fit(glide?: boolean): void;
  /** Whether the whole map is shown, moved by no hand since: a change of the window fits it again. */
  whole(): boolean;
  /** A bar over the bottom panel covers `px` of the screen from its lower edge: a map shown whole stands above it. */
  keepAbove(px: number): void;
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
  /** After a change of the view or of the screen, before what goes with the figurines is drawn for it; not while the map with all on it is only shifted. */
  onView(fn: () => void): () => void;
  /** The players' camera held by the GM: no pan or zoom by hand. */
  setLocked(on: boolean): void;
  /**
   * The table's switch «Сетка» (`Settings.grid`, the GM's for everyone): the grid is drawn while it is on and the map
   * shows one (`map.grid.show`).
   */
  setGrid(on: boolean): void;
  /**
   * While the GM sets the map up, its grid and the labels of its places are not drawn: the draft stands in for them, and
   * «Глазами игрока» waits. The map stands whole beside the docked panel then (view.ts `createBeside`).
   */
  setEditing(on: boolean): void;
  editing(): boolean;
  locked(): boolean;
  place(id: string): MapPlace | undefined;
  focusPlace(p: MapPlace | null): void;
  /** Labels of the places this says hide (the fog over them, on a player's screen); null shows them all. `floor`: by its id, null the map itself. */
  veilPlaces(fn: ((at: readonly [number, number], floor: string | null) => boolean) | null): void;
  /** The figurine under a map point: the ruler ends on it and counts its height. Null: none anywhere. */
  setFigureAt(fn: FigureAt | null): void;
  /**
   * The discs of the figurines, metres: a place's label steps aside for one that stands on it, or it would take its clicks,
   * and for the plate over the chosen one and the one under the mouse (CSS pixels).
   */
  coverPlaces(discs: ReadonlyArray<Disc>): void;
  /** The rows of chips and the names under the figurines, CSS pixels of the last drawn frame: a place's label steps aside for one that lies over it. */
  coverChips(boxes: ReadonlyArray<ScreenBox>): void;
  /** The picture at `url` has a smaller copy at `small` now (gm/small-copy.ts): a phone or a tablet draws that one from here on. */
  haveCopy(url: string, small: string): void;
  loading: { waitForPlayer(on: boolean): void };
  device: { coarse: boolean; reducedMotion: boolean };
  /** World-anchored text below fog; presentation above fog. The shell is outside both. */
  fx: { labels: HTMLElement; screen: HTMLElement; applyView(view: ScreenView2d): void };
}

/** A box on the screen: its left top corner and size. */
export interface ScreenBox { x: number; y: number; w: number; h: number }
export interface Disc { x: number; z: number; r: number; plate?: { w: number; h: number } | null }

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
const KEYS_HELP: Array<[string, string]> = [
  [t('Без мыши'), t('Tab до карты, там Tab выбирает свою фигурку; стрелки ведут её по клеткам, Enter ставит, Esc возвращает. Без выбранной фигурки стрелки двигают карту, + и − приближают')],
  [t('Способность без мыши'), t('цифра начинает прицеливание; Tab и Shift + Tab перебирают цели в пределах дальности, стрелки тоже, а у способности по месту ведут точку или поворачивают направление; Enter применяет, Esc отменяет')],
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
  const loading = createLoadingCore({ now: () => performance.now(), visible: () => document.visibilityState === 'visible', pace: FLAT_PACE });
  const releaseBuild = loading.hold('build');
  const stopListening = listenLoads((p) => void loading.track(p));
  let loaded = false;
  let uiUp: UI | null = null;
  const loadingScreen = mountLoadingScreen(loading, () => {
    stopListening();
    loaded = true;
    uiUp?.ready();
  }, undefined, SHORT_FADE_MS);

  // ── Canvas layers ─────────────────────────────────────────────────────────
  const stack = document.createElement('div');
  stack.className = 'map2d';
  // Keep the map's internal layer indices below the separate HUD stacking context.
  stack.style.zIndex = '0';
  root.appendChild(stack);
  const layers = new Map<LayerName, Layer>();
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
    const layer: Layer = { canvas, g, draws: [], inked: false };
    for (const ink of INKS) {
      const own = g[ink] as (...a: unknown[]) => void;
      Object.assign(g, { [ink]: (...a: unknown[]) => {
        layer.inked = true;
        own.apply(g, a);
      } });
    }
    layers.set(name, layer);
  }
  const top = layers.get('tools')!.canvas;
  let calmTimer = 0;
  const calm = (): void => {
    calmTimer = window.setTimeout(() => forgetStuck(() => sessionStorage), CALM_MS);
  };
  calm();
  const canvasWatch = watchCanvasLoss([...layers.values()].map((l) => l.canvas), {
    lost() {
      stack.style.visibility = 'hidden';
      clearTimeout(calmTimer);
    },
    // drawn before it is seen: a layer that came back late lies empty until the next frame, and that may be the fog
    back: () => markDirty(),
    shown() {
      stack.style.visibility = '';
      calm();
    },
    gone: (canvas) => (canvas as HTMLCanvasElement).getContext('2d')?.isContextLost?.() === true,
    // everything the table shows is on the server
    stuck() {
      if (!worthReload(() => sessionStorage)) return showFatal(root, t('Карта не рисуется'), t('Браузер отобрал память у картинки карты и не возвращает её. Закройте лишние вкладки и программы, потом обновите страницу.'));
      location.reload();
    },
    after(fn, ms) {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
    visible: () => document.visibilityState === 'visible',
    looked(fn) {
      const seen = (): void => { if (document.visibilityState === 'visible') fn(); };
      document.addEventListener('visibilitychange', seen);
      return () => document.removeEventListener('visibilitychange', seen);
    },
  });
  onAsideLost(() => markDirty());
  watchReturn();
  const fxLabels = document.createElement('div');
  fxLabels.className = 'map2d-fx-labels';
  fxLabels.style.zIndex = '45';
  const fxScreen = document.createElement('div');
  fxScreen.className = 'map2d-fx-screen';
  fxScreen.style.zIndex = '55';
  stack.append(fxLabels, fxScreen);
  const shifts = GROUPS.map((): [number, number] => [0, 0]);
  let jolt: [number, number] = [0, 0];
  // Tab reaches the map: there it chooses the viewer's figurines, the arrows lead them or move the map (stage-keys.ts)
  reachByTab(top);
  top.setAttribute('aria-label', t('Карта: Tab — своя фигурка, стрелки — ход или сдвиг карты'));

  const floors = createFloors({ places: map.places, image: scene.image, small: scene.small }, map.ground);
  const source = createSource(coarse, () => floors.now());
  const image = new Image();
  image.decoding = 'async';
  const firstSrc = source.now();
  image.src = firstSrc;
  const pictures = createPictures(source.now, image, { loaded: () => markDirty(), failed: () => ui.flashHint(t('Картинка этажа не загрузилась')), lost: source.lost });
  const pictureIn = (): void => markDirty('map');
  void trackLoad(image.decode().then(pictureIn, () => new Promise<void>((done) => {
    // a decode a browser refuses (a background tab, an old engine) may still end in a loaded picture
    const failed = (): void => {
      // the copy is gone from the folder: the picture itself is asked for as the map is drawn
      if (source.lost(firstSrc)) {
        pictureIn();
        return done();
      }
      console.warn('map picture did not load', image.src);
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
  const fitRoom = createFitRoom({
    get top() { return TOP_ROW_PX * uiScale(); },
    get bottom() { return BOTTOM_PANEL_PX * uiScale(); },
    dock: () => dockWidth() * uiScale(),
    width: () => screen.w,
  });
  let view: View = fitView(size, screen, fitRoom.fit());
  /** The view as it is drawn: on whole device pixels. */
  let shown: View = snapView(view, screen, dpr);
  /** The border of the canvases, CSS pixels, a whole number of device ones. */
  let border = 0;
  /** What each group was drawn for, and each layer with how much of the border. */
  const drawnFor: Array<View | null> = GROUPS.map(() => null);
  const padOf = new Map<LayerName, number>();
  /** The view is the whole map, until a hand moves it: a resize or a turned phone fits it again, a panel over the map never does. */
  let whole = true;
  let glide: { from: View; to: View; t0: number } | null = null;
  let locked = false;
  const viewListeners: Array<() => void> = [];
  const handListeners: Array<() => void> = [];
  const byHand = (): void => handListeners.forEach((fn) => fn());
  const dirty = new Set<LayerName>(LAYERS);
  const ticks: Tick[] = [];

  const resize = (): void => {
    const now = { w: Math.max(1, root.clientWidth), h: Math.max(1, root.clientHeight) };
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const [w, h] = [Math.round(now.w * ratio), Math.round(now.h * ratio)];
    // a size set anew wipes a canvas, even when it is the same one
    const past = Math.round(borderOf(now) * ratio);
    if (now.w === screen.w && now.h === screen.h && ratio === dpr && top.width === w + 2 * past && top.height === h + 2 * past) return;
    screen = now;
    dpr = ratio;
    border = past / ratio;
    for (const { canvas } of layers.values()) {
      canvas.width = w + 2 * past;
      canvas.height = h + 2 * past;
      // one pixel of the canvas on one of the screen, or the lines blur
      Object.assign(canvas.style, { left: `${-border}px`, top: `${-border}px`, width: `${canvas.width / ratio}px`, height: `${canvas.height / ratio}px` });
    }
    // a size set anew wipes a canvas
    for (const layer of layers.values()) layer.inked = false;
    drawnFor.fill(null);
    settling = GROUPS.map((_, i) => i);
    fitRoom.resized();
    view = viewOnScreenChange(view, whole, glide !== null, size, screen, whole ? fitRoom.fit() : fitRoom.limits());
    // a glide on its way to the whole map ends at the whole map of the new size
    if (glide && whole) glide.to = clampView(fitView(size, screen, fitRoom.fit()), screen, size, fitRoom.limits());
    shown = snapView(view, screen, dpr);
    // in this very frame: until the next one the wiped canvases would show as a flash of nothing
    drawDirty();
    canvasWatch.drawn();
    request();
  };

  /** The view moved a moment ago: the map and the discs are drawn the cheap way until it rests. */
  let moving = false;
  /** Groups to draw once more now that the view rests, one a frame: well, where they stand, with the whole border. */
  let settling: number[] = [];
  let resting: ReturnType<typeof setTimeout> | undefined;
  const stir = (): void => {
    moving = true;
    settling = [];
    clearTimeout(resting);
    resting = setTimeout(() => {
      moving = false;
      settling = GROUPS.map((_, i) => i);
      request();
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
    shown = snapView(view, screen, dpr);
    stir();
    request();
  };
  const fit = (smooth = false): void => {
    fitRoom.ask();
    setView(fitView(size, screen, fitRoom.fit()), smooth);
    whole = true;
  };
  const look = (x: number, z: number, smooth = true): void => {
    const near = Math.max(view.scale, fitView(size, screen, fitRoom.fit()).scale * LOOK_SCALE);
    // while the map is set up the console stands open: what is shown must not land under it
    setView(lookAt(screen, size, x, z, near, editing ? fitRoom.spot() : {}), smooth);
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
  const drawFrame = (pad: number): DrawFrame => {
    const [v, of] = [shown, screen];
    return { view: v, screen: of, dpr, moving, pad, edge: border * dpr, map: size, toScreen: (x, z) => toScreen(v, of, x, z) };
  };
  function drawLayer(name: LayerName, pad: number): void {
    const f = drawFrame(pad);
    const layer = layers.get(name)!;
    const { canvas, g, draws } = layer;
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (layer.inked) g.clearRect(0, 0, canvas.width, canvas.height);
    layer.inked = false;
    g.setTransform(dpr, 0, 0, dpr, f.edge, f.edge);
    g.save();
    if (pad < border) {
      g.beginPath();
      g.rect(-pad, -pad, screen.w + 2 * pad, screen.h + 2 * pad);
      g.clip();
    }
    for (const d of draws) {
      g.setTransform(dpr, 0, 0, dpr, f.edge, f.edge);
      g.save();
      try {
        d.draw(g, f);
      } catch (e) {
        console.error('draw', name, e);
      }
      g.restore();
    }
    g.restore();
    // the topmost takes the pointer also with nothing on it
    const look = layer.inked || canvas === top ? '' : 'hidden';
    if (canvas.style.visibility !== look) canvas.style.visibility = look;
    padOf.set(name, pad);
  }
  /** Where the canvases and the labels stand: each group by its shift, all but the topmost by the shake of an effect. */
  function placeLayers(): void {
    const [jx, jy] = shakeWithin(jolt, shifts[FOG], padOf.get('fog') ?? 0);
    GROUPS.forEach((group, i) => {
      const [x, y] = shifts[i];
      for (const name of group) {
        const { canvas } = layers.get(name)!;
        const [dx, dy] = canvas === top ? [x, y] : [x + jx, y + jy];
        const at = dx || dy ? `translate(${dx}px, ${dy}px)` : '';
        if (canvas.style.transform !== at) canvas.style.transform = at;
      }
    });
    const [x, y] = shifts[FIGURES];
    const at = x || y ? `translate(${x}px, ${y}px)` : '';
    if (uiUp && uiUp.labelLayer.style.transform !== at) uiUp.labelLayer.style.transform = at;
  }
  /** The view of the last picture, for how fast it goes. */
  let before: View = shown;
  /** Draws the layers marked and those the view left behind, shifts the rest; true when a drawing marked one more. */
  function drawDirty(): boolean {
    const by = shiftOf(before, shown, dpr);
    const step = by ? Math.max(Math.abs(by[0]), Math.abs(by[1])) : 0;
    before = shown;
    if (!by || step > 0) uiUp?.labelLayer.classList.toggle('shifted', by !== null);
    const kept = GROUPS.map((group, i): Kept => ({ view: drawnFor[i], pad: Math.min(...group.map((l) => padOf.get(l) ?? 0)) }));
    const plan = planShift(kept, shown, step, border, dpr);
    const settle = step === 0 && !moving ? settling.shift() : undefined;
    const due = new Map<LayerName, number>();
    GROUPS.forEach((group, i) => {
      let pad = i === settle ? border : plan[i];
      const marked = group.filter((l) => dirty.has(l));
      const stands = kept[i].view !== null && shiftOf(kept[i].view!, shown, dpr)?.every((d) => d === 0) === true;
      if (marked.length > 0 && !stands) {
        // the figurines, when something moves on them, are drawn at every frame: the border would be drawn for nothing
        pad = i === FIGURES ? 0 : pad ?? border;
      } else if (marked.length > 0 && pad === null) {
        // the darkness as wide as the map it lies on: a shake moves them both
        for (const l of marked) due.set(l, i === FIGURES ? 0 : border);
        return;
      }
      if (pad === null) return;
      drawnFor[i] = shown;
      if (!stands && i === FIGURES) for (const fn of viewListeners) fn();
      for (const l of group) due.set(l, pad);
    });
    // a drawing may mark a layer for the next frame (the speed ring follows the figurines): taken apart first
    dirty.clear();
    GROUPS.forEach((_, i) => {
      const at = drawnFor[i] && shiftOf(drawnFor[i]!, shown, dpr);
      if (at) shifts[i] = at;
    });
    for (const name of LAYERS) {
      const pad = due.get(name);
      if (pad !== undefined) drawLayer(name, pad);
    }
    placeLayers();
    return dirty.size > 0 || settling.length > 0;
  }
  function frame(time: number): void {
    raf = 0;
    // behind the curtain between two scenes nothing is seen: the frame asked for as it goes draws what came meanwhile
    if (curtain.hides()) {
      last = 0;
      return;
    }
    const dt = last ? Math.min(0.1, (time - last) / 1000) : 0;
    last = time;
    let again = false;
    if (glide) {
      const k = (time - glide.t0) / GLIDE_MS;
      const ease = k >= 1 ? 1 : 1 - (1 - k) ** 3;
      view = blend(glide.from, glide.to, ease);
      shown = snapView(view, screen, dpr);
      stir();
      if (k >= 1) glide = null;
      else again = true;
    }
    for (const t of [...ticks]) if (t(dt, time)) again = true;
    input.frame();
    if (drawDirty()) again = true;
    // the frame that makes sure draws every layer once more, not an empty one
    if (canvasWatch.drawn()) markDirty();
    // behind the loading screen frames go on: the screen measures their calm before it goes
    if (!loadingScreen.closed()) {
      loading.frame(time);
      again = true;
    }
    if (again) request();
    else last = 0;
  }
  onCurtain((up) => { if (!up) request(); });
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
    g.fillRect(-f.pad, -f.pad, f.screen.w + 2 * f.pad, f.screen.h + 2 * f.pad);
    drawPicture(g, f, pictures.now());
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
    keysHelp: KEYS_HELP,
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
  let discs: ReadonlyArray<Disc> = [];
  let chips: ReadonlyArray<ScreenBox> = [];
  const covered = (id: string, l: HTMLElement, x: number, y: number, now: View): boolean => {
    if (discs.length === 0 && chips.length === 0) return false;
    let half = labelHalf.get(id) ?? 0;
    if (half === 0) labelHalf.set(id, half = l.offsetWidth / 2);
    if (chips.some((c) => overBox(c, x, y, half, LABEL_HALF_H))) return true;
    return discs.some((d) => {
      const [dx, dy] = toScreen(now, screen, d.x, d.z);
      if (d.plate && Math.abs(dx - x) < half + d.plate.w / 2 && y + LABEL_HALF_H > dy - d.r * now.scale - 4 - d.plate.h && y < dy) return true;
      return Math.hypot(Math.max(0, Math.abs(dx - x) - half), Math.max(0, Math.abs(dy - y) - LABEL_HALF_H)) < d.r * now.scale;
    });
  };
  function placeLabels(): void {
    // while the labels are shifted they stand where they were drawn for
    const now = drawnFor[FIGURES] ?? shown;
    for (const { place: p, floor } of placesById.values()) {
      const l = ui.labels.get(p.id);
      if (!l) continue;
      if (floor !== floors.now()) {
        l.classList.add('hidden');
        continue;
      }
      const [x, y] = toScreen(now, screen, p.at[0], p.at[1]);
      const off = x < -40 - border || y < -20 - border || x > screen.w + 40 + border || y > screen.h + 40 + border;
      l.classList.toggle('hidden', !state.labels || editing || off || placeVeiled?.(p.at, floor.id) === true || covered(p.id, l, x, y, now));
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
  bindHome(input, { locked: () => locked, show: () => {
    byHand();
    fit(true);
  } });
  // without a mouse: arrows move the map (a figurine in hand takes them first, tokens/keys.ts), «+» and «−» zoom it
  // about the middle of what the panels leave open
  bindStageKeys(input, {
    pan(dx, dy) {
      byHand();
      glide = null;
      moveBy(panBy(view, -dx, -dy));
    },
    zoom(k) {
      byHand();
      glide = null;
      const r = ctx.room();
      moveBy(zoomAt(view, screen, size, r.x + r.w / 2, r.y + r.h / 2, k, fitRoom.limits()));
    },
    locked: () => locked,
  });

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
    pictures.looked();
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
  /** The layer of figurines tells it (`setFigureAt`). */
  let figureAt: FigureAt = () => null;
  const rulerLabel = document.createElement('div');
  rulerLabel.className = 'ruler-label path hidden';
  ui.labelLayer.appendChild(rulerLabel);
  const rulerAt = (px: number, py: number, alt: boolean) => {
    const [x, z] = toMap(shown, screen, px, py);
    const p = rulerPoint(x, z, map.grid, size.w, size.h, alt);
    return alt ? p : rulerOn(x, z, p, figureAt);
  };
  const rulerMode: InputMode = {
    id: 'ruler',
    bodyClass: 'measuring',
    click(p) {
      const pts = ruler.points();
      const last = pts[pts.length - 1];
      const near = last !== undefined && (() => {
        const [lx, ly] = toScreen(shown, screen, last[0], last[1]);
        return Math.hypot(p.x - lx, p.y - ly) < (p.mouse ? CLOSE_PX : CLOSE_TOUCH_PX);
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
    const lines = rulerLines(all, ruler.done(), map.grid.step, undefined, ([x, z]) => figureAt(x, z)?.lift ?? 0);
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
      moveBy(zoomAt(panned, screen, size, next.cx, next.cy, pinch.d > 0 ? next.d / pinch.d : 1, fitRoom.limits()));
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
    const factor = (e.ctrlKey ? ctrlWheelFactor : wheelFactor)(e.deltaY, e.deltaMode);
    moveBy(zoomAt(view, screen, size, e.clientX, e.clientY, factor, fitRoom.limits()));
  }, { passive: false });

  dockWidth = () => ui.shell.dock.width();
  const beside = createBeside({ dock: dockWidth, whole: () => whole, fit: () => fit(true) });
  ui.shell.onChange(beside.changed);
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
      return pictures.now();
    },
    floors,
    floorButtons,
    view: () => view,
    aim: () => glide?.to ?? view,
    // a view set from outside (the GM's «Смотрите сюда») is no longer the whole map: a resize keeps it (REVIEW-2)
    setView(v, smooth) {
      whole = false;
      setView(v, smooth);
    },
    fit,
    whole: () => whole,
    keepAbove(px) {
      fitRoom.over(px);
      if (whole) fit();
    },
    lookAt: look,
    screen: () => screen,
    room() {
      return openStage({ x: 0, y: 0, ...screen }, dockWidth());
    },
    toScreen: (x, z) => toScreen(shown, screen, x, z),
    toMap: (px, py) => toMap(shown, screen, px, py),
    addDraw,
    markDirty,
    addFrame,
    onKeysMove(fn) {
      handListeners.push(fn);
      return () => {
        const i = handListeners.indexOf(fn);
        if (i >= 0) handListeners.splice(i, 1);
      };
    },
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
      beside.set(on);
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
    setFigureAt(fn) {
      figureAt = fn ?? (() => null);
      if (ruler.points().length > 0) markDirty('tools');
    },
    haveCopy(url, small) {
      if (!coarse) return;
      if (source.now() !== url) return source.have(url, small);
      // the map stays on the screen until its copy can take its place; the large one is let go after a while
      const img = new Image();
      img.decoding = 'async';
      img.src = small;
      void img.decode().then(() => {
        source.have(url, small);
        pictures.put(small, img);
        pictures.looked();
        markDirty('map');
      }, () => { /* the picture itself stays */ });
    },
    coverPlaces(list) {
      if (placesById.size === 0 || (discs.length === 0 && list.length === 0)) return;
      discs = list;
      placeLabels();
    },
    coverChips(boxes) {
      if (placesById.size === 0 || (chips.length === 0 && boxes.length === 0)) return;
      chips = boxes;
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
        jolt = [dx, dy];
        placeLayers();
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
  let eased: Eased | null = null;
  /** The view as it is, and the player's own figurine at `own` when it is on the floor looked at. */
  const seen = (own: Vec3 | undefined) => ({
    view: ctx.aim(), screen: ctx.screen(), box: underBar(ctx.room(), barBottom(ctx.ui.shell.strip)), disc: ctx.map.grid.step * 0.6, eased,
    own: own && ctx.floors.of(own[1]) === ctx.floors.at() ? [own[0], own[2]] as const : null,
  });
  return {
    focus(p: Vec3, free: boolean) {
      if (ctx.locked() && !free) return;
      ctx.floors.show(ctx.floors.of(p[1]));
      ctx.lookAt(p[0], p[2]);
    },
    bring(p: Vec3, free: boolean, own = {}) {
      if (ctx.locked() && !free) return;
      ctx.floors.show(ctx.floors.of(p[1]));
      const now = seen(own.beside);
      const to = turnView({ ...now, map: ctx.size, who: [p[0], p[2]], back: own.back === true });
      eased = to.eased;
      if (to.view !== now.view) ctx.setView(to.view, true);
    },
    rest(own) {
      if (ctx.locked()) return;
      const now = seen(own);
      const to = restView(now, ctx.size);
      eased = null;
      if (to !== now.view) ctx.setView(to, true);
    },
    spawn: (): Vec3 => [ctx.size.w / 2, ctx.floors.now().y, ctx.size.h / 2],
    ground: (p: Vec3): Vec3 => [Math.min(ctx.size.w, Math.max(0, p[0])), ctx.floors.now().y, Math.min(ctx.size.h, Math.max(0, p[2]))],
    settings: () => openFlatSettings(ctx.ui.shell.pop),
    richRolls: () => true,
  };
}
