// The small sums of the figurine layer: angles, glides, screen distances, and what a plate shows.
// Pure: no DOM, and three.js only as a type.

import type * as THREE from 'three';
import type { Vec3 } from '../../../shared/model.ts';
import { UP, onFloor, surfaceQuat } from '../../../shared/surface.ts';
import type { Quat } from '../../../shared/surface.ts';
import type { PlateLevel } from './plates.ts';
import type { PlateMode } from './types.ts';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** A step shorter than this, metres, says nothing about where a figurine is heading. */
export const FACING_STEP = 0.3;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** The same direction, within (−π, π]: the range the table stores a facing in. */
export function wrapAngle(a: number): number {
  const w = a % TAU;
  if (w > Math.PI) return w - TAU;
  return w <= -Math.PI ? w + TAU : w;
}

/** The turn that takes `from` to `to` the short way round. */
export function shortestAngle(from: number, to: number): number {
  return wrapAngle(to - from);
}

/** Blend factor of an exponential approach for `dt` seconds: 1 − exp(−dt × rate). The same ground is covered at any frame rate. */
export function glideFactor(dt: number, rate: number): number {
  return 1 - Math.exp(-dt * rate);
}

/** Distance from (px, py) to the segment a–b. */
export function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / length2, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

/** The most a card leans back, radians. */
export const TILT_MOST = 50 * DEG;

/**
 * Yaw and backward lean that turn a card to this camera. The azimuth is the camera's own yaw, so every card of a
 * frame is parallel to the screen; the lean is what the camera is above 35°, at most 50°, so a card is never seen
 * edge-on. The camera's world matrix must be current.
 */
export function billboardAngles(camera: THREE.Camera, out = { azimuth: 0, tilt: 0 }): { azimuth: number; tilt: number } {
  const e = camera.matrixWorld.elements;
  // the third column is the camera's own Z axis, which points from the scene back at the viewer
  const up = clamp(e[9], -1, 1);
  // straight down that axis has no heading left: the screen's X axis still has one
  out.azimuth = Math.abs(up) < 0.9999999 ? Math.atan2(e[8], e[10]) : Math.atan2(-e[2], e[0]);
  out.tilt = clamp(Math.asin(up) - 35 * DEG, 0, TILT_MOST);
  return out;
}

/** Facing of something that travels from a to b, with forward as (sin ry, 0, cos ry); `fallback` for a step shorter than FACING_STEP. */
export function facingAlong(ax: number, az: number, bx: number, bz: number, fallback: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.hypot(dx, dz) < FACING_STEP ? fallback : Math.atan2(dx, dz);
}

/**
 * How much of a plate is shown. `active`: hovered, selected or in hand. `labels`: place labels are shown right now.
 * `high`: the figurine stands high over its floor; its mark «↑30» stays with it when nothing else of the plate is shown.
 */
export function plateLevel(i: {
  shown: boolean; active: boolean; pc: boolean; own: boolean; distance: number; mode: PlateMode; labels: boolean; high?: boolean;
}): PlateLevel {
  if (!i.shown) return 'off';
  if (i.active) return 'full';
  const none = i.high ? 'mark' : 'off';
  if (i.mode === 'hover') return none;
  if (!i.labels) return 'dot';
  if (i.mode === 'all' || i.pc || i.own) return i.distance <= 40 ? 'name' : 'dot';
  if (i.distance <= 20) return 'name';
  return i.distance <= 40 ? 'dot' : none;
}

/** A name longer than this many characters goes in lines on its plate. */
const NAME_LINE = 14;

/** A name in as few lines as its length asks for, of as even a length as its words allow: a plate as narrow as it can be. */
export function foldName(name: string): string {
  if (name.length <= NAME_LINE) return name;
  const words = name.trim().split(/\s+/);
  const lines = Math.min(words.length, Math.ceil(name.length / NAME_LINE));
  const fold = (wide: number): string[] => words.reduce<string[]>((out, w) => {
    const last = out.at(-1);
    if (last !== undefined && last.length + 1 + w.length <= wide) out[out.length - 1] = `${last} ${w}`;
    else out.push(w);
    return out;
  }, []);
  let wide = Math.max(...words.map((w) => w.length));
  while (fold(wide).length > lines) wide++;
  return fold(wide).join('\n');
}

export interface HpBar {
  /** Shares of the bar's width, 0..1: hit points, then temporary ones after them. */
  fill: number;
  temp: number;
  /** Above a half, from a quarter, below it. */
  state: 'ok' | 'low' | 'crit';
  /** No hit points left. */
  down: boolean;
  /** "23 / 31 +5". */
  text: string;
}

/** The bar of a plate. Temporary hit points extend it: a full bar makes room for them. */
export function hpBar(
  hp: { cur: number; max: number; temp: number },
  out: HpBar = { fill: 0, temp: 0, state: 'ok', down: false, text: '' },
): HpBar {
  const cur = Math.max(0, hp.cur);
  const temp = Math.max(0, hp.temp);
  const whole = Math.max(hp.max, cur + temp);
  out.fill = whole > 0 ? cur / whole : 0;
  out.temp = whole > 0 ? temp / whole : 0;
  const share = hp.max > 0 ? hp.cur / hp.max : 0;
  out.state = share > 0.5 ? 'ok' : share >= 0.25 ? 'low' : 'crit';
  out.down = hp.cur <= 0;
  out.text = `${hp.cur} / ${hp.max}${hp.temp > 0 ? ` +${hp.temp}` : ''}`;
  return out;
}

// ── A figurine on a surface ──────────────────────────────────────────────────

/** A drop line shorter than this, metres, says nothing: the feet are at the floor already. */
export const DROP_SHORTEST = 0.05;

/**
 * Where flat chrome (a ring, a disc, a spot) lies on the surface `up` at `at`: lifted `lift` metres along the normal, its
 * own +Y turned onto the normal. On a floor that is straight up and no turn at all.
 */
export function layOn(at: readonly number[], up: Readonly<Vec3> | undefined, lift: number): { p: Vec3; q: Quat } {
  const n = up ?? UP;
  return { p: [at[0] + n[0] * lift, at[1] + n[1] * lift, at[2] + n[2] * lift], q: surfaceQuat(n) };
}

/** The point `height` metres from the feet along the normal: over the head on a floor, below it on a ceiling. */
export function overHead(feet: readonly number[], up: Readonly<Vec3> | undefined, height: number): Vec3 {
  const n = up ?? UP;
  return [feet[0] + n[0] * height, feet[1] + n[1] * height, feet[2] + n[2] * height];
}

/**
 * Length of the thin line dropped from the feet of a figurine that does not stand on a floor down to the surface
 * found below it (`groundY`, world height), or null: on a floor, nothing below, or no real drop.
 */
export function dropLength(feet: readonly number[], up: Readonly<Vec3> | undefined, groundY: number | null): number | null {
  if (onFloor(up) || groundY === null) return null;
  const drop = feet[1] - groundY;
  return drop >= DROP_SHORTEST ? drop : null;
}

/** How far a right press may travel and still be a click rather than a pan of the camera, px. */
export const RIGHT_CLICK_PX = 6;

/** Whether a right press at `down` released at `up` is a click (the menu of a figurine); null: no press was seen. */
export function rightClick(down: { x: number; y: number } | null, up: { x: number; y: number }): boolean {
  return down !== null && Math.hypot(up.x - down.x, up.y - down.y) <= RIGHT_CLICK_PX;
}
