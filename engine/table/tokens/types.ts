// The figurines of a scene as the rest of the page meets them: what the manager is fed, what it needs
// from the app, and what the animation runtime may do to one figurine.

import type { RingWay } from '../state/stride.ts';
import type * as THREE from 'three';
import type { InputHandler, InputMode, Pointer } from '../../input-core.ts';
import type { Look } from '../../../shared/figure.ts';
import type { AssetId, Id, TokenAct, TokenPath, TokenState, Vec3 } from '../../../shared/model.ts';
import type { SummonView, Wounds } from '../../../shared/view.ts';
import type { RigFactory, RigFrame } from '../figure/rig-contract.ts';
import type { VisualInfo, VisualKind } from '../figure/types.ts';

/** How much of the name plates is shown: every plate, by state and distance, or only under the pointer. */
export type PlateMode = 'all' | 'auto' | 'hover';

/** A rectangle of the canvas, pixels from its corner. */
export interface ScreenBox { x0: number; y0: number; x1: number; y1: number }

/** What the manager needs to draw one token. Built from the store; the manager never sees the store. */
export interface TokenDisplay {
  id: Id;
  char: Id;
  /** Plate text: token.label ?? character name; '…' while the card is missing. */
  name: string;
  /** The character's name: source of the monogram card, shared by all tokens of a template. */
  monogram: string;
  subtitle: string;
  /** null: the character card has not arrived yet: a grey pawn. */
  look: Look | null;
  portrait: AssetId | null;
  p: Vec3;
  /** Feet it stands over its floor on a raised flat map (Token.height), where `p` is on the floor; absent: on it. */
  high?: number;
  /** Radians about `up`. */
  ry: number;
  /** The unit normal under the feet; absent on a floor (+Y). */
  up?: Vec3;
  /** The way of the last move on the server clock; `p`, `ry` and `up` are its end. Absent without one. */
  path?: TokenPath;
  /** Lasting states and the current act: a rig plays them; a plain figurine draws nothing for them. Absent: none. */
  states?: TokenState[];
  act?: TokenAct;
  /** A figurine a cast summoned (Token.summon): it manifests from `since` and, taken off, goes back into `by`. */
  summon?: SummonView;
  /** Only ever true on the GM's screen. */
  hidden: boolean;
  /** The character is a PC: plate rules, and HP when the GM looks at the table as players do. */
  pc: boolean;
  /** null: this viewer does not know the HP (no bar). */
  hp: { cur: number; max: number; temp: number } | null;
  /** How wounded it is, for a viewer the server tells the step alone (TokenView.wounds). */
  wounds?: Wounds;
  /** No hit point is left, as far as this viewer is told: it is drawn lying and dim. */
  down?: true;
  /** The GM opened its hit points to the players: the plate shows the numbers without a hover. */
  openHp?: true;
  /** On the GM's screen: the players see these numbers; a small mark on the plate says so. */
  hpShown?: true;
  /** The viewer owns the character as a player: drags at once. */
  own: boolean;
  /** The viewer may move and turn it now (owner or GM, players not stopped). */
  canMove: boolean;
  /** Why an own figurine cannot be moved right now, Russian, shown as a hint on a try; null otherwise. */
  blocked: string | null;
}

