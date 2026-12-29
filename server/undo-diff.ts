// What one request of the GM did to the figurines, the sheets in play and the order of turns, and how it is taken back
// (undo.ts keeps the steps). A part comes back only while it stands as the step left it: what somebody changed since stays
// and is named. Pure over the world: no sockets, no files.

import { conditionName } from '../shared/conditions.ts';
import { LIMITS } from '../shared/limits.ts';
import { deepEqual } from '../shared/merge.ts';
import type {
  Character, Condition, Counter, DeathSaves, Id, SceneObject, Token, TokenEffect, TokenPlace, TurnQueue, TurnState, Vitals,
} from '../shared/model.ts';
import { copyCarrier, tokenPlace } from '../shared/objects/carry.ts';
import type { UndoLeft } from '../shared/protocol.ts';
import { settleDeathSaves } from '../shared/rest.ts';
import { rejoinQueue, roundOf, turnAt } from '../shared/turn.ts';
import { tokenName } from './chronicle-diff.ts';
import type { WorldCapture } from './chronicle-diff.ts';
import { settleCarried } from './object-ops.ts';
import { copyVitals, emptyTouched, mergeTouched, shownIn } from './ops.ts';
import type { OpEnv, Touched } from './ops.ts';
import type { World } from './world.ts';

/** One request's change. The entities are the world's own, which replaces what it changes and never writes into it. */
export interface PlayDiff {
  /** The round of the table when the request was over: what lasts has counted on since. */
  round: number;
  chars: Array<{ id: Id; name: string; was: Character; now: Character }>;
  /** `twin`: another figurine of the character stood on the scene too. */
  tokens: Array<{ id: Id; name: string; was: Token | null; now: Token | null; twin: boolean }>;
  turn: { was: TurnState | null; now: TurnState | null } | null;
  /** What a removed figurine held, set down with it. */
  things: Array<{ was: SceneObject; now: SceneObject }>;
}

const NO_SAVES: DeathSaves = { ok: 0, fail: 0 };

/** The part of a sheet a fight changes: a character's, or a template figurine's own. */
interface Sheet { vitals: Vitals; conditions: readonly Condition[]; deathSaves: DeathSaves }
const sheetOf = (x: Character | Token): Sheet | null =>
  (x.vitals === null ? null : { vitals: x.vitals, conditions: x.conditions ?? [], deathSaves: x.deathSaves ?? NO_SAVES });

/** The counters both sheets have, whose value differs: one added or taken off is an edit of the sheet, not of the play. */
const countersMoved = (a: Vitals, b: Vitals): Counter[] => a.counters.filter((c) => b.counters.some((x) => x.id === c.id && x.cur !== c.cur));

const sameSheet = (a: Sheet | null, b: Sheet | null): boolean => a === null || b === null || (
  a.vitals.hp === b.vitals.hp && a.vitals.hpMax === b.vitals.hpMax && a.vitals.hpTemp === b.vitals.hpTemp
  && deepEqual(a.conditions, b.conditions) && deepEqual(a.deathSaves, b.deathSaves) && countersMoved(a.vitals, b.vitals).length === 0);

const samePlace = (a: TokenPlace, b: TokenPlace): boolean => deepEqual(a, b);
/** Whether it stands on the same spot, whichever way it faces. */
const sameSpot = (a: TokenPlace, b: TokenPlace): boolean => deepEqual({ ...a, ry: 0 }, { ...b, ry: 0 });

const sameToken = (a: Token, b: Token): boolean =>
  a.hidden === b.hidden && a.label === b.label && samePlace(tokenPlace(a), tokenPlace(b)) && sameSheet(sheetOf(a), sheetOf(b))
  && deepEqual(a.states ?? [], b.states ?? []) && deepEqual(a.effects ?? [], b.effects ?? []) && deepEqual(a.aura, b.aura)
  && a.height === b.height && a.openHp === b.openHp && a.toldDown === b.toldDown;

