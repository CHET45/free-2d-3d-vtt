import * as THREE from 'three';
import { isId } from '../shared/ids.ts';
import { MECH } from '../shared/objects/mech.ts';
import { MOTION } from '../shared/objects/motion.ts';
import type { BreakStyle } from '../shared/objects/shatter.ts';
import { declaredTraits } from '../shared/objects/traits/index.ts';
import type { Traits } from '../shared/model.ts';
import { prepareCeiling, type Ceiling } from './ceiling.ts';
import { Kit, StaticBatch, type BatchPart } from './core/kit.ts';
import { drain } from './core/steps.ts';
import { rippleLoop } from './core/ripple.ts';
import { isTone, TONES, type ToneName } from './core/tones.ts';
import { cellSteps } from './scenery-cells.ts';
import { pickAsset, type AssetPick, type SceneAssets } from './scene-assets.ts';
import { mapParts, PART_KEY, smallestHolder } from './parts.ts';
import type { RoomInfo } from './scene-pieces.ts';
import type { RigModule } from './table/figure/rig-contract.ts';
import type { Materials } from './core/materials';
import type { LightPreset } from './world/lights';
import { t } from '../shared/i18n.ts';

export type Vec3 = [number, number, number];

/** A storey of the scene. Every level above the first gets a toolbar switch that hides it with everything above. */
export interface LevelDef {
  id: string;
  /** Name in the places list and on the switch. */
  name: string;
  /** Floor height in local metres; things standing below `y - 1` stay visible when this level is hidden. */
  y: number;
  /** That 1, when it is another: a floor of a raised map begins half a metre under itself, as on the server. */
  slack?: number;
  /** Switch label if it should differ from `name`. */
  toggle?: string;
}

/** A camera preset button. The first view is where the camera starts and what "reset" returns to. */
export interface ViewDef {
  id: string;
  label: string;
  tip?: string;
  /** World coordinates. */
  position: Vec3;
  target: Vec3;
  /** Highest level left visible; levels above it hide. Omit to show every level. */
  level?: string;
  /** Close walls and roof once the camera arrives: a view from outside. */
  closed?: boolean;
  /** The world box the view shows all of, on a phone held upright too: there it is seen from farther. */
  holds?: { min: Vec3; max: Vec3 };
}

/** Clickable place: shows in the list, gets a floating label and a caption. */
export interface PlaceDef {
  id: string;
  name: string;
  /** What a character plainly sees. Players read this. */
  note: string;
  level?: string;
  /** Camera target, local coordinates. */
  at: Vec3;
  /** Camera offset from `at` when the place is framed. Default [4, 4, 6]. */
  view?: Vec3;
  /** Click areas in local coordinates. Default: a 1.6 m box around `at`. */
  boxes?: Array<{ min: Vec3; max: Vec3; ry?: number }>;
}

export interface Place {
  id: string;
  name: string;
  note: string;
  level: string;
  /** World target and camera offset. */
  target: THREE.Vector3;
  offset: THREE.Vector3;
  proxies: THREE.Mesh[];
  /** Only the GM sees and can click it. */
  gm: boolean;
}

/** A one-shot animation with its own toolbar button; the GM can run it on every screen at once. */
export interface ActionDef {
  id: string;
  label: string;
  tip?: string;
  /** Where the camera looks while it plays. */
  focus?: { place: string } | { position: Vec3; target: Vec3 };
  /** Start (or restart) the animation. */
  start(): void;
  /** Advance by `dt` seconds; return false once it is over. */
  update(dt: number): boolean;
}

/** A wall whose upper part hides while the camera is on its outer side. */
export interface CutWall {
  upper: THREE.Object3D;
  /** World point on the wall and its outward normal. */
  point: THREE.Vector3;
  outward: THREE.Vector3;
}

export interface SceneDef {
  title: string;
  /** Small line above the title. */
  subtitle?: string;
  /** Daylight, dusk or night; sets sun, sky fill and the default sky colour. */
  lighting?: LightPreset;
  /** Background colour; defaults to the lighting preset's sky. */
  sky?: number;
  /** Fog distances [near, far]; null turns fog off. */
  fog?: [number, number] | null;
  exposure?: number;
  /** Offset of local coordinates (levels, places, walls) in the world. Scenery uses world coordinates. */
  origin?: Vec3;
  levels?: LevelDef[];
  /** The levels are storeys looked at one at a time, the one looked at without those over it: the page mounts their buttons (engine/level3d/floors.ts), the menu has none. */
  storeys?: true;
  views: ViewDef[];
  /** The camera target is kept inside this world box. */
  bounds?: { min: Vec3; max: Vec3 };
  /** The camera itself stays inside this world box: an indoor scene whose view never leaves the room. */
  cameraBox?: { min: Vec3; max: Vec3 };
  /** Sun shadows cover a square of this half-size (metres) around `center` (world). */
  shadow?: { radius: number; center?: Vec3 };
  /** The scene is a flat map raised (engine/map3d): a figurine may stand high over its floor there (Token.height). */
  flat?: true;
  /** Extra lines for the help card: [what, how]. */
  help?: Array<[string, string]>;
  /**
   * The scene's rigs, `@scene/rig/index.ts`: the page entry hands them over (`withRigs`), so a scene file never
   * imports them itself and a scene without rigs needs nothing.
   */
  rigs?: RigModule;
  /** Public authored rule for where a put or thrown prop lands (world metres); leaves ordinary objects unchanged. */
  objectLanding?(id: string, at: Vec3): Vec3;
  /**
   * GLB files the scene is built of, by names of its own: `{ hall: new URL('./hall.glb', import.meta.url).href }`. They are
   * read before `build`, which takes them with `b.asset`. Whole they go to every player: nothing of the game master's may
   * lie in them, hidden or by its name.
   */
  assets?: Readonly<Record<string, string>>;
  /** A generator when the work is long: it yields between its steps, and a page draws its loading screen meanwhile. */
  build(b: SceneBuilder): void | Generator<void, void, void>;
}