/** The slice of the app the manager needs. */
export interface TokenHost {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  labelLayer: HTMLElement;
  lighting: 'day' | 'dusk' | 'night';
  /** `reducedMotion`: a path shows its end at once. */
  device: { coarse: boolean; weak: boolean; reducedMotion?: boolean };
  anisotropy: number;
  assetUrl(id: AssetId): string;
  warm?(object: THREE.Object3D): Promise<unknown>;
  /** How far from the camera the first surface drawn and not looked through is under a screen point, metres; absent: nothing covers a figurine. */
  depthAt?(clientX: number, clientY: number): number;
  /** The floor a figurine can be put on under a screen point; `from`: the arrows lead the one in hand there from this spot, as a drag would. */
  pickGround(clientX: number, clientY: number, from?: THREE.Vector3): THREE.Vector3 | null;
  /** Standable surface straight below a world point, looked for from `reach` metres above it: where a drop line ends. */
  groundBelow?(p: THREE.Vector3, reach: number): THREE.Vector3 | null;
  shownAt(y: number): boolean;
  /** Whether a floor looked at lies between, over the spot: the figurine under it is out of sight and out of reach. */
  covered?(p: { x: number; y: number; z: number }): boolean;
  /** Whether a floor drawn stands before a point: the figurine there is hidden by it, and its plate goes too. */
  veiled?(p: { x: number; y: number; z: number }): boolean;
  /** Whether a shown surface is right under a point: a stair climbs up to a hidden level and stays shown. */
  footing?(p: THREE.Vector3): boolean;
  /**
   * quality: the «Качество» switch. labels: place labels are shown right now. decor: the setting «Декоративная анимация»
   * (absent: on), which a standing rig's idle follows.
   */
  flags(): { quality: boolean; labels: boolean; decor?: boolean };
  /** Start and end an exclusive input mode (the carry). */
  enterMode(mode: InputMode): void;
  leaveMode(id: string): void;
  hint(text: string): void;
  markDirty(): void;
  /** The server clock, ms (`table.clock`): what paths play on. Without it, the local clock. */
  now?(): number;
  /** The rig the scene offers under this id; absent: the scene offers none. */
  rig?(id: string): RigFactory | null;
  /** A rig threw on its frame and is given no more of them on this page. */
  broke?(what: string, err: unknown): void;
  /** Where an object an act aims at is this frame, world metres; absent or null: this page does not know it. */
  objectPoint?(id: Id): Vec3 | null;
  /** The arrows led a figurine's spot to a world point: the camera keeps it in sight. */
  follow?(p: THREE.Vector3): void;
}

/** This frame's pose of one figurine. Every call adds to what other effects wrote in the same frame. A pose lasts one frame. */
export interface TokenPose {
  /** Moves the whole token for this frame: body, base disc, rings and plate. World metres. Only a relocation uses it. */
  carry(x: number, y: number, z: number): void;
  /** World metres. The body only; base disc and plate stay where the token stands. */
  move(x: number, y: number, z: number): void;
  /** Radians. Yaw adds to the facing; pitch leans forward (+) or back (−); roll leans sideways. */
  turn(yaw: number, pitch?: number, roll?: number): void;
  /** Multiplies the size about the feet. */
  scale(x: number, y: number, z: number): void;
  /** Multiplies the opacity; a product under 0.02 hides the figure. */
  fade(opacity: number): void;
  /** Mixes the figure towards a colour; amounts add up to at most 1. */
  tint(color: THREE.ColorRepresentation, amount: number): void;
  /** Hides the base disc and the plate too. */
  hideChrome(): void;
}

/** What the animation runtime and aiming need from one figurine. A stand-in on a test stage implements exactly this. */
export interface TokenActor {
  readonly id: Id;
  /** Drawn and pickable right now (not on a hidden level, not hidden from this view). */
  readonly visible: boolean;
  /** Metres above the floor, Look.scale applied. */
  readonly height: number;
  /** Radius of the base disc, metres. */
  readonly radius: number;
  /**
   * What is drawn now. A 'standee' turns to the screen instead of to its facing, so an effect must not turn it
   * to an aim. A stand-in answers 'pawn'.
   */
  readonly kind: VisualKind;
  /** Radians; forward is (sin ry, 0, cos ry). Pose excluded. */
  facing(): number;
  /**
   * Feet. `posed` (default true): where the figure is drawn, its height over the floor, carry and move included.
   * false: where the token stands on its floor, glide included, height and pose excluded.
   */
  feet(out: THREE.Vector3, posed?: boolean): THREE.Vector3;
  /** How high over that floor it is drawn now, metres (Token.height); absent: on it. */
  lift?(): number;
  /** The accumulator of the current frame. */
  pose(): TokenPose;
  /**
   * The node whose subtree draws the figure, with its pose and, for a card, its turn to the screen: for effects that
   * trace the figure's own shape. Read only: an effect never adds to it, moves it or changes its materials; it may
   * refresh world matrices. Null when nothing is drawn (the token is gone). Absent on actors that cannot lend one.
   */
  drawn?(): THREE.Object3D | null;
}

