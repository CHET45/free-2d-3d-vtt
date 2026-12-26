// One figurine on the scene: its nodes, its glide to where the table says it stands, and the pose that
// effects give it for one frame.
//
//   root     the glided feet, the height over the floor and this frame's carry (world); the root never rotates
//   ├─ base  the disc with the notch at the facing, laid on the surface; hidden while a pose hides the chrome
//   ├─ drop  off a floor or high over it: the thin line from the feet straight down and the spot where it meets the surface below
//   └─ surface  the turn from +Y onto the normal under the feet (none on a floor)
//      └─ offset   this frame's body offset (world axes, written in the frame of the surface)
//         └─ turn     the facing about the normal, or the screen's heading for a card, plus the pose yaw
//            └─ lean     pose pitch and roll; a card on a floor also leans back with the camera; one that has fallen lies down
//               └─ body     pose scale
//                  └─ the visual, which carries the scale of the look and sits on the base

import * as THREE from 'three';
import { HUMAN_HEIGHT, baseRadius } from '../../../shared/figure.ts';
import type { Vec3 } from '../../../shared/model.ts';
import { FLOOR_Y, UP, surfaceQuat } from '../../../shared/surface.ts';
import { FT } from '../../../shared/units.ts';
import type { Skin, VisualMetrics, VisualSlot } from '../figure/types.ts';
import { BARE_COLOR, BASE_HEIGHT, GHOST_OPACITY, createBase } from './chrome.ts';
import { DROP_SHORTEST, dropLength, glideFactor, shortestAngle, wrapAngle } from './math.ts';
import {
  addCarry, addMove, addTint, addTurn, copyPose, fadeBy, hideChrome, identityPose, isPosed, openPose, scaleBy, tintOf,
} from './pose.ts';
import type { PoseValues } from './pose.ts';
import type { AnchorName, TokenDisplay, TokenHandle, TokenPose } from './types.ts';

/** The frame counter of the layer. A pose belongs to the frame it was written in. */
export interface FrameClock { frame: number }

export interface TokenView {
  readonly root: THREE.Group;
  readonly handle: TokenHandle;
  /** Where the token stands on its floor: the glided feet, height and pose excluded. Live; do not change it. */
  readonly stand: THREE.Vector3;
  readonly display: TokenDisplay;
  readonly slot: VisualSlot | null;
  /** The pose drawn last differed from rest. */
  readonly posed: boolean;
  /** False while the pose drawn last hid the base and the plate. */
  readonly chrome: boolean;
  readonly shown: boolean;
  /** Radius of the base disc, metres. */
  readonly radius: number;
  /** How high over its floor it is drawn now, metres. */
  readonly lift: number;
  /** The unit normal under the feet as drawn now, a glide included. Live; do not change it. */
  readonly up: THREE.Vector3;
  /**
   * The height that says which level the token belongs to: its feet on a floor; off a floor, the surface below where
   * it goes (the end of its drop line), or its feet when there is nothing below.
   */
  readonly levelY: number;
  /** The visual of this token, from now on. The view disposes it. */
  attach(slot: VisualSlot): void;
  /** Everything but the position, which goes through `moveTo`. */
  setDisplay(d: TokenDisplay): void;
  setShown(on: boolean): void;
  setQuality(high: boolean): void;
  /** `snap`: no glide. A jump across the scene never glides. `up`: the normal under the feet, +Y when absent. */
  moveTo(p: Vec3, ry: number, snap: boolean, up?: Readonly<Vec3>): void;
  /** The token in hand: it is where the hand is, at once. */
  put(p: THREE.Vector3, ry: number, up?: Readonly<Vec3>): void;
  /** One frame of a path: the token is here at once, on this normal; the surface below is looked for again after a stretch. */
  trace(p: Readonly<Vec3>, ry: number, up: Readonly<Vec3>): void;
  /** The glide. True while it moved. */
  step(dt: number): boolean;
  /**
   * The pose of the current frame onto the nodes. `azimuth`, `tilt`: what turns a card on a floor to the screen in this
   * frame; `axis`: the camera's own Z axis (world), which turns a card on a wall or a ceiling about its normal.
   */
  applyPose(azimuth: number, tilt: number, axis?: THREE.Vector3): void;
  dispose(): void;
}

