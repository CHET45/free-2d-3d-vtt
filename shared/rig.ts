// Rig figurines in the data: the grammar of the ids of rigs, acts and states, and how a token's lasting states and
// current act are read and compared. Pure: no three, no DOM, no Node.

import type { ActTarget, TokenAct, TokenAura, TokenState } from './model.ts';

/** The id of a rig, an act or a state: lower-case Latin letters, digits, '-' and '_', a letter first, at most 32. */
export const RIG_ID = /^[a-z][a-z0-9_-]{0,31}$/;

export const isRigId = (v: unknown): v is string => typeof v === 'string' && RIG_ID.test(v);

/** The states as a rig frame reads them: by id, a state without a number counts 1. */
export function rigStates(states: readonly TokenState[] | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of states ?? []) out[s.id] = s.n ?? 1;
  return out;
}

export function sameStates(a: readonly TokenState[] | undefined, b: readonly TokenState[] | undefined): boolean {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((s, i) => s.id === y[i].id && s.n === y[i].n);
}

export function sameTarget(a: ActTarget | undefined, b: ActTarget | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if ('p' in a) return 'p' in b && a.p[0] === b.p[0] && a.p[1] === b.p[1] && a.p[2] === b.p[2];
  if ('token' in a) return 'token' in b && a.token === b.token;
  return 'object' in b && a.object === b.object;
}

export function sameAct(a: TokenAct | undefined, b: TokenAct | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return a.id === b.id && a.t0 === b.t0 && sameTarget(a.target, b.target);
}

export function copyTarget(t: ActTarget): ActTarget {
  if ('p' in t) return { p: [t.p[0], t.p[1], t.p[2]] };
  return 'token' in t ? { token: t.token } : { object: t.object };
}

export const copyAura = (a: TokenAura): TokenAura => ({ r: a.r, color: a.color, ...(a.gm ? { gm: true } : {}) });

export const copyStates = (states: readonly TokenState[]): TokenState[] => states.map((s) => {
  const out: TokenState = s.n === undefined ? { id: s.id } : { id: s.id, n: s.n };
  if (s.name !== undefined) out.name = s.name;
  if (s.round !== undefined) out.round = s.round;
  return out;
});

/** A copy; `target` false leaves the target out (a viewer who may not know what it aims at). */
export function copyAct(act: TokenAct, target = true): TokenAct {
  const out: TokenAct = { id: act.id, t0: act.t0 };
  if (target && act.target !== undefined) out.target = copyTarget(act.target);
  return out;
}