/** The turn and the round, whatever «Закончить бой» noted beside them; a table without a counter is in the first round. */
export const sameTurn = (a: TurnState | null, b: TurnState | null): boolean => roundOf(a) === roundOf(b) && deepEqual(a?.queue ?? null, b?.queue ?? null);

/** What changed between two moments of the table; null: nothing a step gives back. */
export function playDiff(before: WorldCapture, after: WorldCapture): PlayDiff | null {
  const name = (t: Token): string => tokenName(t, (id) => after.chars.get(id) ?? before.chars.get(id));
  const out: PlayDiff = { round: roundOf(after.turn), chars: [], tokens: [], turn: null, things: [] };
  for (const [id, was] of before.chars) {
    const now = after.chars.get(id);
    if (now !== undefined && now !== was && !sameSheet(sheetOf(was), sheetOf(now))) out.chars.push({ id, name: now.name, was, now });
  }
  const twin = (t: Token): boolean => [...before.tokens.values()].some((x) => x.char === t.char && x.id !== t.id);
  for (const [id, was] of before.tokens) {
    const now = after.tokens.get(id) ?? null;
    if (now === null || (now !== was && !sameToken(was, now))) out.tokens.push({ id, name: name(was), was, now, twin: twin(was) });
  }
  for (const [id, now] of after.tokens) if (!before.tokens.has(id)) out.tokens.push({ id, name: name(now), was: null, now, twin: twin(now) });
  if (before.turn !== after.turn && !sameTurn(before.turn, after.turn)) out.turn = { was: before.turn, now: after.turn };
  const gone = new Set(out.tokens.flatMap((t) => (t.now === null ? [t.id] : [])));
  if (gone.size > 0 && before.env !== after.env) {
    for (const was of before.env.objects) {
      if (was.carrier?.kind !== 'token' || !gone.has(was.carrier.id)) continue;
      const now = after.env.objects.find((o) => o.id === was.id);
      if (now !== undefined) out.things.push({ was, now });
    }
  }
  return out.chars.length + out.tokens.length === 0 && out.turn === null ? null : out;
}

// ── Taking back ──────────────────────────────────────────────────────────────

type Why = UndoLeft['why'];

/** A number the step moved from `was` to `now`: `was` while it stands, else the difference, between `lo` and `hi`. */
function numberBack(was: number, now: number, cur: number, lo: number, hi: number): { v: number; part: boolean } {
  if (was === now || cur === was) return { v: cur, part: false };
  if (cur === now) return { v: was, part: false };
  return { v: Math.min(Math.max(hi, cur), Math.max(Math.min(lo, cur), cur + was - now)), part: true };
}

/**
 * A list by id: each element the step put, changed or took off goes back while it stands as the step left it. `aged`: one
 * that comes back, with the rounds gone since; null when it has run out.
 */
function listBack<T extends { id: string }>(
  was: readonly T[], now: readonly T[], cur: readonly T[], o: { same(a: T, b: T): boolean; aged(x: T): T | null; tell(why: Why): void; max: number },
): T[] {
  const by = (list: readonly T[], id: string) => list.find((x) => x.id === id);
  const same = (a: T | undefined, b: T | undefined) => (a === undefined || b === undefined ? a === b : o.same(a, b));
  let out = [...cur];
  for (const id of new Set([...was, ...now].map((x) => x.id))) {
    const [w, n, c] = [by(was, id), by(now, id), by(out, id)];
    if (same(w, n) || same(c, w)) continue;
    if (!same(c, n)) {
      o.tell('changed');
      continue;
    }
    const back = w === undefined ? undefined : o.aged(w);
    if (back === null) o.tell('over');
    if (c !== undefined) out = back ? out.map((x) => (x === c ? back : x)) : out.filter((x) => x !== c);
    else if (back && out.length >= o.max) o.tell('changed');
    else if (back) out.splice(Math.min(was.findIndex((x) => x.id === id), out.length), 0, back);
  }
  return out;
}

