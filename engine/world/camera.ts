import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { setupWheel, type WheelInput } from './wheel.ts';
import {
  FLOOR_STEP, MAX_POLAR_DEG, PROBE_GAP, aboveAll, floorBelow, floorLift, floorProbeY, looksUpUnder, probeDue, pullInside,
  settleLift, type ProbeMark,
} from './camera-limits.ts';
import { EMPTY_DEPTH, NEAR_SURFACE, detailDistance, lineInBox, zoomAim, zoomDistance } from './camera-aim.ts';

export interface CameraView {
  position: THREE.Vector3;
  target: THREE.Vector3;
  /** All of this box is to be in sight on an upright screen too (`CameraRig.hold`). */
  holds?: THREE.Box3;
}

/** Height of the first shown standable surface straight below (x, fromY, z), or null when there is none. */
export type FloorProbe = (x: number, z: number, fromY: number) => number | null;

/** The first drawn surface a ray meets, as a world point, or null. */
export type SurfacePick = (ray: THREE.Ray) => THREE.Vector3 | null;

export interface CameraOptions {
  /** Milliseconds, for the bursts of the wheel (a test drives its own clock). */
  now?: () => number;
  /** The camera itself never leaves this world box (an indoor scene: the view stays in the room). */
  room?: THREE.Box3;
}

export interface CameraRig {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  /** Mouse wheel or touchpad, detected per gesture. */
  wheel: WheelInput;
  /**
   * Returns the transition duration in seconds. While locked only `force` moves the camera.
   * A pose written straight into `camera.position` or `controls.target` instead is taken as it is: the lift above the
   * floor is reset and found again for that pose, so a target that was lifted stays where it was written.
   */
  flyTo(view: CameraView, instant?: boolean, force?: boolean): number;
  /** Lock out orbit, pan, zoom and ordinary flights; forced flights still run. */
  setLocked(on: boolean): void;
  isLocked(): boolean;
  /** Returns true while the camera is moving (tween or damping). */
  update(dt: number): boolean;
  resize(width: number, height: number): void;
  /** Pull a framing back on narrow screens so the whole subject fits; a view that `holds` a box is also held to it (`hold`). */
  fit(view: CameraView): CameraView;
  /** On an upright screen a view that `holds` a box goes back until all of it is in sight; any other stays as it is. Left where it is, it is framed anew when the screen is turned. */
  hold(view: CameraView): CameraView;
  /**
   * Where the floor is under the camera; without a probe the ground plane of the bounds is the floor.
   * `top` is the highest point anything standable reaches: above it the probe is not run at all.
   */
  setFloor(probe: FloorProbe | null, top?: number): void;
  /**
   * The floor may have changed without the camera moving (a level shown or hidden, an object moved): look again,
   * if the camera is within `within` metres above its floor (default: at any height). Looks are spaced like moving ones.
   */
  refloor(within?: number): void;
  /** The camera is below `ceilingY` (world) and looks up steeper than `minDeg` (default 10). No raycast. */
  looksUpUnder(ceilingY: number, minDeg?: number): boolean;
  /**
   * What lies under the pointer. With it a turn goes about the point under the pointer at the start of the gesture, a
   * pan holds that point under the pointer, and the zoom heads for it down to NEAR_SURFACE. One look per gesture start
   * and per burst of the wheel, never per frame.
   */
  setPick(pick: SurfacePick | null): void;
  /** The ray under a point of the page (client pixels), from the camera as it is now. */
  rayAt(clientX: number, clientY: number, out?: THREE.Ray): THREE.Ray;
  /** Fly close to what the ray meets, looking at it (a double click). False when nothing is met or the camera is locked. */
  detail(ray: THREE.Ray, instant?: boolean): boolean;
  /** Looks under the pointer so far, their total and last cost (ms). */
  aims(): { rays: number; ms: number; lastMs: number };
  /** A pan by a program (a finger carrying a figurine at an edge, a key): what lies `dx`, `dy` CSS pixels off the middle (at the target's depth) comes towards it. Not while locked. `atOnce`: the view stands there on return and does not coast on. */
  nudge(dx: number, dy: number, atOnce?: boolean): void;
  /** A key's zoom about the target: `k` > 1 nearer, < 1 farther. Not while locked. */
  zoomStep(k: number): void;
}

