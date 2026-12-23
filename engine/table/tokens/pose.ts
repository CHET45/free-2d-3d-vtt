// What effects did to one figurine in one frame, and the rules by which their contributions add up.
// Pure: no DOM, no three.js.

export interface PoseValues {
  /** Carry of the whole token, world metres. */
  cx: number; cy: number; cz: number;
  /** Offset of the body alone, world metres. */
  ox: number; oy: number; oz: number;
  yaw: number; pitch: number; roll: number;
  sx: number; sy: number; sz: number;
  opacity: number;
  /** Premultiplied sums: each colour times its amount, and the amounts. */
  tr: number; tg: number; tb: number; ta: number;
  /** False once an effect hid the base disc and the plate. */
  chrome: boolean;
  /** Frame in which it was last written. */
  frame: number;
}

export function identityPose(): PoseValues {
  return {
    cx: 0, cy: 0, cz: 0, ox: 0, oy: 0, oz: 0, yaw: 0, pitch: 0, roll: 0, sx: 1, sy: 1, sz: 1,
    opacity: 1, tr: 0, tg: 0, tb: 0, ta: 0, chrome: true, frame: -1,
  };
}

const REST: Readonly<PoseValues> = Object.freeze(identityPose());

export function copyPose(to: PoseValues, from: Readonly<PoseValues>): PoseValues {
  return Object.assign(to, from);
}

/** Resets `v` when it belongs to an older frame, then stamps it. */
export function openPose(v: PoseValues, frame: number): void {
  if (v.frame === frame) return;
  copyPose(v, REST);
  v.frame = frame;
}

/** True when the pose of `frame` differs from identity. */
export function isPosed(v: Readonly<PoseValues>, frame: number): boolean {
  return v.frame === frame && (
    v.cx !== 0 || v.cy !== 0 || v.cz !== 0 || v.ox !== 0 || v.oy !== 0 || v.oz !== 0
    || v.yaw !== 0 || v.pitch !== 0 || v.roll !== 0 || v.sx !== 1 || v.sy !== 1 || v.sz !== 1
    || v.opacity !== 1 || v.ta !== 0 || !v.chrome
  );
}

// An effect that hands over something that is not a number must not take the figurine off the screen for the
// other effects on it: such a contribution is dropped whole.
const finite = (a: number, b: number, c: number) => Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c);
const unit = (v: number) => Math.min(1, Math.max(0, v));

export function addCarry(v: PoseValues, x: number, y: number, z: number): void {
  if (!finite(x, y, z)) return;
  v.cx += x;
  v.cy += y;
  v.cz += z;
}

export function addMove(v: PoseValues, x: number, y: number, z: number): void {
  if (!finite(x, y, z)) return;
  v.ox += x;
  v.oy += y;
  v.oz += z;
}

export function addTurn(v: PoseValues, yaw: number, pitch = 0, roll = 0): void {
  if (!finite(yaw, pitch, roll)) return;
  v.yaw += yaw;
  v.pitch += pitch;
  v.roll += roll;
}

export function scaleBy(v: PoseValues, x: number, y: number, z: number): void {
  if (!finite(x, y, z)) return;
  v.sx *= x;
  v.sy *= y;
  v.sz *= z;
}

export function fadeBy(v: PoseValues, opacity: number): void {
  if (!Number.isFinite(opacity)) return;
  v.opacity *= unit(opacity);
}

/** `r`, `g`, `b` in the renderer's working colour space. */
export function addTint(v: PoseValues, r: number, g: number, b: number, amount: number): void {
  if (!finite(r, g, b) || !Number.isFinite(amount)) return;
  const a = unit(amount);
  v.tr += r * a;
  v.tg += g * a;
  v.tb += b * a;
  v.ta += a;
}

export function hideChrome(v: PoseValues): void {
  v.chrome = false;
}

/** The colour the tints of a pose mix to, written into `out` when there is one, and how far to mix towards it: 0..1. */
export function tintOf(v: Readonly<PoseValues>, out: { r: number; g: number; b: number }): number {
  if (v.ta <= 0) return 0;
  out.r = v.tr / v.ta;
  out.g = v.tg / v.ta;
  out.b = v.tb / v.ta;
  return Math.min(1, v.ta);
}
