// Camera paths of the measuring harness, one view per measured frame, in plain tuples so that tests need no
// three.js. Pure.

export type Vec3 = [number, number, number];

export interface View {
  position: Vec3;
  target: Vec3;
}

export interface Box {
  min: Vec3;
  max: Vec3;
}

/** How far ahead along the path a walker looks, metres: more than the orbit controls' least distance (2.2 m). */
const LOOK_AHEAD = 4;
/** How far below the eye the walker looks at that distance, metres: about 8 degrees down, inside the controls' polar limit. */
const LOOK_DOWN = 0.6;
/** The overview's direction from the centre: three-quarter, from above. */
const OVERVIEW_DIR: Vec3 = [1, 0.9, 1];
/** Room round the bounding sphere in the overview. */
const OVERVIEW_MARGIN = 1.05;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const copy = (a: Vec3): Vec3 => [a[0], a[1], a[2]];

/**
 * The whole box in view: the camera looks at its centre from three-quarter above, far enough for the bounding
 * sphere to fit the narrower of the vertical field (`fovDeg`) and the horizontal one (from `aspect`).
 */
export function overviewView(box: Box, fovDeg: number, aspect: number): View {
  const centre = scale(add(box.min, box.max), 0.5);
  const radius = length(sub(box.max, box.min)) / 2;
  const vertical = (fovDeg * Math.PI) / 180;
  const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * aspect);
  const half = Math.min(vertical, horizontal) / 2;
  const distance = (radius / Math.sin(half)) * OVERVIEW_MARGIN;
  const dir = scale(OVERVIEW_DIR, 1 / length(OVERVIEW_DIR));
  return { position: add(centre, scale(dir, distance)), target: centre };
}

/**
 * `turns` turns of the camera round its target about the vertical, as `__tokens.bench` turns it: frame `i` is
 * at `i / frames` of the way, so the first frame is the start and the loop closes on the frame after the last.
 */
export function orbitViews(start: View, frames: number, turns = 1): View[] {
  const offset = sub(start.position, start.target);
  const views: View[] = [];
  for (let i = 0; i < frames; i++) {
    const angle = (turns * Math.PI * 2 * i) / frames;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    // rotation about +y
    const rotated: Vec3 = [offset[0] * c + offset[2] * s, offset[1], -offset[0] * s + offset[2] * c];
    views.push({ position: add(start.target, rotated), target: copy(start.target) });
  }
  return views;
}

/** The point at arc length `d` along the polyline and the direction of its segment there. */
function along(points: readonly Vec3[], lengths: readonly number[], d: number): { point: Vec3; dir: Vec3 } {
  let i = 0;
  while (i < lengths.length - 1 && d > lengths[i]) {
    d -= lengths[i];
    i++;
  }
  const a = points[i];
  const b = points[i + 1];
  const seg = sub(b, a);
  const len = lengths[i];
  const dir = len > 0 ? scale(seg, 1 / len) : [1, 0, 0] as Vec3;
  return { point: add(a, scale(dir, Math.min(d, len))), dir };
}

export interface WalkOptions {
  /** Eye height over the ground, metres. */
  eye: number;
  /** Height of the standable ground under a point, or null where there is none (the point's own height is used). */
  ground(p: Vec3): number | null;
}

/**
 * A walk along `points` at even speed by length, the eye `eye` metres over the ground under each frame, looking
 * ahead along the path and a little down. Ground heights are looked up here, before any frame is measured.
 */
export function walkViews(points: readonly Vec3[], frames: number, o: WalkOptions): View[] {
  if (points.length === 0) throw new Error('a walk needs at least one point');
  const path = points.length === 1 ? [points[0], add(points[0], [LOOK_AHEAD, 0, 0])] : points;
  const lengths: number[] = [];
  for (let i = 0; i + 1 < path.length; i++) lengths.push(length(sub(path[i + 1], path[i])));
  const total = lengths.reduce((s, l) => s + l, 0);
  const views: View[] = [];
  for (let i = 0; i < frames; i++) {
    const t = frames > 1 ? i / (frames - 1) : 0;
    const here = along(path, lengths, t * total);
    const ground = o.ground(here.point);
    const eye: Vec3 = [here.point[0], (ground ?? here.point[1]) + o.eye, here.point[2]];
    // ahead along the path; past its end, on along the last segment
    const d = t * total + LOOK_AHEAD;
    const ahead = d <= total ? along(path, lengths, d).point : add(along(path, lengths, total).point, scale(here.dir, d - total));
    const flat = sub(ahead, here.point);
    flat[1] = 0;
    const flatLen = length(flat);
    const forward = flatLen > 1e-6 ? scale(flat, LOOK_AHEAD / flatLen) : scale([here.dir[0], 0, here.dir[2]], LOOK_AHEAD);
    if (length(forward) < 1e-6) forward[0] = LOOK_AHEAD;
    views.push({ position: eye, target: [eye[0] + forward[0], eye[1] - LOOK_DOWN, eye[2] + forward[2]] });
  }
  return views;
}