/** The scene with the rigs of its `@scene/rig/index.ts`, as a page entry starts it. */
export function withRigs(def: SceneDef, rigs: RigModule): SceneDef {
  return { ...def, rigs };
}

export interface WallDef {
  /** The part that hides when the camera looks through the wall. */
  upper: THREE.Object3D;
  /** A point on the wall, local coordinates. */
  point: Vec3;
  /** Outward direction (horizontal). */
  outward: Vec3;
}

export interface SceneBuilder {
  readonly m: Materials;
  readonly scene: THREE.Scene;
  readonly levels: LevelDef[];
  /** World position of a local point. */
  toWorld(x: number, y: number, z: number): THREE.Vector3;
  /** Group of a level, in local coordinates; hides with the level. Default: the first level. */
  level(id?: string): THREE.Group;
  /** Batched static geometry on a level: thousands of parts, a few draw calls. Merged when the build ends. */
  kit(level?: string): Kit;
  /**
   * A model of `assets`, metres, y up, as it stands in its file: `b.kit().model(b.asset('hall'))` makes it a part of the
   * scene like any kit call (it blocks sight, joins the merged meshes, may be a thing of `b.object`). `only` and
   * `without` take nodes by their names, so a door of the file can be a door of the table. Each call gives a new copy.
   */
  asset(id: string, pick?: AssetPick): THREE.Group;
  /** The roof: shown only with the cutaway off (the view `closed`). Local coordinates. A ceiling seen from below is `ceiling`. */
  readonly roof: Kit;
  readonly roofGroup: THREE.Group;
  /**
   * A ceiling seen from below, apart from the roof: drawn while the camera is under a ceiling of its level, below
   * its own top and looks up steeper than 10°. Same-level neighbours above the camera show too, with everything in them
   * (trusses, ducts), fading over 0.3 s to their original opacity and depth behaviour. From above, outside every ceiling
   * of the level or with a level/downward look it is hidden, whatever the cutaway. Each call is one
   * ceiling with its own footprint and top: give each height of a building its own call. `ready`: groups the scene
   * built itself join it where they stand in the world, shown (the ceiling alone hides them). The returned kit is local
   * coordinates of the level. A ceiling hides with its level, casts no shadow and is no floor: the camera and figurines
   * pass it. It blocks sight like any kit: the returned kit and a ready group's merged batches (built with a `Kit`) do;
   * plain meshes of a ready group only through `b.sight`. A figurine on it is drawn whether it shows or not. Throws on
   * an unknown level.
   */
  ceiling(level?: string, ...ready: THREE.Object3D[]): Kit;
  /** Surroundings in world coordinates: terrain, trees, far buildings. Never hidden. */
  readonly scenery: Kit;
  readonly sceneryGroup: THREE.Group;
  wall(def: WallDef): void;
  place(def: PlaceDef, gm?: boolean): Place;
  /**
   * Ambient loop, decorative: it runs only while decorative animation is on (the graphics setting, also the switch
   * «Анимация»); the page then draws the frames it changed. `t` is seconds of running time; return false from a call that
   * changed nothing (a lamp between flickers, a beacon between its steps), and the page draws no frame for it. When decorative animation stops the
   * loop is called once with `t = 0` and must leave the scene in a readable rest pose there (lamps lit, signals on).
   * Nothing the game depends on may live here: object states and motions come from the server.
   * `shadows: true` when the loop moves or changes something that casts a shadow: the sun's map is then rendered on
   * every frame the loops run. Default false: the map is cached while they run (lights, emissive, shadowless meshes).
   */
  animate(fn: (t: number, dt: number) => boolean | void, o?: AnimateOptions): void;
  /**
   * Water that ripples: meshes with `m.water` (or another material with a normal map). Decorative as every `animate`
   * loop; with nothing else to draw it steps 8 times a second, and not at all while no water is in the view. All meshes
   * of one material ripple together, and a mesh gets the hook `onBeforeRender` here.
   */
  ripple(...surfaces: THREE.Mesh[]): void;
  /**
   * A part of the map (a zone: `hall`, `yard`, …): these objects hide together while the part is out of the camera's
   * view, at any distance; its sun shadow stays. In the view it hides only past `far` metres from the camera (an
   * opt-in: without it, never by distance), past the far end of the scene's fog, or when it covers under 2 pixels.
   * Its box is theirs, joined with every other object of the same id (one group per level); the loose
   * things of a level inside the box join the part by themselves (so a thing that moves must not stand loose on a
   * level). Objects tagged `userData.part = id` are parts the same way. The ids go into the sight file of the fog of
   * war. Throws on an id that fails `isId` and on a bad `far`; a second `far` for the same id replaces the first.
   */
  part(id: string, objects: THREE.Object3D | readonly THREE.Object3D[], o?: { far?: number }): void;
  /** Lights that are extra: shown only while the graphics setting «Дополнительный свет» is on. The main light stays. */
  extraLight(...lights: THREE.Light[]): void;
  /**
   * A flame or a lamp of the scene, local coordinates, and how far it lights, metres: under the fog of war, where the GM
   * makes the scene dark, characters see what it lights. With `look` it shines too, by itself: a glow at the flame, a pool
   * of light on the floor, and with «Дополнительный свет» a real light from the pool the lamps share with the burning things
   * of the table (engine/table/objects/lamps.ts), brighter by night than by day. Without `look` it draws nothing: the light
   * is the scene's own. Called inside `b.object`, it belongs to the piece: it moves with it, and a piece hidden, taken off or
   * broken gives no light.
   */
  lamp(x: number, y: number, z: number, r: number, look?: LampLook): void;
  /**
   * A quiet sound of a place, local coordinates: `what` is a noise the page makes itself ('fire', 'water', 'wind', 'hum',
   * 'drip') or the address of a file beside the scene (`new URL('./bell.mp3', import.meta.url).href`). It runs in a circle,
   * or comes again after `every` seconds; heard by where the page looks, nearer louder, with the volume «Музыка и фон» and
   * the switch «Звук» (engine/table/place-sounds.ts). Silent before the first touch of the page and in what the fog of war
   * never lifted. Called inside `b.object`, it goes with the piece and is silent with it.
   */
  sound(x: number, y: number, z: number, what: ToneName | (string & {}), o?: PlaceSoundOptions): void;
  action(def: ActionDef): void;
  /** Where figurines enter the scene, local coordinates; dropped onto the surface below. */
  spawn(x: number, y: number, z: number): void;
  /** @deprecated Use spawn. */
  dollHome(x: number, y: number, z: number): void;
  /** Meshes a figurine cannot stand on and the ruler looks through, e.g. water surfaces. */
  passThrough(...objects: THREE.Object3D[]): void;
  /**
   * Meshes that block sight for the fog of war, whole: every mesh under these objects, a merged batch with all its
   * parts. Kit geometry blocks by default (`Kit.sight`); this is for meshes a scene makes without a kit. The fog
   * takes the world triangles as built, so whatever a scene hands here must stand still.
   */
  sight(...objects: THREE.Object3D[]): void;
  /**
   * A piece of the scene the table can address. `build` gets the level's kit at whatever transform it has now;
   * every kit call inside it belongs to the piece. Throws on a repeated id, on an id that fails `isId` and when called inside another object.
   */
  object(def: ObjectDef, build: (k: Kit) => void): void;
}

