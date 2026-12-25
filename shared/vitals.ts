// How a change of hit points and counters lands on the numbers of this moment. A press of «−», damage, healing and a
// typed «+5» are a step from what the sender saw (`was`): two of them made at once, or one that waited for the link,
// both count, whole (`over`: what had no room on the sender's number). A number typed as it is replaces what is there. Pure; the server, the page and the workshop use it alike.

import { LIMITS } from './limits.ts';
import type { Counter, Vitals } from './model.ts';
import type { CounterOp, VitalsSet } from './protocol.ts';

type Points = Pick<Vitals, 'hp' | 'hpMax' | 'hpTemp'>;
type CounterSet = Extract<CounterOp, { op: 'set' }>;

const clamp = (v: number, [min, max]: readonly [number, number]): number => Math.min(max, Math.max(min, v));

/**
 * A step moves a value between zero and its maximum and never beyond: healing stops at the maximum, damage at zero.
 * A value already outside stays where it is.
 */
export function keepWithin(next: number, current: number, max: number): number {
  if (next > current) return Math.min(next, Math.max(max, current));
  if (next < current) return Math.max(next, Math.min(0, current));
  return next;
}

/** `current` moved by `by`. */
export const stepped = (current: number, by: number, max: number, range: readonly [number, number]): number =>
  keepWithin(clamp(current + by, range), current, max);

/** Damage takes temporary hit points first; hit points stop at zero. */
export function hurt(v: Pick<Points, 'hp' | 'hpTemp'>, dmg: number): { hp: number; hpTemp: number } {
  const fromTemp = Math.min(Math.max(0, v.hpTemp), dmg);
  const rest = dmg - fromTemp;
  return { hp: rest > 0 ? Math.max(Math.min(0, v.hp), v.hp - rest) : v.hp, hpTemp: v.hpTemp - fromTemp };
}

/** The points after a change; the given object is not touched. */
export function setPoints<T extends Points>(v: T, set: VitalsSet): T {
  const next = { ...v };
  if (set.hpMax !== undefined) next.hpMax = set.hpMax;
  const hpBy = set.hp !== undefined && set.was?.hp !== undefined ? set.hp - set.was.hp + (set.over?.hp ?? 0) : undefined;
  const tempBy = set.hpTemp !== undefined && set.was?.hpTemp !== undefined ? set.hpTemp - set.was.hpTemp + (set.over?.hpTemp ?? 0) : undefined;
  if (hpBy !== undefined && tempBy !== undefined && hpBy <= 0 && tempBy <= 0) return Object.assign(next, hurt(v, -hpBy - tempBy));
  if (hpBy !== undefined) next.hp = stepped(v.hp, hpBy, next.hpMax, LIMITS.hp);
  else if (set.hp !== undefined) next.hp = set.hp;
  if (tempBy !== undefined) next.hpTemp = stepped(v.hpTemp, tempBy, LIMITS.hpTemp[1], LIMITS.hpTemp);
  else if (set.hpTemp !== undefined) next.hpTemp = set.hpTemp;
  return next;
}

/** The counter after its `set`; the given object is not touched. */
export function setCounterTo<T extends Pick<Counter, 'cur' | 'max' | 'name'>>(c: T, op: CounterSet): T {
  const next = { ...c };
  if (op.max !== undefined) next.max = op.max;
  if (op.name !== undefined) next.name = op.name;
  if (op.cur !== undefined) next.cur = op.was === undefined ? op.cur : stepped(c.cur, op.cur - op.was + (op.over ?? 0), next.max ?? LIMITS.counter[1], LIMITS.counter);
  return next;
}

/** A change of one number: `to` it, or a step to it from `was`, of which `over` had no room there. */
export interface Change { to?: number; was?: number; over?: number }

/**
 * Two changes of one number, one after the other, as one. Two steps one way add up whole. Of a step back what the first had
 * no room for stays out of the sum: five healed at the maximum and three lost are three lost.
 */
export function joined(a: Change, b: Change, range: readonly [number, number]): Change {
  if (b.to === undefined) return a;
  if (b.was === undefined || a.to === undefined) return b;
  if (a.was === undefined) return { to: b.to };
  const first = a.to - a.was;
  const oneWay = (first + (a.over ?? 0)) * (b.to - b.was + (b.over ?? 0)) >= 0;
  const over = clamp((oneWay ? a.over ?? 0 : 0) + (b.over ?? 0), LIMITS.over);
  return { to: b.to, was: clamp(b.was - first, range), ...(over === 0 ? {} : { over }) };
}
