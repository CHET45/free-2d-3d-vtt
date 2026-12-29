// The figurines of one page: the set the table describes, what is drawn for each of them, and the chrome around
// them (rings, plates, the distance read-out). The manager never sees the store: it is fed what to draw and says
// through its callbacks what the user did.

import * as THREE from 'three';
import { baseRadius } from '../../../shared/figure.ts';
import type { ActTarget, Id, TokenPath, Vec3 } from '../../../shared/model.ts';
import { pathRuns, placeOnPath, samePath } from '../../../shared/path.ts';
import { rigStates, sameAct, sameStates } from '../../../shared/rig.ts';
import { sameUp } from '../../../shared/surface.ts';
import { createVisualSlot } from '../figure/visual.ts';
import type { Skin, VisualEnv, VisualSlot } from '../figure/types.ts';
import { BARE_COLOR, BASE_TRIANGLES, GHOST_OPACITY, createBase, createRings } from './chrome.ts';
import type { RingSpot } from './chrome.ts';
import { billboardAngles, plateLevel, TILT_MOST } from './math.ts';
import { createMoveMeasure } from './measure.ts';
import { pickToken, screenBox, type PickHit } from './pick.ts';
import type { PickItem } from './pick.ts';
import { createPlates } from './plates.ts';
import type { PlateData, PlateItem } from './plates.ts';
import type { Pointer } from '../../input-core.ts';
import { createPointer } from './pointer.ts';
import { cameraAhead } from './screen.ts';
import type { MeasureRequest, PointerToken } from './pointer.ts';
import type { Rig, RigFrame } from '../figure/rig-contract.ts';
import { RIG_SETTLE_MS, cameraView, castsShadow, inView, rigFrame, rigWants } from './rig-tick.ts';
import type { PlateMode, ScreenBox, TokenActor, TokenDisplay, TokenHost, TokenManager, TokenManagerOptions } from './types.ts';
import { createTokenView } from './view.ts';
import { RETURN_MS, manifestAt, manifestRuns, returnAt } from './manifest.ts';
import type { SpiritFrame } from './manifest.ts';
import type { FrameClock, TokenView } from './view.ts';
import { locale, t } from '../../../shared/i18n.ts';

/** Visuals are made in `step` for at most this long per frame, so that a snapshot of forty fills in over a few frames. */
const SLOT_BUDGET_MS = 6;
/** How far a near miss still picks a figurine: a mouse, a finger. */
const MOUSE_SLACK = 8;
const TOUCH_SLACK = 18;
/** A plate sits this high over the top of its figure, metres. */
const PLATE_RISE = 0.18;
/** The read-out over a bare spot sits this high over the floor, metres. */
const SPOT_RISE = 0.35;
/** Pixels between a plate and the read-out over it. */
const LABEL_GAP = 6;
/** Rings of a group that was given no colour: the accent of the engine. */
const MARK_COLOR = 0xc8644a;
/** What the GM is warned about: draw calls and triangles of both passes, bytes of textures. */
const CEILING = { drawCalls: 500, triangles: 1_500_000, textureBytes: 250 * 1024 * 1024 };

interface Entry {
  readonly id: Id;
  readonly view: TokenView;
  /** What the plate shows now. */
  plate: PlateData | null;
  /** Causes of a look not shown as asked that were already reported. */
  readonly told: Set<string>;
  unlisten: () => void;
  /** A move or the hand has taken it from the place its display names: the next display puts it there, even an equal one. */
  astray: boolean;
  /** The way of the last move and where it ends, while the table says the token keeps it; null otherwise. */
  path: TokenPath | null;
  end: { p: Vec3; ry: number; up: Vec3 | undefined } | null;
  /** The path still plays here: each frame puts the token where the server clock has it. */
  playing: boolean;
  /** A rig figurine: something changed since its rig's last frame (it ticks once more even with decor off). */
  rigStale: boolean;
  /** The states of the display as a rig frame reads them. */
  rigStates: Record<string, number>;
  /** The frame its rig was given last, and how many it was given. */
  rigLast: RigFrame | null;
  /** The facing the last frame was built with. */
  rigRy: number;
  /** The server moment the settle window after its last change ends, ms. */
  rigSettle: number;
  /** Its rig cast a shadow on its last frame. */
  rigCast: boolean;
  rigFrames: number;
}

/** A summoned figurine taken off the scene, drawn going back into its caller until the return is over (manifest.ts). */
interface Leaving { readonly e: Entry; readonly t0: number; readonly by: Id | undefined }

interface Ghost {
  readonly turn: THREE.Group;
  readonly lean: THREE.Group;
  readonly slot: VisualSlot;
  dispose(): void;
}

const sameHp = (a: PlateData['hp'], b: PlateData['hp']) =>
  a === b || (a !== null && b !== null && a.cur === b.cur && a.max === b.max && a.temp === b.temp);

const samePlate = (a: PlateData | null, b: PlateData) =>
  a !== null && a.name === b.name && a.subtitle === b.subtitle && a.color === b.color && a.portrait === b.portrait
  && a.hidden === b.hidden && a.problem === b.problem && a.high === b.high && sameHp(a.hp, b.hp)
  && a.wounds === b.wounds && a.down === b.down && a.openHp === b.openHp && a.hpShown === b.hpShown;