/** How a lamp of the scene shines (`b.lamp`). */
export interface LampLook {
  /** Its colour as three.js takes it: 0xff9a45, '#ff9a45'. Default: the yellow of a flame. */
  color?: number | string;
  /** How much it flickers while decorative animation is on: 0 (default) a steady light, 0.5 a candle, 1 an open fire. */
  flicker?: number;
  /** How bright it is within its reach: 1 (default) is a torch, 0.3 a candle. */
  power?: number;
}

/** How a sound of a place is heard (`b.sound`). */
export interface PlaceSoundOptions {
  /** Metres it is heard at. Default 10. */
  r?: number;
  /** How loud it is at its place, 0 to 1. Default 0.5: under the voices of the table. */
  volume?: number;
  /** Seconds until it comes again: a number, or the least and the most. Default: without a pause (a drop: 3 to 9). */
  every?: number | readonly [number, number];
}

/** Where a decorative loop is and how it thins with distance. */
export interface AnimateOptions {
  /** It moves or changes something that casts a shadow (see `animate`). */
  shadows?: boolean;
  /**
   * The part of the map it belongs to: it rests while the part is hidden. Only for what stays inside the part (an
   * emissive sign, a fan); a loop that drives a light gives `at` alone, since its light reaches past the zone.
   */
  part?: string;
  /**
   * What it animates (its world position, read on every frame) or a world point (use `b.toWorld` for local
   * coordinates): the distance is measured from here, else from the part's box. Alone, it ties the loop to no part.
   */
  at?: THREE.Object3D | THREE.Vector3 | Vec3;
  /**
   * Metres from the camera within which it runs (default DECOR_FAR_M of engine/parts.ts, both times the detail of the
   * graphics settings); up to twice that it steps 8 times a second (`lite` if given); farther it rests at `t = 0`.
   * A loop with neither `part` nor `at` runs with every frame drawn for something else and alone steps 8 times a
   * second (so it never keeps the page drawing at full rate): give it a place.
   */
  far?: number;
  /** A cheaper version for the slow steps past `far`. */
  lite?: (t: number, dt: number) => boolean | void;
}