/** Rounds left after `passed` more of the table; null: none. */
const agedRounds = <R extends { left: number; of: number }>(r: R, passed: number): R | null => {
  const left = Math.min(r.of, r.left - passed);
  return left > 0 ? { ...r, left } : null;
};
const agedCondition = (passed: number) => (c: Condition): Condition | null => {
  const rounds = c.rounds === null ? null : agedRounds(c.rounds, passed);
  return c.rounds !== null && rounds === null ? null : { ...c, rounds };
};
const agedEffect = (passed: number) => (e: TokenEffect): TokenEffect | null => {
  const ends = e.ends === null ? null : agedRounds(e.ends, passed);
  return e.ends !== null && ends === null ? null : { ...e, ends };
};
/** The round of the table counts them down by itself: that is nobody's change. */
const sameCondition = (a: Condition, b: Condition): boolean => a.n === b.n && a.rounds?.of === b.rounds?.of;
const sameEffect = (a: TokenEffect, b: TokenEffect): boolean => a.ends?.of === b.ends?.of && a.round === b.round && a.hidden === b.hidden;

function sheetBack(was: Sheet, now: Sheet, cur: Sheet, passed: number, tell: (why: Why) => void): Sheet {
  const v = copyVitals(cur.vitals);
  /** All or nothing: a highest value or temporary hit points somebody set anew are his word. */
  const whole = (key: 'hpMax' | 'hpTemp'): void => {
    if (was.vitals[key] === now.vitals[key] || v[key] === was.vitals[key]) return;
    if (v[key] === now.vitals[key]) v[key] = was.vitals[key];
    else tell('changed');
  };
  whole('hpMax');
  whole('hpTemp');
  const hp = numberBack(was.vitals.hp, now.vitals.hp, v.hp, 0, v.hpMax);
  if (hp.part) tell(hp.v === v.hp ? 'changed' : 'part');
  v.hp = hp.v;
  for (const w of countersMoved(was.vitals, now.vitals)) {
    const c = v.counters.find((x) => x.id === w.id);
    const n = now.vitals.counters.find((x) => x.id === w.id)!;
    if (c === undefined) continue;
    const back = numberBack(w.cur, n.cur, c.cur, 0, c.max ?? Infinity);
    if (back.part) tell(back.v === c.cur ? 'changed' : 'part');
    c.cur = back.v;
  }
  const conditions = listBack(was.conditions, now.conditions, cur.conditions, { same: sameCondition, aged: agedCondition(passed), tell, max: LIMITS.conditions });
  let { deathSaves } = cur;
  if (!deepEqual(was.deathSaves, now.deathSaves) && !deepEqual(deathSaves, was.deathSaves)) {
    if (deepEqual(deathSaves, now.deathSaves)) deathSaves = was.deathSaves;
    else tell('changed');
  }
  return settleDeathSaves({ vitals: v, conditions, deathSaves });
}

/** The figurine with a sheet of its own; nothing is written that is empty. */
function withSheet(t: Token, s: Sheet): Token {
  const { conditions: _c, deathSaves: _d, ...rest } = t;
  return {
    ...rest, vitals: s.vitals,
    ...(s.conditions.length > 0 ? { conditions: [...s.conditions] } : {}),
    ...(s.deathSaves.ok + s.deathSaves.fail > 0 ? { deathSaves: s.deathSaves } : {}),
  };
}
const withEffects = (t: Token, effects: TokenEffect[]): Token => {
  const { effects: _e, ...rest } = t;
  return effects.length > 0 ? { ...rest, effects } : rest;
};

function placed(t: Token, to: TokenPlace, w: World): Token {
  const { up: _u, carrier: _c, path: _p, ...rest } = t;
  const by = to.carrier;
  const there = by !== undefined && (by.kind === 'token' ? w.token(by.id) : w.object(by.id)) !== undefined;
  return { ...rest, p: [...to.p], ry: to.ry, ...(to.up ? { up: [...to.up] } : {}), ...(there ? { carrier: copyCarrier(by) } : {}) };
}

