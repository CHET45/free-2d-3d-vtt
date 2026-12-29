// What the parts of the running page are joined into, and what everything built on it is given: the table, the game
// master's console, effects, the workshop. Types alone; engine/app.ts makes the object and hands these names on.

import type * as THREE from 'three';
import type { Weather } from '../../shared/model.ts';
import type { Materials } from '../core/materials.ts';
import type { Input } from '../input.ts';
import type { FrameHooks } from '../loop.ts';
import type { Parts } from '../parts.ts';
import type { BuiltScene, LevelDef, Place, SceneBuilder, SceneDef, Vec3 } from '../scene.ts';
import type { ScenePieces } from '../scene-pieces.ts';
import type { QualityControl } from '../settings/control.ts';
import type { GroundAsk } from '../surfaces.ts';
import type { FigureUnder } from '../world/ruler.ts';
import type { ButtonDef, UI } from '../ui.ts';
import type { CameraRig } from '../world/camera.ts';
import type { SceneLights } from '../world/lights.ts';
import type { LightPreset } from '../world/time.ts';

/** The floors looked at one at a time: those of a raised map, which come and go while the page runs (engine/map3d/storeys.ts), and the storeys a level was built with (engine/level3d/floors.ts). */
export interface Storeys {
  /** The levels over the built one, the lowest first, with the places of all; the places of a level taken away go with it. `ground`: the built one's name now. */
  set(levels: ReadonlyArray<{ def: LevelDef; group: THREE.Group }>, places: readonly Place[], ground: string): void;
  /** The place of the level looked at, from the lowest: those over it are hidden, and the camera goes to its height with the same look. */
  show(i: number): void;
  /**
   * Whoever asks for a level to be seen (a place, a figurine to look at) asks `go`, which chooses that one alone; the
   * rest answers for the context.
   */
  lead(by: { go(i: number): void } & Pick<AppContext, 'covered' | 'floorEnd'> & Partial<Pick<AppContext, 'veiled' | 'walkedAt'>>): void;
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
  /** Where the figurines the viewer can take hold of stand on the canvas: a label over one lets the press through to it. */
  labelsYield(fn: (width: number, height: number) => ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number }>): void;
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
  /** Whether a floor of a level stands between the camera and a point: what is drawn over the scene there, a plate, would show through it. */
  veiled(p: { x: number; y: number; z: number }): boolean;
  /** The height of the step or the floor one walks on at a spot, no more than a step over `near`, on the storeys of a level; null: nobody knows, and the floor is taken for flat. */
  walkedAt(x: number, z: number, near: number): number | null;
  /**
   * How far from a spot along (dx, dz), a unit, one goes on over its floor, looked at up to `far` metres: on a raised map
   * an upper floor ends, a wall or a closed door stops, and a player's way is told no farther than he ever saw.
   */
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
  /** What hides a point from the camera, where the walls that do can be left out (`setHole`), the nearest first; empty: no part of the scene does; null: a floor or a ceiling does. The things of the table do not count: they are never left out. */
  coversOf(p: THREE.Vector3): THREE.Vector3[] | null;
  /** The underside of the lowest floor or ceiling the line from the camera to a point goes through, where `counts` says so; Infinity: none. */
  lidOf(p: THREE.Vector3, counts: (at: THREE.Vector3) => boolean): number;
  /** Where the loose geometry of a level is not drawn (engine/level3d/hole.ts): the pointer and the camera's turning pass through; null: nowhere. */
  setHole(fn: ((p: THREE.Vector3) => boolean) | null): void;
  /** The figurine under a point of the screen, for the ruler: on a raised flat map a path begins and ends on one, at its height. */
  setFigureAt(fn: FigureUnder | null): void;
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
  /** The game master's page: the part of the scene an error stopped, and the line about it instead of the players' one. */
  tellBroken?(what: string, err: unknown, built: BuiltScene): { part: string; line: string };
  /** Called once everything is running. */
  extend?(ctx: AppContext): void;
  /** Extra switches of the scene menu, placed after the built-in ones. `on` is the start state (default true). */
  toggles?: Array<ButtonDef & { on?: boolean }>;
}