/** An ambient loop as built: its function, its light version, whether it moves a caster, and its place. */
export interface DecorLoop {
  run: (t: number, dt: number) => boolean | void;
  lite: ((t: number, dt: number) => boolean | void) | undefined;
  shadows: boolean;
  part: string | null;
  at: THREE.Object3D | Vec3 | null;
  far: number | null;
}

export interface ObjectDef {
  /** Stable key, unique among the pieces of the scene; it must pass `isId` of `shared/ids.ts` (lower-case letters, digits and hyphens, at most 40 characters, no Windows device name). The table stores state under it: do not change it when the file is edited. */
  id: string;
  /** What players call it. Player-facing, like a place note. */
  name: string;
  /** What a character plainly sees. */
  note?: string;
  level?: string;
  /** Default true. */
  solid?: boolean;
  /** Default false. */
  walk?: boolean;
  /**
   * A door, built closed: the game master opens, closes, locks and breaks it, and every screen plays the swing. It turns
   * about the vertical axis through `hinge` ([x, z] in the coordinates the build uses) by `angle` degrees when open
   * (default 90; positive turns as a positive `ry`). `cage`: the door of a cage. At most one of door, lever and states.
   */
  door?: { hinge: [number, number]; angle?: number; cage?: boolean };
  /**
   * A lever, built up: down, the whole object turns by `angle` degrees (default -60) about the axis along `axis`
   * (default 'x') through `hinge`, so build only the handle in this object. `target`: the key of the object it switches,
   * which goes to `down` (default 'open') when the lever goes down and to `up` (default 'closed') when it goes up.
   */
  lever?: { hinge: Vec3; angle?: number; axis?: 'x' | 'z'; target?: string; down?: string; up?: string };
  /**
   * Named states, 2 to 8, the first being as built: the game master switches between them and the object glides there
   * in `ms` milliseconds (default 1000). `p`: metres from where it is built; `ry`: degrees about its pivot; `solid`
   * false: it stops nobody in that state; `sight` false: it hides nothing. `label` is the game master's button.
   * Players' pages get the whole list, labels and offsets included: no secret word or hidden way belongs here.
   */
  states?: Array<{ id: string; label: string; p?: Vec3; ry?: number; solid?: boolean; sight?: boolean; tilt?: { axis: 'x' | 'z'; hinge: Vec3; angle: number } }>;
  /** The length of a glide between `states`, ms. */
  ms?: number;
  /**
   * Named stops, 2 to 8: places the game master sends the whole object to with one button, and every screen plays the
   * move on the shared clock. `p`: metres from where it is built (default [0, 0, 0]); `ry`: degrees about its pivot
   * (default 0). Build the object at one of them. `label` is the game master's button; players' pages get the list.
   */
  stops?: Array<{ id: string; label: string; p?: Vec3; ry?: number }>;
  /**
   * A big prop that hides what lies behind it for the fog of war (a tall shelf, a cabinet): without states it hides by
   * its box as built, wherever the table moves it, until it is broken or gone. A door, a cage door and named states hide
   * by their state whatever this says (built closed, a door hides). Its triangles never count: things are never static
   * sight geometry, so a thing without states and without this mark hides nothing.
   */
  sight?: boolean;
  /**
   * The deck a walkable thing carries its passengers on, a box in the coordinates the build uses: only figurines and
   * things on its top board the thing when it moves and count as standing on it, wherever the rest of it reaches (a
   * cradle under a crane whose box goes up to the hook). Without it the top of the whole box is the deck.
   */
  support?: { min: Vec3; max: Vec3 };
  /** It remembers the figurines that held it and the marks on its holder (shared/objects/traits/jjk/memo.ts): the Core of a chase. */
  remember?: boolean;
  /**
   * It holds cursed energy from the start (an ability that swaps places may aim at it): its record carries the mark, and the game master's page
   * makes that record as soon as the piece has none, so a cast can aim at it right after a reset. A remembering thing
   * holds it by definition.
   */
  cursed?: boolean;
  /**
   * How it breaks when the game master breaks it: 'stone' (irregular chunks and chips), 'wood' (planks and splinters),
   * 'glass' (shards about the blow), 'metal' (a few torn parts that stay bent where they stood), 'card' (flaps). Default:
   * read from its materials, name, line and colour (`inferBreakStyle` of shared/objects/shatter.ts); his choice on the
   * card wins over both.
   */
  breaks?: BreakStyle;
  /**
   * Its behaviours (shared/objects/traits): `{ portable: {}, control: { who: 'party', may: ['move', 'carry'] } }`. Player
   * facing like `name`: this file reaches the players' bundle, so a behaviour of the GM's own (a stash, a trap) is
   * refused here and goes in `g.sheet(id, { traits })` of gm.ts. The record the table makes of the piece carries them.
   */
  traits?: Traits;
}

const STATE_ID_RE = new RegExp(`^[a-z0-9-]{1,${MECH.ID_MAX}}$`);
/** A turn the table would refuse: none at all. */
const noTurn = (deg: number | undefined) => deg !== undefined && Math.abs(Math.sin((deg * Math.PI) / 360)) < 1e-6;

const STOP_ID_RE = new RegExp(`^[a-z0-9-]{1,${MOTION.ID_MAX}}$`);

