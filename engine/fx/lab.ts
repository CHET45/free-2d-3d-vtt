// Local previews: the GM's preview on this screen and the developer's window.__fx. Public code: it holds no
// ability data and plays only what it is given.
import * as THREE from 'three';
import { aimPoint, resolveArea, type ResolvedArea } from '../../shared/fx/geometry.ts';
import { prepareCast } from '../../shared/fx/cast.ts';
import type { CastToken } from '../../shared/hooks.ts';
import { heard, t } from '../../shared/i18n.ts';
import type { Issue } from '../../shared/issue.ts';
import type { Ability, Id, Vec3 } from '../../shared/model.ts';
import type { AimData } from '../../shared/protocol.ts';
import { FT } from '../../shared/units.ts';
import { aimData, solveAim, type AimFigure } from '../table/state/aim.ts';
import type { TokenActor, TokenActors, TokenPose } from '../table/tokens/types.ts';
import type { FxHost } from './host.ts';
import type { FxHandle, FxRuntime } from './index.ts';

export interface StageOptions {
  /** Real figurines of the scene. Leave both out for stand-ins placed in front of the camera. */
  caster?: Id;
  targets?: Id[];
  /** Stand-ins: how many targets (default 1 for kind token, 3 with an area, else 0). */
  count?: number;
  /** Stand-ins: feet from the caster to the aimed point (default: the range, at most 40; 15 without a range). */
  distance?: number;
  /** Camera: three-quarter view of the whole stage, straight from above, or untouched. Default 'side'. */
  view?: 'side' | 'top' | 'keep';
  /** Show the HUD. Default true; false gives clean shots. */
  hud?: boolean;
  /** Print "id · t / duration" in a corner so that a screenshot explains itself. Default true. */
  caption?: boolean;
}

export type LabAbility = Pick<Ability, 'id' | 'name' | 'icon' | 'range' | 'target' | 'fx'>;

export interface FxLab {
  /** Put stand-ins (or take the named figurines) and frame them. */
  stage(a: LabAbility, o?: StageOptions): void;
  /** Build a dry cast event from the stage (or from `aim` and `caster`) with prepareCast and play it on the manual clock. Nothing is sent. `casterName` fills {caster}. */
  play(a: LabAbility, o?: { caster?: Id; casterName?: string; aim?: AimData; seed?: number; loop?: boolean; rate?: number; sound?: boolean; solo?: number }): FxHandle;
  readonly current: FxHandle | null;
  /** Remove stand-ins, the caption and the running preview. */
  clear(): void;
}

/** What the page lends the lab beyond the host: the host has no camera rig, and a framing needs one. */
export interface LabOptions {
  /** Put the camera at `position` looking at `target`, at once. Without it the stage keeps the current view. */
  frame?(position: THREE.Vector3, target: THREE.Vector3): void;
}

const HEIGHT = 1.7;
const RADIUS = 0.4;
const MAX_DISTANCE_FT = 40;
const DEFAULT_DISTANCE_FT = 15;
/** Stand-ins beside a point without an area stand this far apart. */
const SPACING = 1.2;
/** Elevation of the three-quarter view. */
const SIDE_PITCH = (35 * Math.PI) / 180;
const CASTER_NAME = t('Персонаж');
const DEFAULT_SEED = 1;

const COLOR = { caster: '#e3e6ea', target: '#9aa1ab', base: '#3a3f47' } as const;

interface StandIn {
  readonly actor: TokenActor;
  readonly root: THREE.Group;
  /** Write this frame's pose to the meshes and start the next frame at rest. True when the picture changed. */
  apply(): boolean;
  dispose(): void;
}

interface Shared { base: THREE.BufferGeometry; body: THREE.BufferGeometry; head: THREE.BufferGeometry; sash: THREE.BufferGeometry }

function sharedGeometry(): Shared {
  return {
    base: new THREE.CylinderGeometry(RADIUS, RADIUS, 0.04, 28).translate(0, 0.02, 0),
    body: new THREE.CapsuleGeometry(0.22, 0.7, 4, 14).translate(0, 0.61, 0),
    head: new THREE.SphereGeometry(0.17, 18, 12).translate(0, 1.53, 0),
    // across the chest on the front, so the facing reads in a screenshot
    sash: new THREE.BoxGeometry(0.52, 0.09, 0.08).rotateZ(0.65).translate(0, 0.86, 0.19),
  };
}

