// The conditions of a sheet (spec «Лист»: the head shows them, «Игра» changes them): the catalog of D&D 5e, names typed
// by hand, and the pure steps the server and an optimistic page share: one condition in or out, the tick of the table's
// round (server/conditions.ts calls it as the zones' counters are ticked).

import { nameKey } from './ids.ts';
import { lastingLabel } from './lasting.ts';
import { LIMITS } from './limits.ts';
import type { Condition } from './model.ts';
import type { TokenCondition } from './protocol.ts';
import { t } from './i18n.ts';

/** `counted`: the condition carries a count (the levels of exhaustion). */
export interface ConditionKind { id: string; name: string; counted: boolean }

/** The conditions of the Player's Handbook, in its order; the Russian names of its translation. */
export const CONDITIONS: readonly ConditionKind[] = [
  { id: 'blinded', name: t('Ослеплён'), counted: false },
  { id: 'charmed', name: t('Очарован'), counted: false },
  { id: 'deafened', name: t('Оглох'), counted: false },
  { id: 'exhaustion', name: t('Истощение'), counted: true },
  { id: 'frightened', name: t('Испуган'), counted: false },
  { id: 'grappled', name: t('Схвачен'), counted: false },
  { id: 'incapacitated', name: t('Недееспособен'), counted: false },
  { id: 'invisible', name: t('Невидим'), counted: false },
  { id: 'paralyzed', name: t('Парализован'), counted: false },
  { id: 'petrified', name: t('Окаменел'), counted: false },
  { id: 'poisoned', name: t('Отравлен'), counted: false },
  { id: 'prone', name: t('Сбит с ног'), counted: false },
  { id: 'restrained', name: t('Опутан'), counted: false },
  { id: 'stunned', name: t('Ошеломлён'), counted: false },
  { id: 'unconscious', name: t('Без сознания'), counted: false },
];

const BY_KEY = new Map<string, string>(CONDITIONS.flatMap((c) => [[nameKey(c.id), c.id], [nameKey(c.name), c.id]] as Array<[string, string]>));

export const conditionKind = (id: string): ConditionKind | undefined => CONDITIONS.find((c) => c.id === id);

/** The name a sheet shows: the catalog's, or the id itself for a name typed by hand. */
export const conditionName = (id: string): string => conditionKind(id)?.name ?? id;

/** The id of what was typed: a catalog id when the text is one's id or name (any case, ё as е), the trimmed text otherwise; null when empty or too long. */
export function conditionId(text: string): string | null {
  const t = text.trim();
  if (t.length === 0 || t.length > LIMITS.label) return null;
  return BY_KEY.get(nameKey(t)) ?? t;
}

/** «Истощение 2 · ещё 3 р.»: the name, the count, and how many rounds are left of it, the round now counted. */
export function conditionLabel(c: Condition): string {
  const head = c.n === null ? conditionName(c.id) : `${conditionName(c.id)} ${c.n}`;
  return c.rounds === null ? head : lastingLabel(head, c.rounds);
}

/** A change of one condition: `n` its count, `rounds` a new duration (it starts over); null clears either. */
export interface ConditionSet { n?: number | null; rounds?: number | null }

/**
 * The list with condition `id` added or changed by `set`, or taken off when `set` is null. The others keep their places;
 * the given list is never written to. New rounds count from the round now; a change of the count keeps them. Refused only
 * for a new condition past LIMITS.conditions.
 */
export function withCondition(
  list: readonly Condition[], id: string, set: ConditionSet | null,
): { ok: true; list: Condition[] } | { ok: false; msg: string } {
  const at = list.findIndex((c) => c.id === id);
  if (set === null) return { ok: true, list: at < 0 ? (list as Condition[]) : list.filter((c) => c.id !== id) };
  if (at < 0 && list.length >= LIMITS.conditions) return { ok: false, msg: t`состояний не больше ${LIMITS.conditions}` };
  const was: Condition = at < 0 ? { id, n: null, rounds: null } : list[at];
  const next: Condition = { id, n: was.n, rounds: was.rounds === null ? null : { ...was.rounds } };
  if (set.n !== undefined) next.n = set.n;
  if (set.rounds !== undefined) next.rounds = set.rounds === null ? null : { left: set.rounds, of: set.rounds };
  const out = list.slice();
  if (at < 0) out.push(next);
  else out[at] = next;
  return { ok: true, list: out };
}