/** Throws on a declaration of stops that the table would refuse. */
function checkStops(d: ObjectDef): void {
  if (d.support !== undefined && (!d.walk || !d.support.min.every((a, k) => Number.isFinite(a) && a <= d.support!.max[k]))) {
    throw new Error(`Object "${d.id}": a support needs walk: true and a box with min <= max`);
  }
  const stops = d.stops;
  if (stops === undefined) return;
  if (stops.length < MOTION.STOPS[0] || stops.length > MOTION.STOPS[1]) throw new Error(`Object "${d.id}": ${MOTION.STOPS[0]} to ${MOTION.STOPS[1]} stops`);
  const ids = new Set<string>();
  for (const st of stops) {
    if (!STOP_ID_RE.test(st.id)) throw new Error(`Object "${d.id}": stop id "${st.id}": latin lower case, digits and dashes, at most ${MOTION.ID_MAX} characters`);
    if (ids.has(st.id)) throw new Error(`Object "${d.id}": stop "${st.id}" is used twice`);
    if (!st.label) throw new Error(`Object "${d.id}": stop "${st.id}" needs a label`);
    ids.add(st.id);
  }
}

/** Throws on a declaration of states that the table would refuse. */
function checkMech(d: ObjectDef): void {
  const kinds = [d.door, d.lever, d.states].filter((x) => x !== undefined).length;
  if (kinds > 1) throw new Error(`Object "${d.id}": give it one of door, lever and states`);
  if (noTurn(d.door?.angle) || noTurn(d.lever?.angle)) throw new Error(`Object "${d.id}": the angle of a door or a lever cannot be 0`);
  const states = d.states;
  if (states === undefined) return;
  if (states.length < MECH.STATES[0] || states.length > MECH.STATES[1]) throw new Error(`Object "${d.id}": ${MECH.STATES[0]} to ${MECH.STATES[1]} states`);
  const ids = new Set<string>();
  for (const st of states) {
    if (!STATE_ID_RE.test(st.id)) throw new Error(`Object "${d.id}": state id "${st.id}": latin lower case, digits and dashes, at most ${MECH.ID_MAX} characters`);
    if (ids.has(st.id)) throw new Error(`Object "${d.id}": state "${st.id}" is used twice`);
    if (!st.label) throw new Error(`Object "${d.id}": state "${st.id}" needs a label`);
    ids.add(st.id);
  }
  if (states.some((st) => st.tilt !== undefined && st.ry !== undefined)) throw new Error(`Object "${d.id}": a state turns by ry or tilt, not both`);
  if (states[0].p !== undefined || states[0].ry !== undefined || states[0].tilt !== undefined) throw new Error(`Object "${d.id}": the first state is as built, without p and ry`);
  if (d.ms !== undefined && !(d.ms >= MECH.MS[0] && d.ms <= MECH.MS[1])) throw new Error(`Object "${d.id}": ms from ${MECH.MS[0]} to ${MECH.MS[1]}`);
}

export interface BuiltScene {
  levels: Array<{ def: LevelDef; group: THREE.Group }>;
  roof: THREE.Group;
  /** The ceilings of `b.ceiling`, in call order; engine/ceiling.ts shows them from below. */
  ceilings: Ceiling[];
  scenery: THREE.Group;
  picking: THREE.Group;
  walls: CutWall[];
  places: Place[];
  actions: ActionDef[];
  tickers: Array<(t: number, dt: number) => boolean | void>;
  /** One of the ambient loops moves a shadow caster (`animate(fn, { shadows: true })`). */
  tickerShadows: boolean;
  /** The ambient loops with their places, in the order of `tickers`. */
  loops: DecorLoop[];
  /** The parts' own distances of `b.part(id, …, { far })`. */
  partFar: Map<string, number>;
  /** Lights of `extraLight`: hidden while «Дополнительный свет» is off. */
  extraLights: THREE.Light[];
  /** `lamp`: world metres; `key`: the thing it belongs to; `look`: it shines by itself. */
  lamps: Array<{ at: THREE.Vector3; r: number; key: string | null; look?: { color: number; flicker: number; power: number } }>;
  /** `sound`: world metres; `key`: the thing it belongs to; `every`: the least and the most seconds between two, null: a circle. */
  sounds: Array<{ at: THREE.Vector3; key: string | null; what: string; r: number; volume: number; every: [number, number] | null }>;
  /** The scene is a night one by its own `lighting`. */
  night: boolean;
  home: THREE.Vector3 | null;
  skip: THREE.Object3D[];
  origin: THREE.Vector3;
  /** The addressable pieces by key: things of `object()`, sides and floors of rooms. */
  pieces: Map<string, { def: ObjectDef | null; kind: 'thing' | 'wall' | 'floor'; level: string }>;
  rooms: RoomInfo[];
  /** The parts of every merged batch; `level` null holds the parts of the scenery. */
  batches: Array<{ level: string | null; parts: BatchPart[] }>;
  /** The group of the scenery's cells (engine/scenery-cells.ts) when the page built them, else null. */
  sceneryCells: THREE.Group | null;
  /** What the scene's own code put straight into the scene (`b.scene.add`). */
  own: THREE.Object3D[];
}

/** Identity helper that gives scene files type checking and completion. */
export function defineScene(def: SceneDef): SceneDef {
  return def;
}