const GLIDE_RATE = 12;
const TURN_RATE = 10;
/** Closer than this the glide is over: metres, radians. */
const ARRIVED = 0.001;
/** A move longer than this, metres, is a reload or a new scene, not a walk. */
const JUMP = 25;
/** A figure fainter than this is not drawn at all. */
const FAINTEST = 0.02;
/** The surface below a figurine off a floor is looked for from this far off its own surface, metres. */
const DROP_PROBE = 0.05;
/** On a path the surface below is looked for again after this many metres, or a turn of the normal by this much (1 − cos). */
const REPROBE = 0.25;
const REPROBE_TURN = 0.02;
/** The spot of a drop line lies this high over the surface below, and is this big against the base. */
const SPOT_LIFT = 0.02;
const SPOT_SIZE = 0.8;
/** Drawn over the scene like the rings, under the distance read-out. */
const DROP_ORDER = 9;
/** One that has fallen is this much darker, towards this. */
const DOWN_SHADE = 0.55;
const DOWN_COLOR = new THREE.Color('#26292c');
/** A turn of the surface smaller than this is no turn: the frame of a floor. */
const FLAT = 1e-9;

/** Finds the surface below a world point, looked for from `reach` metres above it. */
export type GroundBelow = (p: THREE.Vector3, reach: number) => THREE.Vector3 | null;

interface Drop {
  readonly group: THREE.Group;
  readonly line: THREE.Line;
  readonly spot: THREE.Mesh;
  dispose(): void;
}

/** The thin line and the spot of a figurine off a floor, under its root: the line runs from the feet one metre down -Y. */
function createDrop(): Drop {
  const group = new THREE.Group();
  group.name = 'token-drop';
  const overlay = <T extends THREE.Material>(m: T): T => Object.assign(m, { depthTest: false, depthWrite: false, transparent: true, toneMapped: false });
  const lineGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]);
  const lineMaterial = overlay(new THREE.LineBasicMaterial({ color: 0xffffff, opacity: 0.7 }));
  const line = new THREE.Line(lineGeometry, lineMaterial);
  // the line is scaled to the drop: its bounding sphere would not follow
  line.frustumCulled = false;
  const spotGeometry = new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2);
  const spotMaterial = overlay(new THREE.MeshBasicMaterial({ color: 0x000000, opacity: 0.45, side: THREE.DoubleSide }));
  const spot = new THREE.Mesh(spotGeometry, spotMaterial);
  for (const part of [line, spot]) {
    part.renderOrder = DROP_ORDER;
    group.add(part);
  }
  group.visible = false;
  return {
    group,
    line,
    spot,
    dispose() {
      group.removeFromParent();
      lineGeometry.dispose();
      lineMaterial.dispose();
      spotGeometry.dispose();
      spotMaterial.dispose();
    },
  };
}

const REST: Readonly<PoseValues> = Object.freeze(identityPose());

/** The measures of a human-height doll: what a token answers with before its visual is built. */
function bareMetrics(scale: number): VisualMetrics {
  return {
    height: HUMAN_HEIGHT * scale + BASE_HEIGHT,
    chest: 1.0 * scale + BASE_HEIGHT,
    head: 1.55 * scale + BASE_HEIGHT,
    hand: [-0.25 * scale, 1.2 * scale + BASE_HEIGHT, 0],
    radius: 0.3 * scale,
  };
}

const lookKey = (d: TokenDisplay) => JSON.stringify([d.look, d.monogram, d.portrait]);

