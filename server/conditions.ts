// The conditions' rounds follow the round of the table as the zones' counters do (server/object-ops.ts tickZones): a hook
// of the round tick in server/ops.ts. Each condition with a duration loses one round per «Следующий раунд» and comes back
// by «Назад» past the round it ran out in.

import { reviveConditions, tickConditions } from '../shared/conditions.ts';
import { createUnbegun } from '../shared/lasting.ts';
import type { Unbegun } from '../shared/lasting.ts';
import type { Condition, Token, TurnState } from '../shared/model.ts';
import { roundsPassed } from '../shared/turn.ts';
import type { OpEnv, Touched } from './ops.ts';
import type { World } from './world.ts';

function untouched(): Touched {
  return { chars: new Set(), tokens: new Set(), abilities: new Set(), access: false, campaign: false, settings: false };
}

/**
 * The conditions that ran out, by holder (`c:<char>`, `t:<token>`), with what is left of them (0 or less): «Назад» past
 * the round they ran out in brings them back. Memory only; a restart of the server forgets them.
 */
const lapsed = new WeakMap<World, Map<string, Condition[]>>();
const unbegun = new WeakMap<World, Unbegun>();

/** A new session or a checkpoint restore discards the previous world's round-undo history. */
export function clearConditionHistory(w:World):void { lapsed.delete(w); unbegun.delete(w); }

/** «Закончить бой» with its box ticked: every condition with a term goes, off the sheets and off the template figurines, and is not remembered. */
export function dropTermConditions(w: World): Touched {
  const touched = untouched();
  for (const c of [...w.chars()]) {
    const list = c.conditions.filter((x) => x.rounds === null);
    if (list.length === c.conditions.length) continue;
    w.putChar({ ...c, conditions: list });
    touched.chars.add(c.id);
  }
  for (const t of [...w.tokens()]) {
    const list = (t.conditions ?? []).filter((x) => x.rounds === null);
    if (list.length === (t.conditions ?? []).length) continue;
    const next: Token = { ...t, conditions: list };
    if (list.length === 0) delete next.conditions;
    w.putToken(next);
    touched.tokens.add(t.id);
    touched.chars.add(t.char);
  }
  return touched;
}

/** `before` and `after` are the table around a change of its round; a condition whose rounds run out is taken off, a character's or a template figurine's. */
export function tickCharConditions(w: World, before: TurnState | null, after: TurnState | null, _env: OpEnv): Touched {
  const touched = untouched();
  const n = roundsPassed(before, after);
  if (n === 0) return touched;
  let early = unbegun.get(w);
  if (!early) unbegun.set(w, (early = createUnbegun()));
  const { passed, forget } = early;
  let memory = lapsed.get(w);
  if (!memory) lapsed.set(w, (memory = new Map()));
  const mem = memory;
  // the holders that are gone take what is remembered of them along
  const gone = (key: string): boolean => (key.startsWith('c:') ? !w.char(key.slice(2)) : !w.token(key.slice(2)));
  for (const key of [...mem.keys()]) if (gone(key)) mem.delete(key);
  forget((key) => gone(key.slice(0, key.indexOf('/'))));
  /** The holder's list after the tick, or null when it stays as it is. */
  const step = (key: string, list: Condition[]): Condition[] | null => {
    const was = mem.get(key) ?? [];
    if (was.length === 0 && list.every((c) => c.rounds === null)) return null;
    const counted = (c: Condition): number => (c.rounds === null ? 0 : passed(`${key}/${c.id}`, c.rounds, n));
    const ticked = tickConditions(list, counted);
    // the ones gone before: this tick's rounds apply to them alone; the ones gone now have had theirs
    const revived = reviveConditions(ticked.list, was, counted);
    const over = [...revived.gone, ...ticked.gone];
    if (over.length > 0) mem.set(key, over);
    else mem.delete(key);
    return revived.list === list ? null : revived.list;
  };
  for (const c of [...w.chars()]) {
    const list = step(`c:${c.id}`, c.conditions);
    if (list === null) continue;
    w.putChar({ ...c, conditions: list });
    touched.chars.add(c.id);
  }
  // a template's figurines keep their own
  for (const t of [...w.tokens()]) {
    if (t.vitals === null) continue;
    const list = step(`t:${t.id}`, t.conditions ?? []);
    if (list === null) continue;
    const next: Token = { ...t, conditions: list };
    if (list.length === 0) delete next.conditions;
    w.putToken(next);
    touched.tokens.add(t.id);
    touched.chars.add(t.char);
  }
  return touched;
}