type PieceEntry = BuiltScene['pieces'] extends Map<string, infer E> ? E : never;

/** What room() and the GM layer reach of a builder made by createBuilder; a scene file never calls it. */
export interface BuilderPieces {
  readonly built: BuiltScene;
  /** Takes a key for a piece; throws with the key when it is taken or fails `isId`. */
  add(key: string, entry: PieceEntry): void;
  /** The id of a room about to be built; throws for an id that cannot make keys and for a second room while any room has none. */
  room(id: string | undefined): string;
}

const registries = new WeakMap<SceneBuilder, BuilderPieces>();

/** The registry behind a builder of createBuilder; undefined for any other object that looks like one. */
export function builderPieces(b: SceneBuilder): BuilderPieces | undefined {
  return registries.get(b);
}

/** The longest room id whose keys `<id>-wall-<i>` still pass `isId` for every side a room can have. */
const ROOM_ID_MAX = 31;

/** The userData key of an object whose meshes all block sight (`b.sight`). */
export const SIGHT = 'sight';

const proxyMaterial = new THREE.MeshBasicMaterial({ visible: false });
const DEFAULT_LEVEL: LevelDef = { id: 'ground', name: t('Сцена'), y: 0 };

/** A place with its click areas, which go into `picking`. */
export function makePlace(p: PlaceDef, level: string, gm: boolean, picking: THREE.Group, origin: THREE.Vector3): Place {
  const boxes = p.boxes ?? [{ min: [p.at[0] - 0.8, p.at[1] - 0.8, p.at[2] - 0.8], max: [p.at[0] + 0.8, p.at[1] + 0.8, p.at[2] + 0.8] }];
  const proxies = boxes.map((b) => {
    const size = new THREE.Vector3(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), proxyMaterial);
    mesh.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    mesh.rotation.y = b.ry ?? 0;
    mesh.userData.place = p.id;
    picking.add(mesh);
    return mesh;
  });
  return {
    id: p.id,
    name: p.name,
    note: p.note,
    level,
    target: new THREE.Vector3(...p.at).add(origin),
    offset: new THREE.Vector3(...(p.view ?? [4, 4, 6])),
    proxies,
    gm,
  };
}

/** `parts: false` builds the level static whole, as before map parts (the page's `?debug&parts=off`, for measuring). */
/** `def.build(builder)` in steps (engine/core/steps.ts): one of an ordinary `build` is over at once. */
export function* buildSteps(def: SceneDef, builder: SceneBuilder): Generator<void, void, void> {
  const steps = def.build(builder);
  // an arrow of one call gives back whatever the call gave
  if (steps && typeof steps.next === 'function') yield* steps;
}

/**
 * `parts`: false builds without map parts (`?debug&parts=off`); `cells`: the scenery's static in cells of the ground
 * (engine/scenery-cells.ts), as a page draws it; the tools in Node leave it whole; `assets`: the files of `def.assets`, read.
 */