/** `ground`: where a figurine off a floor drops its line; without it no line is drawn. */
export function createTokenView(first: TokenDisplay, clock: FrameClock, ground?: GroundBelow): TokenView {
  const group = (name: string) => Object.assign(new THREE.Group(), { name });
  const root = group(`token-${first.id}`);
  const surface = group('token-surface');
  const offset = group('token-offset');
  const turn = group('token-turn');
  const lean = group('token-lean');
  const body = group('token-body');
  const base = createBase();
  root.add(base.mesh, surface);
  surface.add(offset);
  offset.add(turn);
  turn.add(lean);
  lean.add(body);

  let display = first;
  let key = lookKey(first);
  let slot: VisualSlot | null = null;
  let bare = bareMetrics(first.look?.scale ?? 1);
  let radius = 0.3;
  let alive = true;
  let shown = true;
  let quality = true;

  const stand = new THREE.Vector3(first.p[0], first.p[1], first.p[2]);
  const target = stand.clone();
  let ry = first.ry;
  let targetRy = first.ry;
  const liftOf = (d: TokenDisplay): number => (d.high ?? 0) * FT;
  /** Over the floor now, and where it goes, metres. */
  let lift = liftOf(first);
  let liftTo = lift;
  let gliding = false;
  /** The turn of the surface drawn now and the one the token goes to; `up` follows the drawn one. */
  const quat = new THREE.Quaternion();
  const targetQuat = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const unturn = new THREE.Quaternion();
  const scratch = new THREE.Vector3();
  let targetUp: Readonly<Vec3> = UP;
  /** Height of the surface below where the token goes, for the drop line; null on a floor or with nothing below. */
  let dropTo: number | null = null;
  let drop: Drop | null = null;
  /** Where and on what normal the surface below was looked for last. */
  const probedAt = new THREE.Vector3(Number.NaN, 0, 0);
  const probedUp = new THREE.Vector3(0, 1, 0);

  const syncUp = () => up.set(0, 1, 0).applyQuaternion(quat);
  const aim = (n: Readonly<Vec3>) => {
    targetUp = [n[0], n[1], n[2]];
    targetQuat.fromArray(surfaceQuat(targetUp));
  };
  /** Looks for the surface below where the token goes, once per new place. */
  const findDrop = () => {
    probedAt.copy(target);
    probedUp.set(targetUp[0], targetUp[1], targetUp[2]);
    dropTo = null;
    if (targetUp[1] > FLOOR_Y || !ground) return;
    // off its own surface first, so that a ceiling or a wall does not find itself
    scratch.set(target.x + targetUp[0] * DROP_PROBE, target.y + targetUp[1] * DROP_PROBE, target.z + targetUp[2] * DROP_PROBE);
    dropTo = ground(scratch, 0)?.y ?? null;
  };
  aim(first.up ?? UP);
  quat.copy(targetQuat);
  syncUp();
  const yaw = new THREE.Quaternion();
  const AXIS_Y = new THREE.Vector3(0, 1, 0);
  /** The base lies on the surface with its notch at the facing; on a floor that is a turn about +Y alone. */
  const layBase = (flat: boolean) => {
    if (flat) base.mesh.rotation.set(0, ry, 0);
    else base.mesh.quaternion.copy(quat).multiply(yaw.setFromAxisAngle(AXIS_Y, ry));
  };

  /** What effects wrote, and the copy of it that the last drawn frame showed. */
  const current = identityPose();
  const applied = identityPose();
  let posed = false;
  let chrome = true;

  const skin: Skin = { opacity: 1, tint: new THREE.Color(1, 1, 1), tintAmount: 0 };
  /** What the visual was told last; a new visual starts neutral. */
  const told = { opacity: 1, r: 1, g: 1, b: 1, amount: 0 };
  const tint = { r: 1, g: 1, b: 1 };
  const colour = new THREE.Color();

  const dress = () => {
    const look = display.look;
    radius = look ? baseRadius(look) : 0.3;
    base.set(look?.color ?? BARE_COLOR, radius, display.hidden);
  };
  dress();
  root.position.copy(stand);
  surface.quaternion.copy(quat);
  layBase(1 - Math.abs(quat.w) < FLAT);
  turn.rotation.y = ry;
  findDrop();

  const metrics = (): VisualMetrics => slot?.metrics ?? bare;
  /** The pose a question about "where is it drawn" is answered with: this frame's once written, else the one drawn last. */
  const drawn = (): Readonly<PoseValues> => (current.frame === clock.frame ? current : applied);

  /** It lies where it stood. A rig is posed by its states, and stays as they say. */
  const lies = (): boolean => display.down === true && slot?.kind !== 'rig';
  /** How high over its floor the top of one that lies is. */
  const lying = (m: VisualMetrics): number => Math.min(m.height, 2 * m.radius + BASE_HEIGHT);

  const anchor = (name: AnchorName, out: THREE.Vector3, withPose = true): THREE.Vector3 => {
    const m = metrics();
    const v = withPose ? drawn() : REST;
    let x = 0;
    let y = 0;
    let z = 0;
    if (name === 'chest') y = m.chest;
    else if (name === 'head') y = m.head;
    else if (name === 'top') y = m.height;
    else if (name === 'hand') [x, y, z] = m.hand;
    if (lies() && name !== 'feet') {
      x = z = 0;
      y = name === 'top' ? lying(m) : lying(m) / 2;
    }
    x *= v.sx;
    y *= v.sy;
    z *= v.sz;
    // the facing, for a card too: an anchor is the same point on every screen
    const angle = ry + v.yaw;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    // in the frame of the surface, then turned onto it
    out.set(x * cos + z * sin, y, -x * sin + z * cos).applyQuaternion(quat);
    return out.set(stand.x + v.cx + v.ox + out.x, stand.y + lift + v.cy + v.oy + out.y, stand.z + v.cz + v.oz + out.z);
  };

  const write = (): PoseValues | null => {
    if (!alive) return null;
    openPose(current, clock.frame);
    return current;
  };
  const pose: TokenPose = {
    carry(x, y, z) {
      const v = write();
      if (v) addCarry(v, x, y, z);
    },
    move(x, y, z) {
      const v = write();
      if (v) addMove(v, x, y, z);
    },
    turn(yaw, pitch, roll) {
      const v = write();
      if (v) addTurn(v, yaw, pitch, roll);
    },
    scale(x, y, z) {
      const v = write();
      if (v) scaleBy(v, x, y, z);
    },
    fade(opacity) {
      const v = write();
      if (v) fadeBy(v, opacity);
    },
    tint(color, amount) {
      const v = write();
      if (!v) return;
      colour.set(color);
      addTint(v, colour.r, colour.g, colour.b, amount);
    },
    hideChrome() {
      const v = write();
      if (v) hideChrome(v);
    },
  };

  const handle: TokenHandle = {
    id: first.id,
    get char() { return display.char; },
    get alive() { return alive; },
    get visible() { return alive && shown; },
    get height() { return lies() ? lying(metrics()) : metrics().height; },
    get radius() { return radius; },
    get kind() { return slot?.kind ?? 'pawn'; },
    facing: () => ry,
    feet: (out, withPose = true) => (withPose ? anchor('feet', out) : out.copy(stand)),
    lift: () => lift,
    anchor,
    up: (out) => out.copy(up),
    pose: () => pose,
    drawn: () => (alive ? body : null),
  };

  const tellQuality = () => slot?.setQuality(quality && !display.hidden);

  return {
    root,
    handle,
    stand,
    get display() { return display; },
    get slot() { return slot; },
    get posed() { return posed; },
    get chrome() { return chrome; },
    get shown() { return shown; },
    get radius() { return radius; },
    get lift() { return lift; },
    up,
    get levelY() { return dropTo ?? stand.y; },

    attach(next) {
      if (!alive) {
        next.dispose();
        return;
      }
      slot?.object.removeFromParent();
      slot?.dispose();
      slot = next;
      body.add(next.object);
      Object.assign(told, { opacity: 1, r: 1, g: 1, b: 1, amount: 0 });
      tellQuality();
    },

    setDisplay(d) {
      const before = display;
      display = d;
      const next = lookKey(d);
      if (next !== key) {
        key = next;
        bare = bareMetrics(d.look?.scale ?? 1);
        slot?.setLook(d.look, { name: d.monogram, portrait: d.portrait });
      }
      dress();
      liftTo = liftOf(d);
      gliding ||= lift !== liftTo;
      if (before.hidden !== d.hidden) tellQuality();
    },

    setShown(on) {
      shown = on;
      root.visible = on && alive;
    },

    setQuality(high) {
      if (high === quality) return;
      quality = high;
      tellQuality();
    },

    moveTo(p, facing, snap, n = UP) {
      const placeChanged = target.x !== p[0] || target.y !== p[1] || target.z !== p[2]
        || n[0] !== targetUp[0] || n[1] !== targetUp[1] || n[2] !== targetUp[2];
      target.set(p[0], p[1], p[2]);
      targetRy = facing;
      aim(n);
      if (placeChanged) findDrop();
      if (snap || stand.distanceTo(target) > JUMP) {
        stand.copy(target);
        ry = targetRy;
        quat.copy(targetQuat);
        syncUp();
        lift = liftTo;
        gliding = false;
        return;
      }
      gliding = lift !== liftTo || !stand.equals(target) || ry !== targetRy || quat.angleTo(targetQuat) > ARRIVED;
    },

    put(p, facing, n = UP) {
      stand.copy(p);
      target.copy(p);
      ry = targetRy = facing;
      aim(n);
      quat.copy(targetQuat);
      syncUp();
      findDrop();
      gliding = lift !== liftTo;
    },

    trace(p, facing, n) {
      stand.set(p[0], p[1], p[2]);
      target.copy(stand);
      ry = targetRy = facing;
      aim(n);
      quat.copy(targetQuat);
      syncUp();
      gliding = lift !== liftTo;
      const turned = 1 - (probedUp.x * n[0] + probedUp.y * n[1] + probedUp.z * n[2]) > REPROBE_TURN;
      if (!(stand.distanceTo(probedAt) <= REPROBE) || turned) findDrop();
    },

    step(dt) {
      if (!gliding) return false;
      stand.lerp(target, glideFactor(dt, GLIDE_RATE));
      const there = stand.distanceTo(target) < ARRIVED;
      if (there) stand.copy(target);
      const left = shortestAngle(ry, targetRy);
      const faced = Math.abs(left) < ARRIVED;
      ry = faced ? targetRy : wrapAngle(ry + left * glideFactor(dt, TURN_RATE));
      quat.slerp(targetQuat, glideFactor(dt, TURN_RATE));
      const laid = quat.angleTo(targetQuat) < ARRIVED;
      if (laid) quat.copy(targetQuat);
      syncUp();
      lift = Math.abs(lift - liftTo) < ARRIVED ? liftTo : lift + (liftTo - lift) * glideFactor(dt, GLIDE_RATE);
      gliding = !(there && faced && laid && lift === liftTo);
      return true;
    },

    applyPose(azimuth, tilt, axis) {
      if (!alive) return;
      const v: Readonly<PoseValues> = current.frame === clock.frame ? current : REST;
      const card = slot?.billboard === true;
      const flat = 1 - Math.abs(quat.w) < FLAT;
      root.position.set(stand.x + v.cx, stand.y + lift + v.cy, stand.z + v.cz);
      surface.quaternion.copy(quat);
      layBase(flat);
      // A hanging rig's token point is its support/grip, not its soles. Keep rings there, but no floating floor disc
      // or floor-to-ceiling drop line through the creature. Ordinary figurines keep their surface chrome.
      const hangingRig = slot?.kind === 'rig' && up.y < 0.5;
      base.mesh.visible = v.chrome && !hangingRig;
      // the offset is in world axes; the nodes under the surface are in its frame
      offset.position.set(v.ox, v.oy, v.oz);
      if (!flat) offset.position.applyQuaternion(unturn.copy(quat).invert());
      let heading = azimuth;
      if (card && !flat && axis) {
        // the camera's axis in the frame of the surface: the card turns about the normal to face it
        scratch.copy(axis).applyQuaternion(unturn.copy(quat).invert());
        heading = Math.atan2(scratch.x, scratch.z);
      }
      turn.rotation.y = (card ? heading : ry) + v.yaw;
      lean.rotation.x = v.pitch - (card && flat ? tilt : 0);
      lean.rotation.z = v.roll;
      body.scale.set(v.sx, v.sy, v.sz);
      const m = metrics();
      if (lies()) {
        // a card falls on its side, facing the screen still; a doll on its back; its middle over its spot
        if (card) lean.rotation.z -= Math.PI / 2;
        else lean.rotation.x -= Math.PI / 2;
        lean.position.y = lying(m) / 2;
        body.position.y = -m.height * v.sy / 2;
      } else lean.position.y = body.position.y = 0;
      body.visible = v.opacity >= FAINTEST;

      const opacity = (display.hidden ? GHOST_OPACITY : 1) * v.opacity;
      let amount = tintOf(v, tint);
      if (amount === 0 && lies()) {
        amount = DOWN_SHADE;
        tint.r = DOWN_COLOR.r;
        tint.g = DOWN_COLOR.g;
        tint.b = DOWN_COLOR.b;
      }
      const sameTint = amount === told.amount && (amount === 0 || (tint.r === told.r && tint.g === told.g && tint.b === told.b));
      if (slot && (opacity !== told.opacity || !sameTint)) {
        skin.opacity = opacity;
        skin.tintAmount = amount;
        if (amount > 0) skin.tint.setRGB(tint.r, tint.g, tint.b);
        slot.setSkin(skin);
        Object.assign(told, { opacity, amount });
        if (amount > 0) Object.assign(told, tint);
      }

      copyPose(applied, v);
      chrome = v.chrome;
      posed = isPosed(v, clock.frame);

      // the drop line: from the feet of a figurine off a floor down to the surface below where it goes, of one high over its floor to that floor
      const length = up.y > FLOOR_Y ? (lift >= DROP_SHORTEST ? lift : null) : dropLength([root.position.x, root.position.y, root.position.z], [up.x, up.y, up.z], dropTo);
      if (length !== null && v.chrome && !hangingRig) {
        drop ??= createDrop();
        if (!drop.group.parent) root.add(drop.group);
        drop.group.visible = true;
        drop.line.scale.set(1, length, 1);
        drop.spot.position.set(0, SPOT_LIFT - length, 0);
        drop.spot.scale.setScalar(radius * SPOT_SIZE);
      } else if (drop) {
        drop.group.visible = false;
      }
    },

    dispose() {
      if (!alive) return;
      alive = false;
      gliding = false;
      root.removeFromParent();
      root.visible = false;
      slot?.object.removeFromParent();
      slot?.dispose();
      slot = null;
      base.dispose();
      drop?.dispose();
      drop = null;
      // a token that is gone answers with where it stood, without the pose of its last frame
      copyPose(current, REST);
      copyPose(applied, REST);
      posed = false;
      chrome = true;
    },
  };
}