const sameLook = (a: TokenDisplay['look'], b: TokenDisplay['look']) => a === b || JSON.stringify(a) === JSON.stringify(b);

const sameSummon = (a: TokenDisplay['summon'], b: TokenDisplay['summon']) =>
  a === b || (a !== undefined && b !== undefined && a.by === b.by && a.since === b.since);

const sameDisplay = (a: TokenDisplay, b: TokenDisplay) =>
  a.char === b.char && a.name === b.name && a.monogram === b.monogram && a.subtitle === b.subtitle
  && a.portrait === b.portrait && a.p[0] === b.p[0] && a.p[1] === b.p[1] && a.p[2] === b.p[2] && a.high === b.high && a.ry === b.ry
  && a.hidden === b.hidden && a.pc === b.pc && a.own === b.own && a.canMove === b.canMove && a.blocked === b.blocked
  && sameHp(a.hp, b.hp) && sameLook(a.look, b.look) && sameUp(a.up, b.up) && samePath(a.path, b.path)
  && a.wounds === b.wounds && a.down === b.down && a.openHp === b.openHp && a.hpShown === b.hpShown
  && sameStates(a.states, b.states) && sameAct(a.act, b.act) && sameSummon(a.summon, b.summon);

/** Russian counts take one form after 1, another after 2 to 4, and the plural of five after the teens whatever their last digit. */
function figurines(n: number): string {
  const tens = n % 100;
  const ones = n % 10;
  if (tens >= 11 && tens <= 14) return t`${n} фигурок`;
  if (ones === 1) return t`${n} фигурка`;
  return ones >= 2 && ones <= 4 ? t`${n} фигурки` : t`${n} фигурок`;
}

const count = (n: number) => n.toLocaleString(locale());

/**
 * The manager of the figurines of a page, and the visual environment it builds them in, for callers that build
 * visuals of their own.
 */