export function createBuilder(def: SceneDef, scene: THREE.Scene, m: Materials, o: { parts?: boolean; cells?: boolean; assets?: SceneAssets } = {}) {
  const origin = new THREE.Vector3(...(def.origin ?? [0, 0, 0]));
  const levelDefs = def.levels?.length ? [...def.levels].sort((a, b) => a.y - b.y) : [DEFAULT_LEVEL];
  const levels = levelDefs.map((d) => {
    const group = new THREE.Group();
    group.name = `level-${d.id}`;
    group.position.copy(origin);
    scene.add(group);
    return { def: d, group, batch: new StaticBatch() };
  });
  const levelOf = (id?: string) => {
    if (!id) return levels[0];
    const l = levels.find((x) => x.def.id === id);
    if (!l) throw new Error(`Unknown level "${id}". Levels: ${levels.map((x) => x.def.id).join(', ')}`);
    return l;
  };

  const roofGroup = new THREE.Group();
  roofGroup.name = 'roof';
  roofGroup.position.copy(origin);
  const roofBatch = new StaticBatch();
  const sceneryGroup = new THREE.Group();
  sceneryGroup.name = 'scenery';
  const sceneryBatch = new StaticBatch();
  const picking = new THREE.Group();
  picking.name = 'picking';
  picking.position.copy(origin);
  scene.add(roofGroup, sceneryGroup, picking);

  const built: BuiltScene = {
    levels: levels.map(({ def: d, group }) => ({ def: d, group })),
    roof: roofGroup,
    ceilings: [],
    scenery: sceneryGroup,
    picking,
    walls: [],
    places: [],
    actions: [],
    tickers: [],
    tickerShadows: false,
    loops: [],
    partFar: new Map(),
    extraLights: [],
    lamps: [],
    sounds: [],
    night: def.lighting === 'night',
    home: null,
    skip: [],
    origin,
    pieces: new Map(),
    rooms: [],
    batches: [],
    sceneryCells: null,
    own: [],
  };
  const kits = new Map<string, Kit>();
  const ceilings: Array<{ level: string; group: THREE.Group; batch: StaticBatch }> = [];
  let inObject: string | null = null;
  const roomIds: Array<string | undefined> = [];
  const pieces: BuilderPieces = {
    built,
    add(key, entry) {
      if (!isId(key)) throw new Error(`Scene piece key "${key}": use latin lower case, digits and dashes, at most 40 characters, not a device name`);
      if (built.pieces.has(key)) throw new Error(`Scene piece key "${key}" is used twice`);
      built.pieces.set(key, entry);
    },
    room(id) {
      if (id !== undefined && (!isId(id) || id.length > ROOM_ID_MAX)) {
        throw new Error(`Room id "${id}": use latin lower case, digits and dashes, at most ${ROOM_ID_MAX} characters`);
      }
      roomIds.push(id);
      // keys taken from the order of the calls would move to another room when a call is added before them
      if (roomIds.length > 1 && roomIds.some((r) => r === undefined)) {
        throw new Error(`A scene with several rooms needs an id for each room (room ${roomIds.length}: "${id ?? ''}")`);
      }
      return id ?? 'room';
    },
  };

  const builder: SceneBuilder = {
    m,
    scene,
    levels: levelDefs,
    toWorld: (x, y, z) => new THREE.Vector3(x, y, z).add(origin),
    level: (id) => levelOf(id).group,
    kit(id) {
      const l = levelOf(id);
      let k = kits.get(l.def.id);
      if (!k) kits.set(l.def.id, (k = new Kit(l.batch)));
      return k;
    },
    asset(id, pick) {
      const root = o.assets?.get(id);
      if (!root) throw new Error(`No asset "${id}": name its file in "assets" of the scene. There are: ${[...(o.assets?.keys() ?? [])].join(', ') || 'none'}`);
      return pickAsset(id, root, pick);
    },
    roof: new Kit(roofBatch),
    roofGroup,
    ceiling(id, ...ready) {
      const l = levelOf(id);
      const group = new THREE.Group();
      group.name = `ceiling-${l.def.id}-${ceilings.length}`;
      l.group.add(group);
      for (const o of ready) {
        group.attach(o);
        // the ceiling alone decides when it is drawn: a group the scene kept hidden would fade in unseen
        o.visible = true;
      }
      const batch = new StaticBatch();
      ceilings.push({ level: l.def.id, group, batch });
      return new Kit(batch);
    },
    scenery: new Kit(sceneryBatch),
    sceneryGroup,
    wall(w) {
      built.walls.push({
        upper: w.upper,
        point: new THREE.Vector3(...w.point).add(origin),
        outward: new THREE.Vector3(w.outward[0], 0, w.outward[2]).normalize(),
      });
    },
    place(p, gm = false) {
      if (built.places.some((x) => x.id === p.id)) throw new Error(`Place id "${p.id}" is used twice`);
      const place = makePlace(p, levelOf(p.level).def.id, gm, picking, origin);
      built.places.push(place);
      return place;
    },
    animate(fn, o = {}) {
      if (o.far !== undefined && !(o.far > 0 && Number.isFinite(o.far))) throw new Error(`animate: far must be a distance in metres above 0 (${o.far})`);
      if (o.part !== undefined && !isId(o.part)) throw new Error(`animate: part id "${o.part}": latin lower case, digits and dashes`);
      built.tickers.push(fn);
      // one loop that declares a caster makes them all count as casters, as before; the loop keeps its own flag too
      if (o.shadows === true) built.tickerShadows = true;
      built.loops.push({ run: fn, lite: o.lite, shadows: o.shadows === true, part: o.part ?? null, at: o.at instanceof THREE.Vector3 ? o.at.toArray() : o.at ?? null, far: o.far ?? null });
    },
    ripple(...surfaces) {
      if (surfaces.length === 0) return;
      const run = rippleLoop(surfaces);
      built.tickers.push(run);
      built.loops.push({ run, lite: undefined, shadows: false, part: null, at: null, far: null });
    },
    part(id, objects, o = {}) {
      if (!isId(id)) throw new Error(`Map part id "${id}": latin lower case, digits and dashes, at most 40 characters`);
      if (o.far !== undefined) {
        if (!(o.far > 0 && Number.isFinite(o.far))) throw new Error(`Map part "${id}": far must be a distance in metres above 0 (${o.far})`);
        built.partFar.set(id, o.far);
      }
      for (const obj of Array.isArray(objects) ? objects : [objects as THREE.Object3D]) obj.userData[PART_KEY] = id;
    },
    extraLight(...lights) {
      built.extraLights.push(...lights);
    },
    lamp(x, y, z, r, look) {
      if (![x, y, z, r].every(Number.isFinite) || r <= 0) throw new Error(`Lamp at ${x}, ${y}, ${z}: give a place and a distance above 0 (${r})`);
      const lamp: BuiltScene['lamps'][number] = { at: new THREE.Vector3(x, y, z).add(origin), r, key: inObject };
      if (look !== undefined) {
        const { flicker = 0, power = 1 } = look;
        if (!(flicker >= 0 && flicker <= 1)) throw new Error(`Lamp at ${x}, ${y}, ${z}: flicker from 0 to 1 (${flicker})`);
        if (!(power > 0 && power <= 10)) throw new Error(`Lamp at ${x}, ${y}, ${z}: power above 0, at most 10 (${power})`);
        lamp.look = { color: new THREE.Color(look.color ?? 0xffb060).getHex(), flicker, power };
      }
      built.lamps.push(lamp);
    },
    sound(x, y, z, what, o = {}) {
      const { r = 10, volume = 0.5, every = what === 'drip' ? [3, 9] : null } = o;
      const wrong = (why: string) => new Error(`Sound "${what.slice(0, 60)}" at ${x}, ${y}, ${z}: ${why}`);
      if (![x, y, z, r].every(Number.isFinite) || r <= 0) throw wrong(`give a place and a distance above 0 (${r})`);
      if (!isTone(what) && !/[./:]/.test(what)) throw wrong(`no such noise; there are ${TONES.join(', ')}, or give the address of a file`);
      if (!(volume > 0 && volume <= 1)) throw wrong(`volume above 0, at most 1 (${volume})`);
      const pause: [number, number] | null = every === null ? null : typeof every === 'number' ? [every, every] : [every[0], every[1]];
      if (pause !== null && !(pause[0] > 0 && pause[1] >= pause[0] && Number.isFinite(pause[1]))) throw wrong('every: seconds above 0, the least first');
      built.sounds.push({ at: new THREE.Vector3(x, y, z).add(origin), key: inObject, what, r, volume, every: pause });
    },
    action(a) {
      built.actions.push(a);
    },
    spawn(x, y, z) {
      built.home = new THREE.Vector3(x, y, z).add(origin);
    },
    dollHome(x, y, z) {
      builder.spawn(x, y, z);
    },
    passThrough(...objects) {
      built.skip.push(...objects);
    },
    sight(...objects) {
      for (const o of objects) o.userData[SIGHT] = true;
    },
    object(d, build) {
      if (inObject !== null) throw new Error(`Object "${d.id}" is built inside another object`);
      checkMech(d);
      checkStops(d);
      let def = d;
      if (d.traits !== undefined) {
        const r = declaredTraits(d.traits, { kind: 'piece' }, false);
        if ('error' in r) throw new Error(`Object "${d.id}": ${r.error}`);
        def = { ...d, traits: r.traits };
      }
      const level = levelOf(d.level).def.id;
      pieces.add(d.id, { def, kind: 'thing', level });
      const k = builder.kit(level);
      const before = k.tag;
      k.tag = d.id;
      inObject = d.id;
      try {
        build(k);
      } finally {
        k.tag = before;
        inObject = null;
      }
    },
  };
  registries.set(builder, pieces);

  /**
   * Merge every kit into meshes; call once, after the scene and the GM layer are built. In steps
   * (engine/core/steps.ts): a page runs them in slices of time, `finish` at once.
   */
  function* finishSteps(): Generator<void, BuiltScene, void> {
    if (o.parts !== false) yield* splitByParts();
    for (const l of levels) {
      l.group.add(yield* l.batch.steps(`level-${l.def.id}-static`));
      built.batches.push({ level: l.def.id, parts: l.batch.parts });
    }
    roofGroup.add(yield* roofBatch.steps('roof-static'));
    for (const c of ceilings) {
      c.group.add(yield* c.batch.steps(`${c.group.name}-static`, { castShadow: false }));
      built.batches.push({ level: c.level, parts: c.batch.parts });
      built.ceilings.push(prepareCeiling(c.level, c.group));
    }
    // on a page, the scenery in cells of the ground (engine/scenery-cells.ts); the tools keep it whole
    const cells = o.cells === true ? yield* cellSteps(sceneryBatch, 'scenery-static') : null;
    if (cells) {
      sceneryGroup.add(cells.group);
      for (const c of cells.batches) built.batches.push({ level: null, parts: c.parts });
      built.sceneryCells = cells.group;
    } else {
      sceneryGroup.add(yield* sceneryBatch.steps('scenery-static'));
      built.batches.push({ level: null, parts: sceneryBatch.parts });
    }
    const ours = new Set<THREE.Object3D>([...levels.map((l) => l.group), roofGroup, sceneryGroup, picking]);
    built.own = scene.children.filter((c) => !ours.has(c));
    return built;
  }
  const finish = (): BuiltScene => drain(finishSteps());

  /**
   * The level kits' static that lies inside a map part goes into a batch of that part (`level-<id>-static-<part>`,
   * tagged like the scene's own part groups), so the engine's batch hides with the parts too. A piece moves whole or
   * stays; the parts' boxes do not change, since everything moved lies inside one.
   */
  function* splitByParts(): Generator<void, void, void> {
    scene.updateMatrixWorld(true);
    const parts = mapParts(scene);
    if (!parts.length) return;
    for (const l of levels) {
      const inv = l.group.matrixWorld.clone().invert();
      const local = parts.map((p) => ({ id: p.id, box: new THREE.Box3(new THREE.Vector3(...p.min), new THREE.Vector3(...p.max)).applyMatrix4(inv) }));
      const moved = l.batch.split((box) => smallestHolder(local, box));
      for (const id of [...moved.keys()].sort()) {
        const batch = moved.get(id)!;
        const group = yield* batch.steps(`level-${l.def.id}-static-${id}`);
        group.userData = { [PART_KEY]: id, level: l.def.id };
        l.group.add(group);
        built.batches.push({ level: l.def.id, parts: batch.parts });
      }
    }
  }

  return { builder, finish, finishSteps };
}