// OrbitControls (three 0.186) keeps its gesture and zoom steps in members its types do not show: the rig reads the
// gesture a press started, and takes the zoom over so it heads for the point under the pointer
interface OrbitInner {
  state: number;
  _pointers: number[];
  _pointerPositions: Record<number, THREE.Vector2 | undefined>;
  _dollyIn(scale: number): void;
  _dollyOut(scale: number): void;
  _updateZoomParameters(x: number, y: number): void;
  _pan(deltaX: number, deltaY: number): void;
  _panOffset: THREE.Vector3;
  _sphericalDelta: THREE.Spherical;
}
const ROTATE = 0;
const DOLLY = 1;
const PAN = 2;
const TOUCH_ROTATE = 3;
const TOUCH_PAN = 4;
const TOUCH_DOLLY_PAN = 5;
const TOUCH_DOLLY_ROTATE = 6;
/** A glide of the keys with less than this left to go is over, pixels. */
const COASTED = 0.05;

/** Going this much farther is enough for a framing composed for a wide screen, down to a frame a little upright. */
const FIT_MOST = 1.7;
/** Two poses this near are one, metres. */
const SAME = 1e-3;
/** A box held in sight keeps this much of the way to the edges of the frame free. */
const HOLD_ROOM = 1.04;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** `bounds` keeps the orbit target inside the scene, so a stray pan cannot lose it. */
export function setupCamera(dom: HTMLElement, initial: CameraView, bounds: THREE.Box3, opts: CameraOptions = {}): CameraRig {
  const now = opts.now ?? (() => performance.now());
  const reach = bounds.getSize(new THREE.Vector3()).length();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, Math.max(1200, reach * 8));
  camera.position.copy(initial.position);

  const controls = new OrbitControls(camera, dom);
  controls.target.copy(initial.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  // no stop near the target: the zoom stops near the surface under the pointer instead (NEAR_SURFACE)
  controls.minDistance = 0.05;
  controls.maxDistance = Math.max(60, reach * 1.3);
  controls.maxPolarAngle = THREE.MathUtils.degToRad(MAX_POLAR_DEG);
  controls.screenSpacePanning = true;
  // the rig zooms to the point under the pointer itself (zoomTo below)
  controls.zoomToCursor = false;
  controls.rotateSpeed = 0.7;
  // a pan at the depth of the grabbed point holds it under the pointer
  controls.panSpeed = 1;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.update();
  const inner = controls as unknown as OrbitInner;
  // the touchpad's turn and pan look under the pointer at the start of their gesture, as the mouse's do
  const wheel = setupWheel(dom, controls, 'auto', (kind, x, y) => aimAt(kind, x, y));

  let tween: { from: CameraView; to: CameraView; t: number; dur: number } | null = null;
  let changed = true;
  let locked = false;
  let size = { w: 1, h: 1 };
  // The controls orbit their own target (`orbitTarget`), which may sink the camera under the floor when it looks up.
  // `lift` raises camera and target together above it between frames, so the view tilts up instead of stopping;
  // the lifted target is pulled back along the view line into the bounds.
  let lift = 0;
  const orbitTarget = new THREE.Vector3();
  // the floor may have changed under a camera that did not move
  let stale = false;
  let staleWithin = 0;
  let settling = false;
  let floor: FloorProbe | null = null;
  let floorTop = Infinity;
  // The floor height last found, kept between the looks probeDue allows; and the rig's own clock for them
  let found: (ProbeMark & { y: number | null }) | null = null;
  let clock = 0;
  const liftedCam = new THREE.Vector3();
  const liftedTarget = new THREE.Vector3();
  const look = new THREE.Vector3();
  // ── What is under the pointer ──
  let pick: SurfacePick | null = null;
  // the turn goes about this world point while `pivoting`
  const pivot = new THREE.Vector3();
  let pivoting = false;
  // the zoom heads for `p`; where the pointer was, when it was last used and looked for (a ZoomMark); `hit`: `p` lies
  // on a surface, else it is a point in empty space that moves on with the camera
  let zoomAt: { p: THREE.Vector3; x: number; y: number; t: number; looked: number; hit: boolean } | null = null;
  // the surface point the current gesture started on: a pan holds it under the pointer
  let grab: THREE.Vector3 | null = null;
  // how far the last surface found lay, for a zoom into empty space
  let lastDepth: number | null = null;
  const fitDir = new THREE.Vector3();
  let zoomPtr: { x: number; y: number } | null = null;
  // the zoom asked of the controls since their last update: a factor on the distance to the zoom point
  let zoomK = 1;
  const aimStats = { rays: 0, ms: 0, lastMs: 0 };
  const ray = new THREE.Ray();
  const fwd = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const turnFrom = new THREE.Quaternion();
  const turnBy = new THREE.Quaternion();
  const facing = new THREE.Matrix4();
  const targetBefore = new THREE.Vector3();
  const unlift = () => {
    if (!lift) return;
    camera.position.y -= lift;
    controls.target.copy(orbitTarget);
  };
  const relift = () => {
    orbitTarget.copy(controls.target);
    if (lift) {
      camera.position.y += lift;
      const p = camera.position;
      const t = controls.target;
      const [x, y, z] = pullInside([p.x, p.y, p.z], [t.x, t.y + lift, t.z], bounds.min.toArray(), bounds.max.toArray(), controls.minDistance);
      t.set(x, y, z);
    }
    liftedCam.copy(camera.position);
    liftedTarget.copy(controls.target);
  };
  const setLift = (next: number) => {
    if (next === lift) return;
    unlift();
    lift = next;
    relift();
    // a click before the next frame picks through the camera's matrix
    camera.updateMatrixWorld();
  };
  // A pose written from outside since the last call (a debug tool) is taken as it is, and its floor looked for afresh
  const takeOutside = () => {
    if (lift && (!camera.position.equals(liftedCam) || !controls.target.equals(liftedTarget))) {
      lift = 0;
      found = null;
    }
  };
  const rayAt = (clientX: number, clientY: number, out = new THREE.Ray()): THREE.Ray => {
    const r = dom.getBoundingClientRect();
    camera.updateMatrixWorld();
    out.origin.setFromMatrixPosition(camera.matrixWorld);
    out.direction.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1, 0.5)
      .unproject(camera).sub(out.origin).normalize();
    return out;
  };
  const lookAlong = (r: THREE.Ray): THREE.Vector3 | null => {
    if (!pick) return null;
    const t0 = performance.now();
    const p = pick(r);
    aimStats.lastMs = performance.now() - t0;
    aimStats.ms += aimStats.lastMs;
    aimStats.rays++;
    return p;
  };
  // nothing under the pointer: a point along it, as far as the last surface found or the target, at least EMPTY_DEPTH
  const emptyPoint = (r: THREE.Ray) =>
    r.at(Math.max(EMPTY_DEPTH, lastDepth ?? camera.position.distanceTo(controls.target)), new THREE.Vector3());
  // `want` metres along the line from `from` in `dir` (unit), moved to where that line runs inside the bounds, never
  // nearer than minDistance; null when it never does. A target there is left alone by the clamp of the next update
  const BOX_EPS = 1e-6;
  const alongInside = (from: THREE.Vector3, dir: THREE.Vector3, want: number): number | null => {
    const span = lineInBox([from.x, from.y, from.z], [dir.x, dir.y, dir.z], bounds.min.toArray(), bounds.max.toArray());
    if (!span) return null;
    const lo = Math.max(span[0] + BOX_EPS, controls.minDistance);
    const hi = span[1] - BOX_EPS;
    return hi < lo ? null : THREE.MathUtils.clamp(want, lo, hi);
  };
  // The target moves along the view line to the depth of `p`, but only as far as the line stays inside the bounds:
  // the view does not change, and the target stays near what is looked at
  const rebase = (p: THREE.Vector3) => {
    takeOutside();
    camera.getWorldDirection(fwd);
    const want = tmp.copy(p).sub(camera.position).dot(fwd);
    if (want < controls.minDistance) return;
    unlift();
    const depth = alongInside(camera.position, fwd, want);
    if (depth !== null) controls.target.copy(camera.position).addScaledVector(fwd, depth);
    relift();
  };
  // A target a turn, a zoom or a pan has carried out of the bounds slides back along the view line (unlifted pose), so
  // the clamp of the next update never turns the view
  const fitTarget = () => {
    if (bounds.containsPoint(controls.target)) return;
    const len = fitDir.copy(controls.target).sub(camera.position).length();
    if (len < 1e-9) return;
    fitDir.divideScalar(len);
    const depth = alongInside(camera.position, fitDir, len);
    if (depth !== null) controls.target.copy(camera.position).addScaledVector(fitDir, depth);
  };
  // Note what a look found: the gesture's point for the pan, its distance for a later zoom into empty space
  const found3 = (p: THREE.Vector3 | null) => {
    grab = p ? p.clone() : null;
    if (p) lastDepth = camera.position.distanceTo(p);
  };
  // One look at the start of a gesture: a turn goes about the point, a pan holds it, a zoom (a pinch, the middle button) heads for it
  const aimAt = (kind: 'turn' | 'pan' | 'zoom', x: number, y: number) => {
    if (locked || !pick) return;
    const r = rayAt(x, y, ray);
    const p = lookAlong(r);
    found3(p);
    pivoting = kind === 'turn' && p !== null;
    if (p && pivoting) pivot.copy(p);
    const t = now();
    zoomAt = kind === 'zoom' ? { p: p ?? emptyPoint(r), x, y, t, looked: t, hit: p !== null } : null;
    zoomPtr = null;
    if (p) rebase(p);
  };
  // Where a zoom step heads, in the world as the camera stands now (lifted); null: the target (a scripted step)
  const zoomPoint = (): typeof zoomAt => {
    const ptr = zoomPtr;
    zoomPtr = null;
    const st = inner.state;
    // a pinch or a middle-button drag keeps the point its gesture started with
    if (zoomAt && (st === DOLLY || st === TOUCH_DOLLY_PAN || st === TOUCH_DOLLY_ROTATE)) return zoomAt;
    if (!ptr) return null;
    const t = now();
    const what = zoomAim(zoomAt, ptr.x, ptr.y, t);
    if (zoomAt && what === 'keep') {
      zoomAt.t = t;
      return zoomAt;
    }
    const r = rayAt(ptr.x, ptr.y, ray);
    if (zoomAt && what === 'slide') {
      zoomAt.p.copy(r.at(r.origin.distanceTo(zoomAt.p), tmp));
      Object.assign(zoomAt, { x: ptr.x, y: ptr.y, t });
      return zoomAt;
    }
    const p = lookAlong(r);
    found3(p);
    zoomAt = { p: p ?? emptyPoint(r), x: ptr.x, y: ptr.y, t, looked: t, hit: p !== null };
    pivoting = false;
    if (p) rebase(p);
    return zoomAt;
  };
  // The zoom asked since the last update, about `at` (lifted world; null: the target), applied to the unlifted pose:
  // camera and target scale towards it together, so the view keeps its direction and the point its place on the screen
  const zoomTo = (aim: typeof zoomAt, lifted: number): boolean => {
    const k = zoomK;
    zoomK = 1;
    const at = aim?.p ?? null;
    const c = at ? tmp.set(at.x, at.y - lifted, at.z) : tmp.copy(controls.target);
    const dist = camera.position.distanceTo(c);
    if (dist < 1e-9) return false;
    if (aim && !aim.hit) {
      // Empty space: no surface to stop at. Camera, target and the point ahead move on together along the pointer ray,
      // so the zoom never stalls and the target keeps its distance (a pan after it still moves)
      const step = tmp2.copy(c).sub(camera.position).multiplyScalar(1 - Math.min(Math.max(k, 0), controls.maxDistance / dist));
      if (step.lengthSq() < 1e-18) return false;
      camera.position.add(step);
      controls.target.add(step);
      aim.p.add(step);
      return true;
    }
    let s = zoomDistance(dist, k, NEAR_SURFACE, controls.maxDistance) / dist;
    // the target keeps within the controls' range, or their clamp would move the camera on the next update
    const reach = camera.position.distanceTo(controls.target);
    if (reach > 0) s = THREE.MathUtils.clamp(s, controls.minDistance / reach, controls.maxDistance / reach);
    if (Math.abs(s - 1) < 1e-12) return false;
    camera.position.sub(c).multiplyScalar(s).add(c);
    controls.target.sub(c).multiplyScalar(s).add(c);
    return true;
  };
  inner._updateZoomParameters = (x, y) => {
    zoomPtr = { x, y };
  };
  inner._dollyIn = (scale) => {
    zoomK *= scale;
  };
  inner._dollyOut = (scale) => {
    zoomK /= scale;
  };
  // A pan moves camera and target across the view at the target's depth; scaled to the depth of the gesture's point
  // instead, it holds that point under the pointer wherever the target had to stay (inside the bounds)
  const panAtTarget = inner._pan.bind(controls);
  inner._pan = (deltaX, deltaY) => {
    let k = 1;
    const reach = camera.position.distanceTo(controls.target);
    if (grab && reach > 1e-9) {
      fwd.copy(controls.target).sub(camera.position).divideScalar(reach);
      const depth = tmp.copy(grab).sub(camera.position).dot(fwd);
      if (depth > controls.minDistance) k = depth / reach;
    }
    panAtTarget(deltaX * k, deltaY * k);
  };
  // OrbitControls also calls update() from its own pointer, wheel and key handlers: every call orbits the unlifted pose
  const orbit = controls.update.bind(controls);
  controls.update = (deltaTime?: number | null) => {
    const zoomAtNow = zoomK !== 1 ? zoomPoint() : null;
    takeOutside();
    const lifted = lift;
    unlift();
    bounds.clampPoint(controls.target, controls.target);
    const turning = pivoting;
    if (turning) {
      turnFrom.setFromRotationMatrix(facing.lookAt(camera.position, controls.target, camera.up));
      targetBefore.copy(controls.target);
    }
    let moved = orbit(deltaTime ?? null);
    if (turning) {
      // The controls turned camera and target about the target by R; shifting both by (P - t) - R(P - t) makes it a
      // turn about the pivot P instead, which then keeps its place on the screen
      turnBy.copy(camera.quaternion).multiply(turnFrom.invert());
      if (1 - Math.abs(turnBy.w) > 1e-15) {
        const v = tmp.set(pivot.x, pivot.y - lifted, pivot.z).sub(targetBefore);
        const shift = tmp2.copy(v).applyQuaternion(turnBy).negate().add(v);
        camera.position.add(shift);
        controls.target.add(shift);
      }
    }
    if (zoomK !== 1) moved = zoomTo(zoomAtNow, lifted) || moved;
    fitTarget();
    relift();
    // an indoor scene keeps the camera in its room: whatever the gesture, the eye stops at the walls
    if (opts.room && !opts.room.containsPoint(camera.position)) {
      opts.room.clampPoint(camera.position, camera.position);
      moved = true;
    }
    // a click before the next frame picks through the camera's matrix
    if (moved) camera.updateMatrixWorld();
    return moved;
  };
  // A press only marks where its gesture starts; the look waits for the first move, so a click costs no ray
  let pressed: { kind: 'turn' | 'pan' | 'zoom'; x: number; y: number } | null = null;
  dom.addEventListener('pointerdown', (e: PointerEvent) => {
    // OrbitControls heard the press first (it listens from its constructor) and knows what gesture it starts
    pressed = null;
    if (!controls.enabled) return;
    const st = inner.state;
    if (st === TOUCH_DOLLY_PAN || st === TOUCH_DOLLY_ROTATE || (st === TOUCH_PAN && inner._pointers.length > 1)) {
      // the second finger: the point under the middle of the two
      const [a, b] = inner._pointers.map((id) => inner._pointerPositions[id]);
      if (a && b) pressed = { kind: st === TOUCH_DOLLY_ROTATE ? 'turn' : 'zoom', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    } else if (st === ROTATE || st === TOUCH_ROTATE) pressed = { kind: 'turn', x: e.clientX, y: e.clientY };
    else if (st === PAN || st === TOUCH_PAN) pressed = { kind: 'pan', x: e.clientX, y: e.clientY };
    else if (st === DOLLY) {
      pressed = { kind: 'zoom', x: e.clientX, y: e.clientY };
      // three hands its zoom (clientX, clientX) at a middle-button press: the zoom goes along the right ray even with no pick
      zoomPtr = { x: e.clientX, y: e.clientY };
    }
  });
  // On the document, added before OrbitControls adds its own move listener at each press: heard before it turns anything
  const doc = dom.ownerDocument;
  doc.addEventListener('pointermove', () => {
    if (!pressed) return;
    const { kind, x, y } = pressed;
    pressed = null;
    aimAt(kind, x, y);
  });
  doc.addEventListener('pointerup', () => (pressed = null));
  controls.addEventListener('change', () => (changed = true));
  controls.addEventListener('start', () => (tween = null));

  const flyTo = (view: CameraView, instant = false, force = false): number => {
    if (locked && !force) return 0;
    // the floor of the new pose is looked for from the pose itself, and nothing of the last gesture carries over
    found = null;
    pivoting = false;
    zoomAt = null;
    zoomK = 1;
    grab = null;
    if (instant) {
      tween = null;
      lift = 0;
      camera.position.copy(view.position);
      controls.target.copy(view.target);
      controls.update();
      changed = true;
      return 0;
    }
    const dist = camera.position.distanceTo(view.position) + controls.target.distanceTo(view.target);
    tween = {
      from: { position: camera.position.clone(), target: controls.target.clone() },
      to: { position: view.position.clone(), target: view.target.clone() },
      t: 0,
      dur: THREE.MathUtils.clamp(0.7 + dist / 60, 0.8, 1.8),
    };
    return tween.dur;
  };

  /** What the keys have asked for and the view has not gone yet, pixels: it glides there (`COASTED`). */
  const coast = { x: 0, y: 0 };
  controls.addEventListener('start', () => (coast.x = coast.y = 0));
  /** Past one edge of the scene the view still goes along it, and what was asked past it is forgotten. */
  function slideAlong(dx: number, dy: number): void {
    if ((dx === 0 && dy === 0) || slide(dx, dy)) return;
    if (dx === 0 || dy === 0 || !slide(dx, 0)) coast.x = 0;
    if (dx === 0 || dy === 0 || !slide(0, dy)) coast.y = 0;
  }
  /** The view goes by so many pixels in one step, or stays when its line would leave the scene; whether it went. */
  function slide(dx: number, dy: number): boolean {
    // what an earlier gesture still coasts by is dropped, and one step without the damping takes the whole way
    inner._panOffset.set(0, 0, 0);
    inner._sphericalDelta.set(0, 0, 0);
    inner._pan(-dx, -dy);
    const was = [camera.position, controls.target, orbitTarget, liftedCam, liftedTarget].map((v) => [v, v.clone()] as const);
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    // The view line has left the scene: the target finds no place on it, and the clamp of the next update would turn the view
    if (bounds.distanceToPoint(orbitTarget) > 1e-6) {
      for (const [v, before] of was) v.copy(before);
      camera.updateMatrixWorld();
      return false;
    }
    return true;
  }

  const upright = (): boolean => camera.aspect <= 1;
  /** The view last asked to hold its box and what came of it: while the camera stands there, a turned phone asks again. */
  let framed: { of: CameraView; ask: (view: CameraView) => CameraView; to: CameraView } | null = null;
  const framing = (ask: (view: CameraView) => CameraView) => (view: CameraView): CameraView => {
    const to = ask(view);
    framed = view.holds ? { of: view, ask, to } : null;
    return to;
  };
  /** The screen was turned: a view nobody has moved since is framed for the new one. A phone's keyboard changes the height alone. */
  function reframe(): void {
    if (!framed || locked) return;
    const at = tween ? tween.to : { position: camera.position, target: controls.target };
    // a storey looked at raises the camera and its target alike
    const by = at.position.clone().sub(framed.to.position);
    const raised = new THREE.Vector3(0, by.y, 0);
    if (by.distanceTo(raised) > SAME || at.target.clone().sub(framed.to.target).distanceTo(raised) > SAME) return;
    raised.y -= tween ? 0 : lift;
    const to = framed.ask(framed.of);
    framed.to = to;
    flyTo({ position: to.position.clone().add(raised), target: to.target.clone().add(raised) }, true);
  }

  function inSight(view: CameraView): CameraView {
    if (!view.holds) return view;
    const back = view.position.clone().sub(view.target);
    const now = back.length();
    // a large scene is seen whole from farther than a hand may otherwise go
    controls.maxDistance = Math.max(controls.maxDistance, now);
    if (!upright()) return view;
    const frame = new THREE.Matrix4().lookAt(view.position, view.target, camera.up).invert();
    const up = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    let far = 0;
    const corner = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      const { min, max } = view.holds;
      corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).sub(view.target).applyMatrix4(frame);
      far = Math.max(far, corner.z + HOLD_ROOM * Math.max(Math.abs(corner.y) / up, Math.abs(corner.x) / (up * camera.aspect)));
    }
    if (far <= now) return view;
    controls.maxDistance = Math.max(controls.maxDistance, far);
    return { ...view, position: back.multiplyScalar(far / now).add(view.target) };
  }

  return {
    camera,
    controls,
    wheel,
    flyTo,
    setLocked(on) {
      locked = on;
      controls.enabled = !on;
    },
    isLocked: () => locked,
    nudge(dx, dy, atOnce = false) {
      if (locked) return;
      tween = null;
      // at the target's depth: no point of an earlier gesture holds the pan
      grab = null;
      changed = true;
      if (atOnce) {
        coast.x = coast.y = 0;
        return slideAlong(dx, dy);
      }
      coast.x += dx;
      coast.y += dy;
    },
    zoomStep(k) {
      if (locked || !(k > 0)) return;
      tween = null;
      // about the target: neither the pointer nor the point of an earlier gesture
      zoomAt = null;
      zoomPtr = null;
      zoomK /= k;
      changed = true;
    },
    update(dt) {
      const prevY = camera.position.y;
      clock += dt;
      if (tween || locked) coast.x = coast.y = 0;
      if (coast.x !== 0 || coast.y !== 0) {
        const done = Math.hypot(coast.x, coast.y) < COASTED;
        const step = { x: coast.x * (done ? 1 : controls.dampingFactor), y: coast.y * (done ? 1 : controls.dampingFactor) };
        coast.x -= step.x;
        coast.y -= step.y;
        slideAlong(step.x, step.y);
        changed = true;
      }
      const flying = tween !== null;
      if (tween) {
        // a flight writes whole poses: no lift is carried from one of its frames to the next
        lift = 0;
        tween.t = Math.min(1, tween.t + dt / tween.dur);
        const k = ease(tween.t);
        camera.position.lerpVectors(tween.from.position, tween.to.position, k);
        controls.target.lerpVectors(tween.from.target, tween.to.target, k);
        if (tween.t >= 1) {
          tween = null;
          found = null;
        }
        changed = true;
      }
      changed = controls.update() || changed;
      // A changed floor is looked at again, moving or not: never sooner than the spacing of looks, and only within the
      // height the change asked for (a moving object: near the floor; a level shown or hidden: anywhere, once)
      const recheck = stale && floor !== null && (found === null || clock - found.t >= PROBE_GAP - 1e-9)
        && camera.position.y - lift - (found?.y ?? bounds.min.y) < staleWithin;
      // The floor is looked for only while the camera moves: an idle camera costs nothing
      if (changed || settling || recheck) {
        const p = camera.position;
        const orbitY = p.y - lift;
        let wanted = 0;
        if (!floor || !aboveAll(orbitY, floorTop)) {
          // a flight looks from its own path, not from where the camera was lifted to on its last frame
          const from = flying ? floorProbeY(orbitY, orbitY) : floorProbeY(prevY, orbitY);
          if (floor && (recheck || probeDue(found, p.x, p.z, clock, from))) {
            let y = floor(p.x, p.z, from);
            // nothing under a camera already sunk below the floor (a pose written there): look from the orbit's target
            const fromTarget = orbitTarget.y + FLOOR_STEP;
            if (y === null && fromTarget > from) y = floor(p.x, p.z, fromTarget);
            found = { x: p.x, z: p.z, t: clock, from, y };
            stale = false;
            staleWithin = 0;
          }
          wanted = floorLift(orbitY, floorBelow(found?.y ?? null, bounds.min.y));
        } else {
          found = null;
          stale = false;
          staleWithin = 0;
        }
        const next = flying ? wanted : settleLift(lift, wanted, dt);
        settling = next !== wanted;
        if (next !== lift) {
          setLift(next);
          changed = true;
        }
      }
      const moving = changed || tween !== null || settling;
      changed = false;
      return moving;
    },
    resize(width, height) {
      const turned = width !== size.w && (upright() || width <= height);
      size = { w: Math.max(1, width), h: Math.max(1, height) };
      camera.aspect = size.w / size.h;
      // Narrow portrait screens: widen the vertical FOV so the scene still fits
      camera.fov = camera.aspect < 0.8 ? 52 : 40;
      camera.updateProjectionMatrix();
      changed = true;
      if (turned) reframe();
    },
    fit: framing((view) => {
      const k = THREE.MathUtils.clamp(1.5 / camera.aspect, 1, FIT_MOST);
      if (k === 1) return inSight(view);
      const offset = view.position.clone().sub(view.target);
      const dist = offset.length() * k;
      // Portrait screens: look more steeply down so the footprint fills the tall frame
      const steep = THREE.MathUtils.clamp((1 - camera.aspect) * 0.6, 0, 0.35);
      offset.normalize().lerp(new THREE.Vector3(0, 1, 0), steep).normalize().multiplyScalar(dist * (1 - steep * 0.5));
      return inSight({ ...view, position: offset.add(view.target) });
    }),
    hold: framing(inSight),
    setFloor(probe, top = Infinity) {
      floor = probe;
      floorTop = top;
      found = null;
      changed = true;
    },
    refloor(within = Infinity) {
      stale = true;
      staleWithin = Math.max(staleWithin, within);
    },
    looksUpUnder(ceilingY, minDeg) {
      return looksUpUnder(camera.position.y, camera.getWorldDirection(look).y, ceilingY, minDeg);
    },
    setPick(next) {
      pick = next;
    },
    rayAt,
    detail(r, instant = false) {
      if (locked) return false;
      const p = lookAlong(r);
      if (!p) return false;
      const d = camera.position.distanceTo(p);
      // from where the camera is, so the flight is short and keeps the side the detail was seen from
      const back = d > 1e-6 ? camera.position.clone().sub(p).divideScalar(d) : camera.getWorldDirection(new THREE.Vector3()).negate();
      flyTo({ position: p.clone().addScaledVector(back, detailDistance(d)), target: p.clone() }, instant);
      return true;
    },
    aims: () => ({ ...aimStats }),
  };
}