export function createTokenManager(host: TokenHost, o: TokenManagerOptions): TokenManager & { readonly env: VisualEnv } {
  const clock: FrameClock = { frame: 0 };
  const entries = new Map<Id, Entry>();
  /** Tokens still waiting for their visual, oldest first. */
  const queue: Entry[] = [];
  const ghosts = new Set<Ghost>();
  const leaving: Leaving[] = [];
  const marks = new Map<string, { ids: Id[]; color: number }>();
  /** Causes of a heavy scene the GM has heard about. */
  const warned = new Set<string>();

  let dirty = true;
  /** A figure was posed in the frame drawn last: the next one puts it back. */
  let posedLast = false;
  let statsStale = false;
  let disposed = false;
  let enabled = true;
  let plateMode: PlateMode = o.plateMode ?? 'auto';
  let selectedId: Id | null = null;
  let turnId: Id | null = null;
  let hoverId: Id | null = null;
  let handId: Id | null = null;
  let measuring: { id: Id; over: 'figure' | 'spot' } | null = null;

  const env: VisualEnv = {
    assetUrl: (id) => host.assetUrl(id),
    quality: host.flags().quality,
    weak: host.device.weak,
    get lighting() {
      return host.lighting;
    },
    anisotropy: host.anisotropy,
    viewport: new THREE.Vector2(host.canvas.clientWidth || 1, host.canvas.clientHeight || 1),
    invalidate: () => {
      dirty = true;
      host.markDirty();
    },
  };
  const warm = host.warm;
  if (warm) env.warm = (object) => warm(object);
  const rigOf = host.rig;
  if (rigOf) env.rig = (id) => rigOf.call(host, id);
  /** The step before drew for something besides rigs that cast no shadow. */
  let castsLast = true;
  const rigFeet = new THREE.Vector3();

  const group = new THREE.Group();
  group.name = 'tokens';
  host.scene.add(group);
  const rings = createRings();
  group.add(rings.group);
  const measure = createMoveMeasure(host.labelLayer);
  group.add(measure.group);
  const plates = createPlates(host.labelLayer);

  const angles = { azimuth: 0, tilt: 0 };
  /** The camera's own Z axis, for cards on walls and ceilings. */
  const cameraAxis = new THREE.Vector3(0, 0, 1);
  const ground = host.groundBelow?.bind(host);
  const labelAt = new THREE.Vector3();
  /** The server clock, which paths play on. */
  const now = (): number => host.now?.() ?? Date.now();
  /** Reduced motion shows the end of a path at once. */
  const plays = (path: TokenPath): boolean => host.device.reducedMotion !== true && pathRuns(path, now());
  const onScreen = new THREE.Vector3();
  const told = new THREE.Vector3();

  // ── What is drawn ──────────────────────────────────────────────────────────

  const drawn = (e: Entry) => e.view.shown && e.view.chrome;
  // a figurine on a wall or a ceiling goes with the floor it hangs over, not with the height of its feet
  const shownOf = (e: Entry) => enabled && host.covered?.(e.view.stand) !== true
    && (host.shownAt(e.view.levelY) || (e.view.levelY === e.view.stand.y && host.footing?.(e.view.stand) === true));

  /** Draws the token or stops drawing it; one that is no longer drawn is let go by whatever holds it. */
  const recheck = (e: Entry): void => {
    const on = shownOf(e);
    if (on === e.view.shown) return;
    e.view.setShown(on);
    e.rigStale = true;
    dirty = true;
    // only what is drawn weighs on a frame: a crowd that comes into view can cross a ceiling of its own
    statsStale = true;
    if (on) return;
    pointer.cancel(e.id);
    if (measuring?.id === e.id) hideMeasure();
  };

  /** A visual that is not a picture gets the portrait beside it; a standee already is the picture. */
  const plateOf = (e: Entry): PlateData => {
    const d = e.view.display;
    const slot = e.view.slot;
    const kind = slot?.kind ?? (d.look?.kind === 'standee' ? 'standee' : 'pawn');
    return {
      name: d.name,
      subtitle: d.subtitle,
      color: d.look?.color ?? BARE_COLOR,
      portrait: d.portrait !== null && kind !== 'standee' ? host.assetUrl(d.portrait) : null,
      hp: d.hp,
      hidden: d.hidden,
      problem: d.canMove ? slot?.problem ?? null : null,
      ...(d.high ? { high: d.high } : {}),
      wounds: d.wounds,
      down: d.down,
      openHp: d.openHp,
      hpShown: d.hpShown,
    };
  };

  const refreshPlate = (e: Entry): void => {
    const data = plateOf(e);
    if (samePlate(e.plate, data)) return;
    e.plate = data;
    plates.set(e.id, data);
    dirty = true;
    const problem = data.problem;
    if (problem === null || e.told.has(problem)) return;
    e.told.add(problem);
    o.onProblem?.(e.id, `${e.view.display.name}: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}`);
  };

  // ── The set ────────────────────────────────────────────────────────────────

  const create = (d: TokenDisplay): void => {
    const view = createTokenView(d, clock, ground);
    view.setQuality(env.quality);
    const e: Entry = {
      id: d.id, view, plate: null, told: new Set(), unlisten: () => {}, astray: false, path: null, end: null, playing: false,
      rigStale: true, rigStates: rigStates(d.states), rigLast: null, rigRy: d.ry, rigFrames: 0, rigSettle: 0, rigCast: false,
    };
    entries.set(d.id, e);
    group.add(view.root);
    // a page that comes in mid-way draws the figurine where it is now
    if (d.path) relocate(e, d.p, d.ry, true, d.up, d.path);
    view.setShown(shownOf(e));
    queue.push(e);
    refreshPlate(e);
    dirty = true;
  };

  const makeSlot = (e: Entry): void => {
    const d = e.view.display;
    const slot = createVisualSlot(d.look, { name: d.monogram, portrait: d.portrait }, env);
    e.view.attach(slot);
    e.unlisten = slot.onChange(() => {
      dirty = true;
      statsStale = true;
      e.rigStale = true;
      refreshPlate(e);
    });
    e.rigStale = true;
    statsStale = true;
    refreshPlate(e);
  };

  const fillSlots = (): void => {
    const start = performance.now();
    let made = 0;
    while (queue.length > 0 && (made === 0 || performance.now() - start < SLOT_BUDGET_MS)) {
      const e = queue.shift();
      if (!e || !e.view.handle.alive || e.view.slot !== null) continue;
      makeSlot(e);
      made++;
    }
    dirty = true;
  };

  /** The token where its path has it at the server moment `t`. */
  const follow = (e: Entry, t: number): void => {
    if (!e.path || !e.end) return;
    const at = placeOnPath(e.path, t, e.end.ry, e.end);
    e.view.trace(at.p, at.ry, at.up);
  };

  /** The end of a path: where the table stores the token. */
  const arrive = (e: Entry): void => {
    e.playing = false;
    e.rigStale = true;
    if (e.end) e.view.moveTo(e.end.p, e.end.ry, true, e.end.up);
  };

  /**
   * Where the table says the token stands. The token in hand is where the hand is. With a path it goes there along it
   * on the server clock, or stands at the end at once when the path is over; the same path again changes nothing. A
   * move without a path after one is drawn at once: a cancel puts the figurine back without a glide.
   */
  function relocate(e: Entry, p: Vec3, ry: number, snap: boolean, up: Vec3 | undefined, path?: TokenPath): void {
    if (pointer.inHand() === e.id) return;
    e.rigStale = true;
    // the read-out is of a move made on this screen; a move made elsewhere makes it stale
    if (measuring?.id === e.id && e.view.stand.distanceTo(told.set(p[0], p[1], p[2])) > 0.001) hideMeasure();
    if (path !== undefined) {
      if (e.path !== null && samePath(e.path, path)) {
        // the hand has carried it off since: back to the end of the way
        if (!e.playing && e.end && e.view.stand.distanceTo(told.set(...e.end.p)) > 0.001) arrive(e);
        return;
      }
      e.path = path;
      e.end = { p: [p[0], p[1], p[2]], ry, up };
      if (!plays(path)) return arrive(e);
      e.playing = true;
      follow(e, now());
      dirty = true;
      return;
    }
    const after = e.path !== null;
    e.path = null;
    e.end = null;
    e.playing = false;
    e.view.moveTo(p, ry, snap || after, up);
  }

  const upsert = (d: TokenDisplay): void => {
    if (disposed) return;
    const e = entries.get(d.id);
    if (!e) return create(d);
    const before = e.view.display;
    if (sameDisplay(before, d) && !e.astray) return;
    if (pointer.inHand() !== e.id) e.astray = false;
    e.view.setDisplay(d);
    e.rigStale = true;
    if (!sameStates(before.states, d.states)) e.rigStates = rigStates(d.states);
    // called out again: it manifests anew where it is called to, without gliding there
    const recalled = d.summon !== undefined && d.summon.since !== before.summon?.since;
    relocate(e, d.p, d.ry, recalled, d.up, d.path);
    recheck(e);
    if (before.canMove && !d.canMove) pointer.cancel(d.id);
    refreshPlate(e);
    dirty = true;
  };

  const remove = (id: Id): void => {
    const e = entries.get(id);
    if (!e) return;
    pointer.drop(id);
    entries.delete(id);
    e.unlisten();
    // a summoned figurine goes back into its caller before it is let go; nothing else lingers
    const summon = e.view.display.summon;
    if (summon && e.view.shown && e.view.slot && host.device.reducedMotion !== true) leaving.push({ e, t0: now(), by: summon.by });
    else e.view.dispose();
    plates.remove(id);
    if (hoverId === id) hoverId = null;
    if (handId === id) handId = null;
    if (measuring?.id === id) hideMeasure();
    statsStale = true;
    dirty = true;
  };

  // ── Summoned figurines ─────────────────────────────────────────────────────

  const spiritColor = new THREE.Color();
  const fromChest = new THREE.Vector3();
  const toChest = new THREE.Vector3();

  /** One frame of a summoned figurine into its pose: scaled about its feet, faded, tinted in its colour, pulled to `to`. */
  const poseSpirit = (e: Entry, f: SpiritFrame, to: Entry | null): void => {
    const h = e.view.handle;
    const pose = h.pose();
    pose.scale(f.across, f.up, f.across);
    pose.fade(f.opacity);
    if (f.tint > 0) pose.tint(spiritColor.set(e.view.display.look?.color ?? BARE_COLOR), f.tint);
    if (!f.chrome) pose.hideChrome();
    const up = e.view.up;
    const rise = f.rise * h.height;
    let x = up.x * rise;
    let y = up.y * rise;
    let z = up.z * rise;
    if (to !== null && f.pull > 0) {
      h.anchor('chest', fromChest, false);
      to.view.handle.anchor('chest', toChest);
      x += (toChest.x - fromChest.x) * f.pull;
      y += (toChest.y - fromChest.y) * f.pull;
      z += (toChest.z - fromChest.z) * f.pull;
    }
    pose.move(x, y, z);
  };

  /** Poses every summoned figurine that manifests or goes back this frame, and lets go of the returns that are over. */
  const stepSpirits = (at: () => number): boolean => {
    let any = false;
    if (host.device.reducedMotion !== true) {
      for (const e of entries.values()) {
        const s = e.view.display.summon;
        if (s === undefined || !manifestRuns(s, at())) continue;
        poseSpirit(e, manifestAt(s.since, at()), null);
        any = true;
      }
    }
    for (const l of [...leaving]) {
      any = true;
      const k = (at() - l.t0) / RETURN_MS;
      if (k >= 1) {
        leaving.splice(leaving.indexOf(l), 1);
        l.e.view.dispose();
        continue;
      }
      const caller = l.by === undefined ? undefined : entries.get(l.by);
      const to = caller !== undefined && caller.view.shown ? caller : null;
      poseSpirit(l.e, returnAt(k, to !== null), to);
    }
    return any;
  };

  // ── Picking and the pointer ────────────────────────────────────────────────

  const depthAt = host.depthAt?.bind(host);
  const pickPool: PickItem[] = [];
  const pickItems: PickItem[] = [];
  const boxFeet = new THREE.Vector3();
  const bodyFeet = new THREE.Vector3();

  const hitAt = (x: number, y: number, slack: number, filter?: (h: TokenActor) => boolean): PickHit | null => {
    pickItems.length = 0;
    for (const e of entries.values()) {
      if (!e.view.shown || (filter && !filter(e.view.handle))) continue;
      // one an effect has made invisible is not to be found with the pointer either, but by who leads it
      if (e.view.handle.drawn?.()?.visible === false && !(e.view.display.own || e.view.display.canMove)) continue;
      let item = pickPool[pickItems.length];
      if (!item) {
        item = { id: e.id, feet: new THREE.Vector3(), height: 0, radius: 0, thick: 0, plate: null, own: false, selected: false };
        pickPool.push(item);
      }
      item.id = e.id;
      e.view.handle.feet(item.feet);
      item.height = e.view.handle.height;
      item.up = e.view.up;
      item.radius = e.view.slot?.metrics.radius ?? e.view.radius;
      // a model is as wide as its arms: before its chest it is no thicker than the disc it stands on
      item.thick = e.view.slot?.billboard ? 0 : Math.min(item.radius, e.view.radius);
      item.plate = plates.rect(e.id);
      item.own = e.view.display.own;
      item.selected = e.id === selectedId;
      item.spot = e.view.lift > 0 ? (item.spot ?? new THREE.Vector3()).set(e.view.stand.x, e.view.levelY, e.view.stand.z) : null;
      pickItems.push(item);
    }
    if (pickItems.length === 0) return null;
    return pickToken(pickItems, host.camera, host.canvas.getBoundingClientRect(), x, y, slack, depthAt);
  };
  const pickAt = (x: number, y: number, slack: number, filter?: (h: TokenActor) => boolean): Id | null => hitAt(x, y, slack, filter)?.id ?? null;
  let doorAt: ((p: Pointer) => (() => void) | null) | null = null;

  /** Where the figurines the viewer can take hold of stand on the canvas. */
  const graspable = (width: number, height: number): ScreenBox[] => {
    const out: ScreenBox[] = [];
    for (const { view } of entries.values()) {
      if (!view.shown || !(view.display.own || view.display.canMove)) continue;
      const box = screenBox({ feet: view.handle.feet(boxFeet), height: view.handle.height, up: view.up, radius: view.slot?.metrics.radius ?? view.radius }, host.camera, width, height);
      if (box !== null) out.push(box);
    }
    return out;
  };

  const showMeasure = (m: MeasureRequest): void => {
    const e = entries.get(m.id);
    if (!e) return hideMeasure();
    // over the plate, wherever the plate stands (topOf)
    topOf(e, top);
    const figure = m.over === 'figure';
    const back = figure ? top.back : 0;
    const rise = figure ? e.view.lift + top.up + PLATE_RISE : SPOT_RISE;
    labelAt.set(m.to.x - Math.sin(angles.azimuth) * back, m.to.y + rise, m.to.z - Math.cos(angles.azimuth) * back);
    measure.show(m.from, m.to, labelAt, e.view.display.look?.color ?? BARE_COLOR, m.fromUp);
    measuring = { id: m.id, over: m.over };
    dirty = true;
  };

  function hideMeasure(): void {
    if (measuring === null) return;
    measure.hide();
    measuring = null;
    dirty = true;
  }

  const pointerToken = (e: Entry): PointerToken => {
    const d = e.view.display;
    return {
      name: d.name,
      hidden: d.hidden,
      own: d.own,
      canMove: d.canMove,
      blocked: d.blocked,
      problem: d.canMove ? e.view.slot?.problem ?? null : null,
      p: e.view.stand,
      ry: e.view.handle.facing(),
      up: e.view.up,
      feetOnScreen: () => {
        const rect = host.canvas.getBoundingClientRect();
        onScreen.copy(e.view.stand).project(host.camera);
        return [rect.left + (onScreen.x * 0.5 + 0.5) * rect.width, rect.top + (-onScreen.y * 0.5 + 0.5) * rect.height];
      },
    };
  };

  const pointer = createPointer({
    now: () => performance.now(),
    later: (fn, ms) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
    pick: (x, y, finger) => pickAt(x, y, finger ? TOUCH_SLACK : MOUSE_SLACK),
    door: (p) => (doorAt !== null && hitAt(p.x, p.y, p.mouse ? MOUSE_SLACK : TOUCH_SLACK)?.past ? doorAt(p) : null),
    ground: (x, y, from) => host.pickGround(x, y, from),
    token(id) {
      const e = entries.get(id);
      return e && e.view.shown ? pointerToken(e) : null;
    },
    selected: () => selectedId,
    put(id, p, ry) {
      const e = entries.get(id);
      if (e) e.astray = true;
      e?.view.put(p, ry);
      dirty = true;
    },
    back(id, p, ry, up) {
      entries.get(id)?.view.moveTo([p.x, p.y, p.z], ry, false, up);
      dirty = true;
    },
    setHand(id) {
      handId = id;
      dirty = true;
    },
    setHover(id) {
      if (id === hoverId) return;
      hoverId = id;
      dirty = true;
    },
    measure: (m) => (m ? showMeasure(m) : hideMeasure()),
    grip: (id) => o.grip?.(id) === true,
    onScreen(p) {
      const rect = host.canvas.getBoundingClientRect();
      onScreen.copy(p).project(host.camera);
      return [rect.left + (onScreen.x * 0.5 + 0.5) * rect.width, rect.top + (-onScreen.y * 0.5 + 0.5) * rect.height];
    },
    ahead: () => cameraAhead(host.camera),
    led: (p) => host.follow?.(p),
    enterMode: (mode) => host.enterMode(mode),
    leaveMode: (id) => host.leaveMode(id),
    hint: (text) => host.hint(text),
    out: o,
  });

  // ── Load ───────────────────────────────────────────────────────────────────

  const stats = (): { tokens: number; drawCalls: number; triangles: number; textureBytes: number } => {
    let drawCalls = 0;
    let triangles = 0;
    let textureBytes = 0;
    for (const e of entries.values()) {
      const s = e.view.slot?.stats();
      if (s) textureBytes += s.textureBytes;
      if (!e.view.shown) continue;
      // the base disc: one call, and no shadow
      drawCalls += 1 + (s?.drawCalls ?? 0);
      triangles += BASE_TRIANGLES + (s?.triangles ?? 0);
    }
    return { tokens: entries.size, drawCalls, triangles, textureBytes };
  };

  /** The heaviest figure, and on how many figurines of its character it stands. */
  const heaviest = (): string => {
    let top: Entry | null = null;
    let most = -1;
    for (const e of entries.values()) {
      const t = e.view.slot?.stats().triangles ?? 0;
      if (t > most) {
        most = t;
        top = e;
      }
    }
    if (top === null) return '';
    const char = top.view.display.char;
    let same = 0;
    for (const e of entries.values()) if (e.view.display.char === char) same++;
    return t`«${top.view.display.monogram || top.view.display.name}» — ${count(most)} треугольников × ${figurines(same)}`;
  };

  const checkLoad = (): void => {
    const s = stats();
    const warn = (cause: string, text: string): void => {
      if (warned.has(cause)) return;
      warned.add(cause);
      o.onProblem?.(null, t`Сцена тяжёлая: ${text}`);
    };
    if (s.triangles > CEILING.triangles) warn('triangles', heaviest());
    if (s.drawCalls > CEILING.drawCalls) warn('calls', t`${count(s.drawCalls)} вызовов отрисовки на кадр`);
    if (s.textureBytes > CEILING.textureBytes) warn('textures', t`картинки фигурок занимают ${count(Math.round(s.textureBytes / 1048576))} МБ`);
  };

  // ── Placing a drawn frame ──────────────────────────────────────────────────

  const markPool: RingSpot[] = [];
  const markItems: RingSpot[] = [];
  const plateItems: PlateItem[] = [];

  const placeRings = (): void => {
    const sel = selectedId === null ? undefined : entries.get(selectedId);
    const selShown = sel !== undefined && drawn(sel);
    rings.setSelected(selShown ? sel.view.root.position : null, sel?.view.radius ?? 0, sel?.view.display.look?.color ?? BARE_COLOR, sel?.view.up);
    const hov = hoverId === null ? undefined : entries.get(hoverId);
    rings.setHover(hov !== undefined && drawn(hov) ? hov.view.root.position : null, hov?.view.radius ?? 0, hov?.view.up);
    const goes = turnId === null ? undefined : entries.get(turnId);
    rings.setTurn(goes !== undefined && drawn(goes) ? goes.view.root.position : null, goes?.view.radius ?? 0, goes?.view.up);
    for (const [name, m] of marks) {
      markItems.length = 0;
      for (const id of m.ids) {
        const e = entries.get(id);
        if (!e || !drawn(e)) continue;
        let item = markPool[markItems.length];
        if (!item) {
          item = { at: e.view.root.position, radius: 0 };
          markPool.push(item);
        }
        item.at = e.view.root.position;
        item.radius = e.view.radius;
        item.up = e.view.up;
        markItems.push(item);
      }
      rings.setMarks(name, markItems, m.color);
    }
  };

  /**
   * How far the top of a figurine on a floor goes back from the viewer and up, for its plate: from above the head falls on
   * the body, and a plate over it would cover the figurine. A card leans back by itself; of any other the far rim is behind.
   */
  const topOf = (e: Entry, out: { up: number; back: number }): void => {
    const h = e.view.handle.height;
    out.up = h;
    out.back = 0;
    if (angles.tilt === 0 || e.view.up.y < 0.99 || e.view.display.down === true) return;
    if (e.view.slot?.billboard === true) {
      out.up = h * Math.cos(angles.tilt);
      out.back = h * Math.sin(angles.tilt);
    } else out.back = e.view.radius * angles.tilt / TILT_MOST;
  };
  const top = { up: 0, back: 0 };
  /**
   * Where its plate stands: over the head along the normal, beside a figurine on a wall, below one on a ceiling. A carry
   * takes it along; an offset of the body does not. overHead (math.ts) without its arrays: this runs for every figurine on
   * every drawn frame.
   */
  const plateSpot = (e: Entry, out: THREE.Vector3): THREE.Vector3 => {
    const root = e.view.root.position;
    const up = e.view.up;
    topOf(e, top);
    const rise = top.up + PLATE_RISE;
    return out.set(root.x + up.x * rise - Math.sin(angles.azimuth) * top.back, root.y + up.y * rise, root.z + up.z * rise - Math.cos(angles.azimuth) * top.back);
  };
  /** Whether a name may stand there: not while an effect took the plate, nor through a floor over it. */
  const named = (e: Entry, spot: THREE.Vector3): boolean => drawn(e) && host.veiled?.(spot) !== true;
  const spotAsked = new THREE.Vector3();

  const placePlates = (width: number, height: number): void => {
    const labels = host.flags().labels;
    let n = 0;
    for (const e of entries.values()) {
      let item = plateItems[n];
      if (!item) {
        item = { id: e.id, over: new THREE.Vector3(), distance: 0, level: 'off' };
        plateItems.push(item);
      }
      n++;
      const d = e.view.display;
      item.id = e.id;
      plateSpot(e, item.over);
      item.distance = host.camera.position.distanceTo(item.over);
      item.level = plateLevel({
        shown: named(e, item.over),
        active: e.id === hoverId || e.id === selectedId || e.id === handId,
        pc: d.pc,
        own: d.own,
        distance: item.distance,
        mode: plateMode,
        labels,
        high: d.high !== undefined,
      });
    }
    plateItems.length = n;
    plates.place(plateItems, host.camera, width, height);
  };

  // ── Rigs ───────────────────────────────────────────────────────────────────

  /** The rigs an error stopped: each stands as it was, its token still moves, the other figurines are not touched. */
  const stopped = new WeakSet<Rig>();

  /** The world point of an act's target this frame: a point as it is, a figurine at its chest, an object by the host. */
  const aim = (target: ActTarget): Vec3 | null => {
    if ('p' in target) return [target.p[0], target.p[1], target.p[2]];
    if ('object' in target) return host.objectPoint?.(target.object) ?? null;
    const other = entries.get(target.token);
    if (!other || !other.view.handle.alive) return null;
    const c = other.view.handle.anchor('chest', rigFeet, false);
    return [c.x, c.y, c.z];
  };

  /**
   * Feeds a frame to every rig that wants one (rig-tick.ts `rigWants`). Returns whether any rig was given one, and
   * whether any of those casts a shadow.
   */
  const tickRigs = (dt: number, at: () => number): { drew: boolean; casts: boolean } => {
    let drew = false;
    let casts = false;
    let view: THREE.Frustum | null = null;
    const decor = host.flags().decor !== false;
    for (const e of entries.values()) {
      const rig = e.view.slot?.rig;
      if (!rig || !e.view.shown || stopped.has(rig)) continue;
      view ??= cameraView(host.camera);
      const height = e.view.handle.height;
      const onScreen = inView(view, e.view.lift > 0 ? bodyFeet.copy(e.view.stand).setY(e.view.stand.y + e.view.lift) : e.view.stand, e.view.up, height);
      const now = at();
      const d = e.view.display;
      const travels = e.playing && e.path !== null;
      // a glide, a drag or a turn moves the token without a path: the rig follows it at any quality
      const last = e.rigLast;
      const moved = last !== null && !travels && (last.feet[0] !== e.view.stand.x || last.feet[1] !== e.view.stand.y
        || last.feet[2] !== e.view.stand.z || e.rigRy !== e.view.handle.facing());
      const changed = e.rigStale || moved || travels;
      if (!rigWants({ onScreen, travels, stale: changed, decor, act: d.act, now, settleUntil: e.rigSettle })) continue;
      if (changed) e.rigSettle = now + RIG_SETTLE_MS;
      const up = e.view.up;
      const frame = rigFrame({
        now,
        dt,
        path: travels ? e.path : null,
        rest: travels && e.end ? e.end : null,
        kept: e.path,
        feet: [e.view.stand.x, e.view.stand.y, e.view.stand.z],
        up: [up.x, up.y, up.z],
        ry: e.view.handle.facing(),
        states: e.rigStates,
        act: d.act,
        aim,
      });
      try {
        rig.update(frame);
      } catch (err) {
        stopped.add(rig);
        host.broke?.(`rig of the figurine ${e.id}`, err);
      }
      e.rigLast = frame;
      e.rigRy = e.view.handle.facing();
      e.rigFrames++;
      e.rigStale = false;
      drew = true;
      // the frame on which a rig stops casting still renders the pass: its last shadow must leave the cached map
      const castsNow = castsShadow(rig.object);
      if (castsNow || e.rigCast) casts = true;
      e.rigCast = castsNow;
    }
    return { drew, casts };
  };

  const turnGhost = (g: Ghost): void => {
    const card = g.slot.billboard;
    g.turn.rotation.y = card ? angles.azimuth : 0;
    g.lean.rotation.x = card ? -angles.tilt : 0;
  };

  // ── The manager ────────────────────────────────────────────────────────────

  return {
    env,
    layer: pointer.layer,

    sync(list) {
      if (disposed) return;
      const keep = new Set<Id>();
      for (const d of list) {
        keep.add(d.id);
        upsert(d);
      }
      for (const id of [...entries.keys()]) if (!keep.has(id)) remove(id);
    },

    upsert,

    move(id, p, ry, opts) {
      const e = entries.get(id);
      if (!e || pointer.inHand() === id) return;
      e.astray = true;
      relocate(e, p, ry, opts?.snap === true, opts?.up, opts?.path);
      recheck(e);
      dirty = true;
    },

    remove,

    setSelected(id) {
      if (id === selectedId) return;
      selectedId = id;
      dirty = true;
    },
    selected: () => selectedId,
    setTurn(id) {
      if (id === turnId) return;
      turnId = id;
      dirty = true;
    },

    cancelDrag: () => pointer.cancelDrag(),
    keyStep: (dx, dy) => pointer.step(dx, dy),
    keyPlace: () => pointer.place(),
    keysGone: () => pointer.keysGone(),
    dragFinger: () => pointer.finger(),
    dragAgain: () => pointer.again(),
    clearSelection() {
      hideMeasure();
      if (selectedId === null) return false;
      o.onSelect(null);
      return true;
    },
    pointerLeft() {
      if (hoverId === null) return;
      hoverId = null;
      dirty = true;
    },
    inHand: () => pointer.inHand(),
    measureNote: (text, warn, way) => measure.note(text, warn, way),

    pick(clientX, clientY, filter) {
      return pickAt(clientX, clientY, host.device.coarse ? TOUCH_SLACK : MOUSE_SLACK, filter);
    },
    setDoors(fn) {
      doorAt = fn;
    },
    graspable,
    handle: (id) => entries.get(id)?.view.handle ?? null,
    handles: () => [...entries.values()].map((e) => e.view.handle),
    plates: () => plates.shown(),
    named(id) {
      const e = entries.get(id);
      return e !== undefined && named(e, plateSpot(e, spotAsked));
    },

    mark(name, ids, color) {
      const list = [...ids];
      const tint = color ?? marks.get(name)?.color ?? MARK_COLOR;
      if (list.length === 0) {
        marks.delete(name);
        rings.setMarks(name, [], tint);
      } else {
        marks.set(name, { ids: list, color: tint });
      }
      dirty = true;
    },

    ghost(look, info, pale) {
      const object = new THREE.Group();
      object.name = 'token-ghost';
      const base = createBase();
      base.set(look.color, baseRadius(look), true);
      const turn = new THREE.Group();
      const lean = new THREE.Group();
      object.add(base.mesh, turn);
      turn.add(lean);
      const slot = createVisualSlot(look, info ?? { name: '', portrait: null }, env);
      const skin: Skin = { opacity: pale?.opacity ?? GHOST_OPACITY, tint: new THREE.Color(pale?.color ?? 0xffffff), tintAmount: pale?.amount ?? 0 };
      slot.setSkin(skin);
      slot.setQuality(false);
      lean.add(slot.object);
      const ghost: Ghost = {
        turn,
        lean,
        slot,
        dispose() {
          if (!ghosts.delete(ghost)) return;
          object.removeFromParent();
          slot.dispose();
          base.dispose();
        },
      };
      ghosts.add(ghost);
      turnGhost(ghost);
      return { object, dispose: () => ghost.dispose() };
    },

    setPlateMode(mode) {
      if (mode === plateMode) return;
      plateMode = mode;
      dirty = true;
    },

    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      for (const e of entries.values()) recheck(e);
      dirty = true;
    },

    setQuality(high) {
      env.quality = high;
      for (const e of entries.values()) e.view.setQuality(high);
      statsStale = true;
      dirty = true;
    },

    refreshVisibility() {
      for (const e of entries.values()) recheck(e);
      dirty = true;
    },

    retryFailed() {
      for (const e of entries.values()) e.view.slot?.retry();
      for (const g of ghosts) g.slot.retry();
    },

    step(dt) {
      if (disposed) return false;
      // a new pose frame: whatever effects wrote before this point belongs to a frame that is over
      clock.frame += 1;
      let redraw = posedLast;
      if (queue.length > 0) fillSlots();
      // the clock is read only while a path plays or a rig ticks
      let t: number | null = null;
      /** Something drew besides a rig: a figurine of another kind moved, a pose, a new visual. */
      let plain = redraw || dirty;
      for (const e of entries.values()) {
        const rigged = e.view.slot?.rig != null;
        if (e.playing) {
          // the hand takes it off its path; whatever it is put down at is a move of its own
          if (pointer.inHand() === e.id) e.playing = false;
          else if (e.path && plays(e.path)) follow(e, (t ??= now()));
          else arrive(e);
          redraw = true;
          if (!rigged) plain = true;
          recheck(e);
          continue;
        }
        if (!e.view.step(dt)) continue;
        redraw = true;
        if (!rigged) plain = true;
        recheck(e);
      }
      if (stepSpirits(() => (t ??= now()))) {
        redraw = true;
        plain = true;
      }
      const rigs = tickRigs(dt, () => (t ??= now()));
      redraw ||= rigs.drew;
      castsLast = plain || dirty || rigs.casts;
      // a ceiling is told once, so it waits for the whole snapshot: a half-made one would quote numbers too low
      if (statsStale && queue.length === 0) {
        statsStale = false;
        checkLoad();
      }
      redraw ||= dirty;
      dirty = false;
      return redraw;
    },

    place(width, height) {
      if (disposed) return;
      env.viewport.set(width, height);
      billboardAngles(host.camera, angles);
      const m = host.camera.matrixWorld.elements;
      cameraAxis.set(m[8], m[9], m[10]);
      let posed = false;
      for (const e of entries.values()) {
        e.view.applyPose(angles.azimuth, angles.tilt, cameraAxis);
        posed ||= e.view.posed;
      }
      for (const l of leaving) l.e.view.applyPose(angles.azimuth, angles.tilt, cameraAxis);
      posedLast = posed;
      for (const g of ghosts) turnGhost(g);
      placeRings();
      placePlates(width, height);
      const lift = measuring?.over === 'figure' ? plates.rect(measuring.id)?.h ?? 0 : 0;
      measure.place(host.camera, width, height, lift > 0 ? lift + LABEL_GAP : 0);
    },

    stats,

    castsLast: () => castsLast,

    rigFrame(id) {
      const e = entries.get(id);
      return e && e.view.slot?.rig ? { frame: e.rigLast, frames: e.rigFrames } : null;
    },

    isCard(id) {
      return entries.get(id)?.view.slot?.billboard === true;
    },

    rigHand(id) {
      const e = entries.get(id);
      const rig = e?.view.slot?.rig;
      if (!e || !rig || e.rigFrames === 0) return null;
      const h = rig.handPoint();
      return [h[0], h[1], h[2]];
    },

    dispose() {
      if (disposed) return;
      const held = pointer.inHand();
      if (held !== null) pointer.drop(held);
      disposed = true;
      for (const e of entries.values()) {
        e.unlisten();
        e.view.dispose();
      }
      entries.clear();
      for (const l of leaving.splice(0)) l.e.view.dispose();
      queue.length = 0;
      for (const g of [...ghosts]) g.dispose();
      marks.clear();
      plates.dispose();
      measure.dispose();
      rings.dispose();
      group.removeFromParent();
    },
  };
}