/** Takes the change back as far as it stands. A character, a figurine or a thing that is no more is left alone. */
export function takeBack(w: World, d: PlayDiff, env: OpEnv): { touched: Touched; left: UndoLeft[] } {
  const touched = emptyTouched();
  const left: UndoLeft[] = [];
  const tellOf = (who: string) => (why: Why): void => {
    if (!left.some((x) => x.why === why && x.who === who)) left.push({ why, who });
  };
  const passed = roundOf(w.turn) - d.round;
  const turnThen = w.turn;
  const stood = new Set([...w.tokens()].map((t) => t.char));
  const put = (t: Token, moved: boolean): void => {
    w.putToken(t);
    touched.tokens.add(t.id);
    touched.chars.add(t.char);
    if (moved) (touched.moved ??= new Set()).add(t.id);
  };

  const returned: Id[] = [];
  // the removed ones first, a rider after what carries it: what rode on them or lay in their hands finds them there
  const riders = (t: PlayDiff['tokens'][number]): number => (t.was?.carrier === undefined ? 0 : 1);
  for (const { id, was, now, name, twin } of [...d.tokens].sort((a, b) => riders(a) - riders(b))) {
    if (was === null || now !== null || w.token(id) !== undefined) continue;
    const tell = tellOf(name);
    const c = w.char(was.char);
    if (c === undefined) tell('gone');
    else if (c.unique && !twin && stood.has(c.id)) tell('there');
    else if ([...w.tokens()].length >= LIMITS.tokens) tell('full');
    else {
      const { act: _a, ...rest } = placed(was, tokenPlace(was), w);
      const vitals = c.unique ? null : copyVitals(was.vitals ?? c.vitals);
      const aged = (was.conditions ?? []).flatMap((x) => agedCondition(passed)(x) ?? []);
      const { conditions: _c, ...bare } = rest;
      put(withEffects({ ...bare, vitals, ...(aged.length > 0 ? { conditions: aged } : {}) }, (was.effects ?? []).flatMap((x) => agedEffect(passed)(x) ?? [])), false);
      returned.push(id);
    }
  }
  for (const { id, was, now, name } of d.tokens) {
    if (was === null || now === null) continue;
    const tell = tellOf(name);
    const cur = w.token(id);
    if (cur === undefined) {
      tell('gone');
      continue;
    }
    let next = cur;
    const [ws, ns, cs] = [sheetOf(was), sheetOf(now), sheetOf(cur)];
    if (ws && ns && cs && !sameSheet(ws, ns)) next = withSheet(next, sheetBack(ws, ns, cs, passed, tell));
    for (const key of ['hidden', 'label'] as const) {
      if (was[key] === now[key] || cur[key] === was[key]) continue;
      if (cur[key] === now[key]) next = { ...next, [key]: was[key] };
      else tell('changed');
    }
    if (!deepEqual(was.states ?? [], now.states ?? []) && !deepEqual(cur.states ?? [], was.states ?? [])) {
      if (deepEqual(cur.states ?? [], now.states ?? [])) {
        const { states: _s, ...rest } = next;
        next = was.states ? { ...rest, states: was.states } : rest;
      } else tell('changed');
    }
    if (!deepEqual(was.aura, now.aura) && !deepEqual(cur.aura, was.aura)) {
      if (deepEqual(cur.aura, now.aura)) {
        const { aura: _a, ...rest } = next;
        next = was.aura ? { ...rest, aura: was.aura } : rest;
      } else tell('changed');
    }
    if (was.height !== now.height && cur.height !== was.height) {
      if (cur.height === now.height) {
        const { height: _h, ...rest } = next;
        next = was.height ? { ...rest, height: was.height } : rest;
      } else tell('changed');
    }
    if (was.openHp !== now.openHp && cur.openHp !== was.openHp) {
      const { openHp: _o, ...rest } = next;
      next = was.openHp ? { ...rest, openHp: true } : rest;
    }
    if (was.toldDown !== now.toldDown && cur.toldDown !== was.toldDown) {
      const { toldDown: _d, ...rest } = next;
      next = was.toldDown ? { ...rest, toldDown: true } : rest;
    }
    if (!deepEqual(was.effects ?? [], now.effects ?? [])) {
      next = withEffects(next, listBack(was.effects ?? [], now.effects ?? [], cur.effects ?? [], { same: sameEffect, aged: agedEffect(passed), tell, max: LIMITS.tokenEffects }));
    }
    const [wp, np, cp] = [tokenPlace(was), tokenPlace(now), tokenPlace(cur)];
    let moved = false;
    if (!samePlace(wp, np) && !samePlace(cp, wp)) {
      if (!sameSpot(cp, np)) tell('changed');
      else {
        next = placed(next, { ...wp, ry: cp.ry === np.ry ? wp.ry : cp.ry }, w);
        moved = true;
      }
    }
    if (moved || !sameToken(cur, next)) put(next, moved);
  }
  for (const { id, was, now, name } of d.tokens) {
    if (was !== null || now === null) continue;
    const cur = w.token(id);
    if (cur === undefined) continue;
    if (!sameToken(cur, now)) {
      tellOf(name)('changed');
      continue;
    }
    w.dropToken(id);
    touched.tokens.add(id);
    touched.chars.add(cur.char);
  }
  // back into the hand they were set down from
  const things = d.things.filter((x) => returned.includes(x.was.carrier!.id) && deepEqual(w.object(x.now.id), x.now));
  if (things.length > 0) {
    const back = new Map(things.map((x) => [x.was.id, x.was]));
    w.setEnv({ ...w.env, objects: w.env.objects.map((o) => back.get(o.id) ?? o) }, back.keys());
    touched.objects = new Set(back.keys());
  }
  for (const { id, name, was, now } of d.chars) {
    const cur = w.char(id);
    if (cur === undefined) {
      tellOf(name)('gone');
      continue;
    }
    const s = sheetBack(sheetOf(was)!, sheetOf(now)!, sheetOf(cur)!, passed, tellOf(name));
    if (sameSheet(s, sheetOf(cur))) continue;
    w.putChar({ ...cur, vitals: s.vitals, conditions: [...s.conditions], deathSaves: s.deathSaves });
    touched.chars.add(id);
  }
  if (d.turn !== null) turnBack(w, d.turn, turnThen, returned, tellOf(''));
  if (w.turn !== turnThen) touched.turn = true;
  mergeTouched(touched, settleCarried(w, env));
  return { touched, left };
}