function makeStandIn(id: Id, p: THREE.Vector3, ry: number, color: string, sash: string, geo: Shared, parent: THREE.Object3D): StandIn {
  const baseMat = new THREE.MeshStandardMaterial({ color: COLOR.base, roughness: 0.8, transparent: true });
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.6, transparent: true });
  const sashMat = new THREE.MeshStandardMaterial({ color: sash, roughness: 0.5, transparent: true });
  const mats = [baseMat, bodyMat, sashMat];
  const root = new THREE.Group();
  root.name = `fx-lab-${id}`;
  const base = new THREE.Mesh(geo.base, baseMat);
  const body = new THREE.Group();
  body.add(new THREE.Mesh(geo.body, bodyMat), new THREE.Mesh(geo.head, bodyMat), new THREE.Mesh(geo.sash, sashMat));
  root.add(base, body);
  root.position.copy(p);
  root.rotation.y = ry;
  parent.add(root);

  const at = p.clone();
  const carry = new THREE.Vector3();
  const move = new THREE.Vector3();
  const size = new THREE.Vector3(1, 1, 1);
  const tint = new THREE.Color();
  const black = new THREE.Color(0, 0, 0);
  let yaw = 0;
  let pitch = 0;
  let roll = 0;
  let opacity = 1;
  let chrome = true;
  let tintAmount = 0;
  const drawnCarry = new THREE.Vector3();
  const drawnMove = new THREE.Vector3();
  let posed = false;

  const pose: TokenPose = {
    carry: (x, y, z) => void carry.set(carry.x + x, carry.y + y, carry.z + z),
    move: (x, y, z) => void move.set(move.x + x, move.y + y, move.z + z),
    turn(y, x = 0, z = 0) {
      yaw += y;
      pitch += x;
      roll += z;
    },
    scale: (x, y, z) => void size.set(size.x * x, size.y * y, size.z * z),
    fade: (k) => void (opacity *= k),
    tint(c, amount) {
      tint.set(c);
      tintAmount = Math.min(1, tintAmount + amount);
    },
    hideChrome: () => void (chrome = false),
  };

  const actor: TokenActor = {
    id,
    get visible() {
      return true;
    },
    height: HEIGHT,
    radius: RADIUS,
    kind: 'pawn',
    facing: () => ry,
    feet(out, withPose = true) {
      out.copy(at);
      if (withPose) out.add(drawnCarry).add(drawnMove);
      return out;
    },
    pose: () => pose,
    drawn: () => body,
  };

  return {
    actor,
    root,
    apply() {
      const identity = carry.lengthSq() === 0 && move.lengthSq() === 0 && yaw === 0 && pitch === 0 && roll === 0
        && size.x === 1 && size.y === 1 && size.z === 1 && opacity === 1 && chrome && tintAmount === 0;
      const changed = posed || !identity;
      if (changed) {
        root.position.copy(at).add(carry);
        body.position.copy(move);
        body.rotation.set(pitch, yaw, roll, 'YXZ');
        body.scale.copy(size);
        const shown = opacity >= 0.02;
        body.visible = shown;
        base.visible = shown && chrome;
        for (const m of mats) m.opacity = Math.min(1, opacity);
        for (const m of [bodyMat, sashMat]) m.emissive.copy(black).lerp(tint, tintAmount);
        drawnCarry.copy(carry);
        drawnMove.copy(move);
      }
      posed = !identity;
      carry.set(0, 0, 0);
      move.set(0, 0, 0);
      size.set(1, 1, 1);
      yaw = pitch = roll = 0;
      opacity = 1;
      chrome = true;
      tintAmount = 0;
      return changed;
    },
    dispose() {
      root.removeFromParent();
      for (const m of mats) m.dispose();
    },
  };
}