/**
 * Steps of conditions waiting to be sent, folded by id so that a long wait never grows past what the reader takes
 * (LIMITS.conditionSteps): each id keeps its last change, its members merged; a removal followed by a change stays as the
 * two steps (the condition comes back new). The ids that start with a removal go first, so a full list makes room before a
 * new one arrives; beyond the limit the oldest steps go.
 */
export function compactConditionSteps(steps: readonly TokenCondition[]): TokenCondition[] {
  const by = new Map<string, { removed: boolean; set: ConditionSet | null }>();
  for (const s of steps) {
    const was = by.get(s.id);
    // a later step of an id moves it to the end of the order
    by.delete(s.id);
    if (s.set === null) by.set(s.id, { removed: true, set: null });
    else by.set(s.id, { removed: was?.removed ?? false, set: { ...(was?.set ?? {}), ...s.set } });
  }
  const first: TokenCondition[] = [];
  const rest: TokenCondition[] = [];
  for (const [id, g] of by) {
    if (!g.removed) rest.push({ id, set: g.set });
    else {
      first.push({ id, set: null });
      if (g.set !== null) first.push({ id, set: g.set });
    }
  }
  const out = [...first, ...rest];
  return out.length > LIMITS.conditionSteps ? out.slice(-LIMITS.conditionSteps) : out;
}

/**
 * The rounds of the table passed for each condition with a duration (roundsPassed of shared/turn.ts; negative when the
 * table went back): what is left drops by it, never above its total; one that runs out is taken off,
 * named in `out` and handed back in `gone` with what is left of it (0 or less), so that the fight going back can revive
 * it (reviveConditions). Nothing to change answers the same list.
 */
export function tickConditions(list: readonly Condition[], passed: (c: Condition) => number): { list: Condition[]; out: string[]; gone: Condition[] } {
  if (list.every((c) => c.rounds === null)) return { list: list as Condition[], out: [], gone: [] };
  const out: string[] = [];
  const gone: Condition[] = [];
  const kept: Condition[] = [];
  let changed = false;
  for (const c of list) {
    const n = c.rounds === null ? 0 : passed(c);
    if (c.rounds === null || n === 0) {
      kept.push(c);
      continue;
    }
    const left = Math.min(c.rounds.left - n, c.rounds.of);
    if (left <= 0) {
      out.push(c.id);
      gone.push({ ...c, rounds: { ...c.rounds, left } });
      changed = true;
    } else if (left !== c.rounds.left) {
      kept.push({ ...c, rounds: { ...c.rounds, left } });
      changed = true;
    } else {
      kept.push(c);
    }
  }
  return { list: changed ? kept : (list as Condition[]), out, gone };
}

/**
 * The conditions that ran out (`gone`, with what is left of them, 0 or less) after `passed` more rounds: one the table went
 * back past comes back at the end of the list; the others stay gone, further or nearer. One whose id is on the list again
 * (put on by hand meanwhile) is forgotten. Nothing revived answers the same list.
 */
export function reviveConditions(list: readonly Condition[], gone: readonly Condition[], passed: (c: Condition) => number): { list: Condition[]; gone: Condition[] } {
  const back: Condition[] = [];
  const still: Condition[] = [];
  for (const c of gone) {
    if (c.rounds === null || list.some((x) => x.id === c.id)) continue;
    const left = Math.min(c.rounds.left - passed(c), c.rounds.of);
    (left > 0 ? back : still).push({ ...c, rounds: { ...c.rounds, left } });
  }
  return { list: back.length === 0 ? (list as Condition[]) : [...list, ...back], gone: still };
}