/** `then`: the order as the step's taking back found it, before its figurines came and went. */
function turnBack(w: World, d: { was: TurnState | null; now: TurnState | null }, then: TurnState | null, returned: readonly Id[], tell: (why: Why) => void): void {
  if (sameTurn(w.turn, d.was)) return;
  if (sameTurn(then, d.now)) {
    const q = d.was?.queue;
    if (d.was === null || q === undefined) return w.setTurn(d.was);
    const list = q.list.filter((s) => w.token(s.token) !== undefined);
    const queue: TurnQueue = { ...q, list, at: list.some((s) => s.token === q.at) ? q.at : (list[0]?.token ?? null) };
    return w.setTurn({ ...d.was, queue: q.at === null ? { ...queue, at: null } : queue });
  }
  const was = d.was?.queue;
  // the order went on without them: they take their places in it, and whose turn it is stays
  const back = was === undefined ? [] : was.list.filter((s) => returned.includes(s.token) && !(d.now?.queue?.list ?? []).some((x) => x.token === s.token));
  if (back.length === 0 || w.turn?.queue === undefined) return tell('turns');
  let next: TurnState | null = w.turn;
  for (const s of back) next = rejoinQueue(next, was!, s.token, shownIn(w));
  // it left on its turn and nobody goes since: the turn is its again
  if (next?.queue?.spent && was!.at !== null && roundOf(next) === roundOf(d.was) && back.some((s) => s.token === was!.at)) next = turnAt(next, was!.at);
  w.setTurn(next);
}

// ── The name of a step ───────────────────────────────────────────────────────

/** What the step did to one of them, and to whom; `n`: the number of a wound or a cure. */
interface Deed { what: string; n: number | null; who: string }