/** Where the k-th of n stand-ins stands inside an area: spread along it, never on its origin. */
function spot(a: ResolvedArea, k: number, n: number): Vec3 {
  const f = (k + 1) / (n + 1);
  const side = k % 2 === 0 ? 1 : -1;
  const at = (o: Vec3, dir: [number, number], u: number, s: number): Vec3 => [o[0] + dir[0] * u - dir[1] * s, o[1], o[2] + dir[1] * u + dir[0] * s];
  switch (a.shape) {
    case 'circle': {
      const t = (2 * Math.PI * k) / Math.max(1, n) + Math.PI / 2;
      const r = a.r * 0.6;
      return [a.c[0] + r * Math.cos(t), a.c[1], a.c[2] + r * Math.sin(t)];
    }
    case 'cone': {
      const u = a.len * f;
      return at(a.apex, a.dir, u, n > 1 ? side * u * Math.tan(a.half) * 0.45 : 0);
    }
    case 'line':
      return at(a.from, a.dir, a.len * f, 0);
    case 'rect':
      return at(a.c, a.dir, (f - 0.5) * a.len, n > 1 ? side * a.w * 0.2 : 0);
  }
}

const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

interface Stage {
  ability: LabAbility;
  options: StageOptions;
  caster: Id;
  targets: Id[];
  /** The raw aimed point of a stand-in stage: the ground point a caster would have clicked. */
  aimed: Vec3 | null;
  /** True when the figurines are the scene's own. */
  real: boolean;
}