export type AnchorName = 'feet' | 'chest' | 'head' | 'top' | 'hand';

export interface TokenHandle extends TokenActor {
  readonly char: Id;
  /** False once the token is gone; positions then keep answering with the last known values, pose() does nothing. */
  readonly alive: boolean;
  anchor(name: AnchorName, out: THREE.Vector3, posed?: boolean): THREE.Vector3;
  /** The unit normal under the feet as drawn now, a glide included: +Y on a floor. */
  up(out: THREE.Vector3): THREE.Vector3;
}

/** A set of figurines as the animation runtime and aiming see it. The manager satisfies it; so does a test stage. */
export interface TokenActors {
  handle(id: Id): TokenActor | null;
  handles(): TokenActor[];
  /** Front-most figurine under a screen point; changes nothing. */
  pick(clientX: number, clientY: number, filter?: (h: TokenActor) => boolean): Id | null;
  /** Thin rings on a set of figurines, by named group ('aim'). An empty list clears the group. */
  mark(group: string, ids: Iterable<Id>, color?: number): void;
}

export interface TokenManagerOptions {
  /** 'auto' on the players' page, 'all' on the GM page. */
  plateMode?: PlateMode;
  /** The user picked or dropped the selection with the pointer or Escape. Never fired by setSelected. */
  onSelect(id: Id | null): void;
  /** A drag, a carry or a turn of this token began. */
  onGrab(id: Id): void;
  /**
   * The user moved or turned the token in hand. Non-final calls come at most every 120 ms; the final call comes at once,
   * always. `up`: the surface at `p` ([0, 1, 0] for a floor, where every drag puts a figurine); absent for a turn in place.
   */
  onMove(id: Id, p: Vec3, ry: number, final: boolean, up?: Vec3): void;
  /**
   * The grab was cancelled after moves went out: the token goes back to `p`, where it was taken, unless somebody else put
   * it elsewhere meanwhile.
   */
  onBack(id: Id, p: Vec3, ry: number, up: Vec3): void;
  /** The grab ended without a move: cancelled, put back. */
  onRelease(id: Id): void;
  /** Whether a drag takes this figurine of the GM's at once though another is selected (one of a group). */
  grip?(id: Id): boolean;
  /** A look could not be shown as asked (only for tokens with `canMove`), or the scene is heavy (id null on the GM page). Once per token and cause. */
  onProblem?(id: Id | null, message: string): void;
}