function sheetDeed(a: Sheet, b: Sheet, who: string): Deed {
  const by = a.vitals.hp + a.vitals.hpTemp - b.vitals.hp - b.vitals.hpTemp;
  if (by !== 0 && a.vitals.hpMax === b.vitals.hpMax) return by > 0 ? { what: 'урон', n: by, who } : { what: 'лечение', n: -by, who };
  if (a.vitals.hp !== b.vitals.hp || a.vitals.hpMax !== b.vitals.hpMax || by !== 0) return { what: 'хиты', n: null, who };
  if (!deepEqual(a.conditions, b.conditions)) {
    const put = b.conditions.filter((c) => !a.conditions.some((x) => x.id === c.id));
    const off = a.conditions.filter((c) => !b.conditions.some((x) => x.id === c.id));
    const what = put.length === 1 && off.length === 0 ? `состояние «${conditionName(put[0].id)}»`
      : off.length === 1 && put.length === 0 ? `снято «${conditionName(off[0].id)}»` : 'состояния';
    return { what, n: null, who };
  }
  const [counter] = countersMoved(a.vitals, b.vitals);
  return { what: counter === undefined ? 'спасброски от смерти' : `счётчик «${counter.name}»`, n: null, who };
}

/** The figurines a step is told by: one that took over the open numbers of its removed twin (`handOpenHp`) is no deed of the GM. */
const toldTokens = (d: PlayDiff): PlayDiff['tokens'] => d.tokens.filter(({ was, now }) => was === null || now === null
  || !d.tokens.some((x) => x.now === null && x.was?.openHp === true && x.was.char === was.char)
  || !sameToken({ ...was, openHp: undefined }, { ...now, openHp: undefined }));

function deeds(d: PlayDiff): Deed[] {
  const tokens = toldTokens(d).map(({ was, now, name: who }): Deed => {
    const deed = (what: string): Deed => ({ what, n: null, who });
    if (now === null) return deed('убрана фигурка');
    if (was === null) return deed('поставлена фигурка');
    const [a, b] = [sheetOf(was), sheetOf(now)];
    if (a && b && !sameSheet(a, b)) return sheetDeed(a, b, who);
    if (was.hidden !== now.hidden) return deed(now.hidden ? 'скрыто' : 'показано');
    if (!samePlace(tokenPlace(was), tokenPlace(now))) return deed(sameSpot(tokenPlace(was), tokenPlace(now)) ? 'поворот' : 'перемещение');
    return deed(was.label !== now.label ? 'имя фигурки' : !deepEqual(was.aura, now.aura) ? 'аура' : was.height !== now.height ? 'высота'
      : was.openHp !== now.openHp ? 'хиты для игроков' : was.toldDown !== now.toldDown ? 'что пал, для игроков' : 'эффекты');
  });
  return [...d.chars.map((c) => sheetDeed(sheetOf(c.was)!, sheetOf(c.now)!, c.name)), ...tokens];
}

const said = ({ what }: Deed, n: number | null): string => {
  if (n === null) return what;
  return what === 'урон' ? `урон ${n}` : `лечение ${n}`;
};

/**
 * The step in words, Russian, for its button: what was done, and on a second line to whom («урон 5», «фигурок: 4»). Every
 * phrase has its line in engine/gm/lang/en.ts.
 */
export function stepLabel(diffs: readonly PlayDiff[]): string {
  const all = diffs.flatMap(deeds);
  if (all.length === 0) return 'порядок ходов';
  const who = new Set(all.map((x) => x.who));
  const many = new Set(diffs.flatMap((d) => [...toldTokens(d), ...d.chars].map((x) => x.id))).size;
  const whats = new Set(all.map((x) => x.what));
  // one of them hurt twice in one step: the wounds together
  const ns = new Set(all.map((x) => x.n));
  const n = many === 1 && all[0].n !== null ? all.reduce((sum, x) => sum + (x.n ?? 0), 0) : ns.size === 1 ? all[0].n : null;
  return [whats.size > 1 ? 'изменения' : said(all[0], n), many === 1 && who.size === 1 ? all[0].who : `фигурок: ${many}`].join('\n');
}