export function createLab(host: FxHost, fx: FxRuntime, o: LabOptions = {}): FxLab {
  const group = new THREE.Group();
  group.name = 'fx-lab';
  host.scene.add(group);
  let geo: Shared | null = null;
  const standIns = new Map<Id, StandIn>();
  let stage: Stage | null = null;
  let current: FxHandle | null = null;
  let currentId = '';
  let caption: HTMLDivElement | null = null;
  let captionText = '';
  let plays = 0;
  const tmp = new THREE.Vector3();

  const actors: TokenActors = {
    handle: (id) => standIns.get(id)?.actor ?? null,
    handles: () => [...standIns.values()].map((s) => s.actor),
    pick(clientX, clientY, filter) {
      const rect = host.renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, host.camera);
      for (const hit of ray.intersectObjects([...standIns.values()].map((s) => s.root), true)) {
        for (const s of standIns.values()) {
          let node: THREE.Object3D | null = hit.object;
          while (node && node !== s.root) node = node.parent;
          if (node && (!filter || filter(s.actor))) return s.actor.id;
        }
      }
      return null;
    },
    // nothing aims at stand-ins: aiming always works on the scene's own figurines
    mark: () => {},
  };

  function stopCurrent(): void {
    current?.stop(0);
    current = null;
  }

  function removeStandIns(): void {
    for (const s of standIns.values()) s.dispose();
    standIns.clear();
  }

  function setCaption(show: boolean): void {
    if (!show) {
      caption?.remove();
      caption = null;
      captionText = '';
      return;
    }
    if (!caption) {
      caption = document.createElement('div');
      caption.className = 'fx-caption';
      host.root.appendChild(caption);
    }
  }

  function updateCaption(): void {
    if (!caption) return;
    const text = current ? `${currentId} · ${current.time().toFixed(2)} / ${current.timeline.duration.toFixed(2)} ${t('с')}` : currentId;
    if (text === captionText) return;
    captionText = text;
    caption.textContent = text;
  }

  function screenCentre(): THREE.Vector3 {
    const rect = host.renderer.domElement.getBoundingClientRect();
    const hit = host.pickGround(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (hit) return hit.clone();
    const cam = host.camera;
    const forward = cam.getWorldDirection(new THREE.Vector3());
    const from = cam.getWorldPosition(new THREE.Vector3());
    if (forward.y < -1e-3) return from.addScaledVector(forward, -from.y / forward.y);
    return from.setY(0);
  }

  function cameraRight(): THREE.Vector3 {
    host.camera.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(host.camera.matrixWorld, 0).setY(0);
    return right.lengthSq() < 1e-8 ? right.set(1, 0, 0) : right.normalize();
  }

  const onFloor = (p: THREE.Vector3): THREE.Vector3 => host.groundBelow(p)?.clone() ?? p.clone();

  function frame(points: THREE.Vector3[], view: 'side' | 'top'): void {
    if (!o.frame || points.length === 0) return;
    const box = new THREE.Box3().setFromPoints(points);
    const target = box.getCenter(new THREE.Vector3());
    const span = Math.max(box.getSize(new THREE.Vector3()).length() + 3, 6);
    const fov = (host.camera.fov * Math.PI) / 180;
    const dist = (span / (2 * Math.tan(fov / 2))) * 1.15;
    const horiz = host.camera.getWorldPosition(new THREE.Vector3()).sub(target).setY(0);
    if (horiz.lengthSq() < 1e-6) horiz.set(0, 0, 1);
    horiz.normalize();
    const position = view === 'top'
      ? target.clone().addScaledVector(horiz, dist * 0.01).setY(target.y + dist)
      : target.clone().addScaledVector(horiz, dist * Math.cos(SIDE_PITCH)).setY(target.y + dist * Math.sin(SIDE_PITCH));
    o.frame(position, target);
  }

  function placeStandIns(a: LabAbility, so: StageOptions): Stage {
    geo ??= sharedGeometry();
    const target = a.target;
    const centre = screenCentre();
    const right = cameraRight();
    const dFt = so.distance ?? (a.range !== null ? Math.min(a.range, MAX_DISTANCE_FT) : DEFAULT_DISTANCE_FT);
    const d = Math.max(0, dFt) * FT;
    const self = target.kind === 'self';
    const casterAt = onFloor(self ? centre : centre.clone().addScaledVector(right, -d / 2));
    const aimedAt = self ? casterAt.clone() : onFloor(centre.clone().addScaledVector(right, d / 2));
    // a caster with nothing to face looks at the camera, so its front shows
    const towards = self ? host.camera.getWorldPosition(new THREE.Vector3()) : aimedAt;
    const ry = Math.atan2(towards.x - casterAt.x, towards.z - casterAt.z);
    const caster = makeStandIn('labcaster0', casterAt, ry, COLOR.caster, a.icon.color, geo, group);
    standIns.set(caster.actor.id, caster);

    const area = resolveArea(target, vec(casterAt), aimPoint(target, vec(casterAt), vec(aimedAt), ry), ry);
    const count = Math.max(0, Math.floor(so.count ?? (target.kind === 'token' ? 1 : area !== null ? 3 : 0)));
    const spots: THREE.Vector3[] = [];
    if (target.kind === 'token' && count > 0) spots.push(aimedAt.clone());
    const rest = count - spots.length;
    const perp = new THREE.Vector3(-right.z, 0, right.x);
    for (let k = 0; k < rest; k++) {
      if (area !== null) {
        const s = spot(area, k, rest);
        spots.push(new THREE.Vector3(s[0], s[1], s[2]));
      } else {
        // the picked figurine of kind token already stands on the point
        const j = target.kind === 'token' ? k + 1 : k;
        const offset = j === 0 ? 0 : Math.ceil(j / 2) * SPACING * (j % 2 === 1 ? 1 : -1);
        spots.push(aimedAt.clone().addScaledVector(perp, offset));
      }
    }
    const targets: Id[] = [];
    spots.forEach((p, k) => {
      const at = onFloor(p);
      const face = Math.atan2(casterAt.x - at.x, casterAt.z - at.z);
      const s = makeStandIn(`labtarget${k}`, at, face, COLOR.target, a.icon.color, geo as Shared, group);
      standIns.set(s.actor.id, s);
      targets.push(s.actor.id);
    });
    return { ability: a, options: so, caster: caster.actor.id, targets, aimed: vec(aimedAt), real: false };
  }

  function stageNow(a: LabAbility, so: StageOptions = {}): void {
    stopCurrent();
    removeStandIns();
    stage = so.caster !== undefined
      ? { ability: a, options: so, caster: so.caster, targets: [...(so.targets ?? [])], aimed: null, real: true }
      : placeStandIns(a, so);
    currentId = a.id;
    const view = so.view ?? 'side';
    if (view !== 'keep') {
      const set = stage.real ? host.actors : actors;
      const points = [stage.caster, ...stage.targets].map((id) => set.handle(id)?.feet(new THREE.Vector3(), false)).filter((p): p is THREE.Vector3 => p !== undefined);
      if (stage.aimed) points.push(new THREE.Vector3(...stage.aimed));
      for (const p of [...points]) points.push(p.clone().setY(p.y + HEIGHT));
      frame(points, view);
    }
    document.body.classList.toggle('fx-clean', so.hud === false);
    setCaption(so.caption !== false);
    updateCaption();
    host.markDirty();
  }

  /** The aim a caster would have confirmed on this stage. */
  function stageAim(a: LabAbility, set: TokenActors, casterId: Id, st: Stage | null): AimData {
    const me = set.handle(casterId);
    if (!me) throw new Error(t`Нет фигурки «${casterId}» для показа`);
    const fig = (h: TokenActor): AimFigure => ({ id: h.id, p: vec(h.feet(tmp, false)), r: h.radius });
    const caster = { ...fig(me), ry: me.facing() };
    const kind = a.target.kind;
    const listed = st ? st.targets.map((id) => set.handle(id)).filter((h): h is TokenActor => h !== null) : [];
    let picked: AimFigure | null = null;
    let ground: Vec3 | null = null;
    if (kind === 'token') {
      if (listed.length === 0) throw new Error(t('Для показа нужна фигурка-цель'));
      picked = fig(listed[0]);
    } else if (kind === 'point' || kind === 'direction') {
      if (st?.aimed) ground = st.aimed;
      else if (listed.length > 0) ground = fig(listed[0]).p;
      else {
        const dFt = st?.options.distance ?? (a.range !== null ? Math.min(a.range, MAX_DISTANCE_FT) : DEFAULT_DISTANCE_FT);
        const d = dFt * FT;
        ground = vec(onFloor(new THREE.Vector3(caster.p[0] + Math.sin(caster.ry) * d, caster.p[1], caster.p[2] + Math.cos(caster.ry) * d)));
      }
    }
    // the stage lists who the preview is about; an area also takes the other figurines it touches, as a cast would
    const others = (st?.real ? set.handles().filter((h) => h.visible) : listed).map(fig);
    const input = { target: a.target, range: a.range, caster, picked, ground, others };
    const sol = solveAim(input);
    let dest: Vec3 | null = null;
    if (sol.dest !== null) dest = vec(onFloor(new THREE.Vector3(...sol.dest)));
    return aimData(input, sol, dest);
  }

  host.addFrame({
    tick() {
      let changed = false;
      for (const s of standIns.values()) if (s.apply()) changed = true;
      updateCaption();
      return changed;
    },
  });

  return {
    stage: stageNow,
    play(a, po = {}) {
      if (po.caster === undefined && stage === null) stageNow(a, {});
      const st = stage;
      const casterId = po.caster ?? (st as Stage).caster;
      const own = standIns.has(casterId);
      const set = own ? actors : host.actors;
      const aim = po.aim ?? stageAim(a, set, casterId, po.caster === undefined || po.caster === st?.caster ? st : null);
      const issues: Issue[] = [];
      const token = (id: Id): CastToken | null => {
        const h = set.handle(id);
        if (!h) return null;
        const name = id === casterId ? (po.casterName ?? CASTER_NAME) : id;
        return { id, p: vec(h.feet(tmp, false)), ry: h.facing(), h: h.height, r: h.radius, hidden: false, name };
      };
      const ability: Ability = { ...a, description: '', source: null, gmNotes: '', cost: '', status: 'draft', remarks: [] };
      const plan = prepareCast({
        ability,
        request: { ability: a.id, caster: casterId, aim, dry: true },
        gm: true,
        by: '',
        token,
        now: host.clock.now(),
        id: `lab-${++plays}`,
        seed: po.seed ?? DEFAULT_SEED,
      }, '/aim', issues);
      if (plan === null) throw new Error(issues.map((i) => heard(i.msg)).join('; ') || t('показ не собрался'));
      stopCurrent();
      const handle = fx.play(plan.event, {
        clock: 'manual',
        actors: own ? actors : undefined,
        sound: po.sound,
        loop: po.loop,
        rate: po.rate,
        solo: po.solo,
      });
      // a manual-clock effect starts held at 0
      handle.resume();
      current = handle;
      currentId = a.id;
      void handle.done.then(() => {
        if (current === handle) updateCaption();
      });
      updateCaption();
      host.markDirty();
      return handle;
    },
    get current() {
      return current;
    },
    clear() {
      stopCurrent();
      removeStandIns();
      stage = null;
      currentId = '';
      setCaption(false);
      document.body.classList.remove('fx-clean');
      host.markDirty();
    },
  };
}