export interface TokenManager extends TokenActors {
  /** Replace the whole set (a snapshot). Compared by id: unchanged tokens keep their objects; nothing animates. */
  sync(list: TokenDisplay[]): void;
  /** Add or update one token; only what changed is rebuilt. */
  upsert(d: TokenDisplay): void;
  /**
   * Position, facing and surface only. Ignored for the token in hand. `snap`: no glide and no lift. `up` absent: a floor.
   * `path`: the token goes to `p` along it on the server clock (at once to the end when it is over); a move without a
   * path after one is drawn at once, without a glide.
   */
  move(id: Id, p: Vec3, ry: number, o?: { snap?: boolean; up?: Vec3; path?: TokenPath }): void;
  remove(id: Id): void;
  /** Whether its name may stand by it here now: not while an effect took its plate or a floor hides it. What else stands by a figurine asks this. */
  named(id: Id): boolean;
  /** The plates to be read on this frame, CSS pixels of the label layer. */
  plates(): ReadonlyArray<{ id: Id; x: number; y: number; w: number; h: number }>;
  /** The selection lives in the store; this mirrors it. */
  setSelected(id: Id | null): void;
  /** Whose turn it is in the order of turns this viewer was sent. */
  setTurn(id: Id | null): void;
  selected(): Id | null;
  /** The input layer of the figurines, registered with order 100. */
  readonly layer: InputHandler;
  /** A drag in progress returns to its start. True when there was one. */
  cancelDrag(): boolean;
  /** An arrow (`dx` right, `dy` down the screen) for the selected or carried figurine: one step of its spot (pointer.ts). */
  keyStep(dx: number, dy: number): boolean;
  /** Enter: the figurine the arrows lead is put down. */
  keyPlace(): boolean;
  /** Another window has the keys, or the tab is hidden: a figurine the arrows moved goes back. True when there was one. */
  keysGone(): boolean;
  /** Where the finger carrying a figurine is, client pixels, and where it pressed (one object through a drag); null without one. */
  dragFinger(): { x: number; y: number; from: { x: number; y: number } } | null;
  /** The camera moved under that finger: the figurine goes on to the floor under it now. */
  dragAgain(): void;
  /** Drops the selection. True when there was one. */
  clearSelection(): boolean;
  /** The pointer left the canvas: clear the hover. */
  pointerLeft(): void;
  /** Where the figurines the viewer can take hold of stand on the canvas now. */
  graspable(width: number, height: number): ScreenBox[];
  /** What a click on the door under a pointer does, null where no door is: beyond its own edge a figurine leaves it the click and the hover. */
  setDoors(fn: ((p: Pointer) => (() => void) | null) | null): void;
  /** Token being dragged, carried or turned, or null. */
  inHand(): Id | null;
  /** One more line in the distance read-out of a move, or null for none; `warn` draws it amber (the ring of speed). */
  measureNote(text: string | null, warn?: boolean, way?: RingWay): void;
  handle(id: Id): TokenHandle | null;
  handles(): TokenHandle[];
  /**
   * A translucent figurine on a translucent base: for the place mode, and (`pale`: mixed with a grey) for one a player
   * remembers under the fog of war. The caller adds, moves and disposes it.
   */
  ghost(look: Look, info?: VisualInfo, pale?: { color: number; amount: number; opacity: number }): { object: THREE.Object3D; dispose(): void };
  setPlateMode(mode: PlateMode): void;
  /** Hides every token and plate and stops picking. */
  setEnabled(on: boolean): void;
  /** Follows the «Качество» switch. */
  setQuality(high: boolean): void;
  /** A level switch changed. */
  refreshVisibility(): void;
  /** After a reconnect: retry downloads that failed because of the network. */
  retryFailed(): void;
  /** Once per frame before the decision to draw; true when a redraw is needed. Opens a new pose frame. */
  step(dt: number): boolean;
  /**
   * After a step that asked for a frame: whether that frame needs the sun's shadow pass. False only when what moved was
   * rigs that cast no shadow (the frame hook's `shadows`).
   */
  castsLast(): boolean;
  /** The frame a rig figurine's rig was given last, and the count of its frames; null for another kind. For debugging. */
  rigFrame(id: Id): { frame: RigFrame | null; frames: number } | null;
  /** Where a rig figurine's own hand holds a carried thing, as its rig drew it last (world); null for another kind or before its first frame. */
  rigHand(id: Id): [number, number, number] | null;
  /** Whether the figurine is drawn as a flat picture that turns to the camera (a standee). */
  isCard(id: Id): boolean;
  /** On drawn frames, after the camera is final. */
  place(width: number, height: number): void;
  stats(): { tokens: number; drawCalls: number; triangles: number; textureBytes: number };
  dispose(): void;
}
