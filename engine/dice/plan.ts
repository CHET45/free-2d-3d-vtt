// From a roll the server made to a throw on the roller's screen: which dice, a simulated throw run to rest, the turn
// of each die's numbering so the face that came up carries the server's value, and when playback lands.

import type { RollPart } from '../../shared/dice.ts';
import { hash32 } from '../../shared/rng.ts';
import { qmul, type Q } from './math.ts';
import { orientFor, shapeOf, type LabelStyle, type ShapeKind } from './shapes.ts';
import { pushRadius, simulate, type Obstacle, type Quality, type SimResult } from './sim.ts';

/** One die on the table: its solid, how it is written, the label that must come up, and whether it counts. */
export interface PlannedDie { kind: ShapeKind; style: LabelStyle; value: number; kept: boolean }

/** Half the tray's width and depth at floor level, in world units of the dice layer (a die of scale 1 is ~1 unit). */
export interface Tray { halfX: number; halfZ: number }

export interface Throw {
  dice: PlannedDie[];
  sim: SimResult;
  /** Per die, the turn of its numbering: draw it as `pose · turn`. */
  turns: Q[];
  /** The dice and the simulation are drawn at this scale, so the tray holds many dice. */
  scale: number;
}

/** The dice land this long before the server's deadline (ROLL_MAX): the cap of the master plan. */
export const LAND_MARGIN_MS = 500;
/** Below this much time left the throw is shown at rest at once: a blur of motion helps nobody. */
const MIN_PLAY_MS = 250;

const d10 = (n: number): number => (n === 0 ? 10 : n);

export function diceOfRoll(parts: readonly RollPart[]): PlannedDie[] {
  const out: PlannedDie[] = [];
  for (const part of parts) {
    if (part.kind !== 'dice') continue;
    part.faces.forEach((face, i) => {
      const kept = part.kept[i] !== false;
      if (part.sides === 100) {
        // 100 is 00 and 0; otherwise the tens die shows (v mod 100) div 10 and the units die v mod 10
        out.push({ kind: 10, style: 'tens', value: d10(Math.floor((face % 100) / 10)), kept });
        out.push({ kind: 10, style: 'units', value: d10(face % 10), kept });
      } else {
        out.push({ kind: part.sides, style: 'plain', value: face, kept });
      }
    });
  }
  return out;
}

/** The number a d100 pair reads: tens 00..90 plus units 0..9, with 00 and 0 together meaning 100. */
export function valueOf(tens: PlannedDie, units: PlannedDie): number {
  const t = tens.value % 10;
  const u = units.value % 10;
  return t === 0 && u === 0 ? 100 : t * 10 + u;
}

function seedOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Dice drawn smaller when there are many, so they cover about a third of the tray at most. */
function scaleFor(n: number, tray: Tray): number {
  const area = 4 * tray.halfX * tray.halfZ;
  const s = Math.sqrt((0.3 * area) / (5 * Math.max(1, n)));
  return Math.max(0.35, Math.min(1, s));
}

/**
 * `obstacles`: dice of other throws resting in the same part of the tray, in tray units (`restCircles`); the new dice
 * keep clear of them.
 */
export function planThrow(
  roll: { id: string; parts: readonly RollPart[] },
  o: { tray: Tray; quality: Quality; obstacles?: readonly Obstacle[] },
): Throw {
  const dice = diceOfRoll(roll.parts);
  const scale = scaleFor(dice.length, o.tray);
  const seed = seedOf(roll.id);
  const bounds = { minX: -o.tray.halfX / scale, maxX: o.tray.halfX / scale, minZ: -o.tray.halfZ / scale, maxZ: o.tray.halfZ / scale };
  const shapes = dice.map((d) => shapeOf(d.kind));
  const obstacles = (o.obstacles ?? []).map((c) => ({ x: c.x / scale, z: c.z / scale, r: c.r / scale }));
  const sim = simulate({ shapes, seed, bounds, quality: o.quality, obstacles });
  const turns = dice.map((d, i) => orientFor(shapes[i], sim.ups[i], d.value, hash32(seed, i)));
  return { dice, sim, turns, scale };
}

/** Where the dice of a throw rest, as circles in tray units: the obstacles of a later throw in the same place. */
export function restCircles(t: Throw): Obstacle[] {
  const k = (t.sim.frames - 1) * 7;
  return t.dice.map((d, i) => ({
    x: t.sim.poses[i][k] * t.scale,
    z: t.sim.poses[i][k + 2] * t.scale,
    r: pushRadius(shapeOf(d.kind)) * t.scale,
  }));
}

/** The orientation die `i` is drawn in at rest. */
export function finalTurn(t: Throw, i: number): Q {
  const k = (t.sim.frames - 1) * 7;
  const p = t.sim.poses[i];
  return qmul([p[k + 3], p[k + 4], p[k + 5], p[k + 6]], t.turns[i]);
}

/** When playback starts and lands, in server ms, and how much faster than real time it runs. */
export interface Schedule { start: number; rate: number; landAt: number }

/**
 * A throw that arrives on time plays at real speed. One that arrives late plays faster so it lands at
 * t0 + maxMs − LAND_MARGIN_MS; with almost no time left the dice are shown at rest at once.
 */
export function schedule(o: { now: number; t0: number; maxMs: number; duration: number }): Schedule {
  const endBy = o.t0 + o.maxMs - LAND_MARGIN_MS;
  const ms = o.duration * 1000;
  const left = endBy - o.now;
  if (left >= ms) return { start: o.now, rate: 1, landAt: o.now + ms };
  if (left >= MIN_PLAY_MS) return { start: o.now, rate: ms / left, landAt: endBy };
  return { start: o.now, rate: Infinity, landAt: o.now };
}

/** Seconds into the simulated throw at server time `now`; `duration` once landed. */
export function simTimeAt(s: Schedule, now: number, duration: number): number {
  if (now >= s.landAt) return duration;
  return Math.min(duration, Math.max(0, ((now - s.start) * s.rate) / 1000));
}
