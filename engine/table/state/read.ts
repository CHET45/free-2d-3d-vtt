// The only code that knows how a view is laid out. Pure: no DOM, no three.js.

import { lastingDefense } from '../../../shared/lasting.ts';
import type { CalcNum } from '../../../shared/sheet-calc.ts';
import type { Id } from '../../../shared/model.ts';
import type { AbilityView, CharGm, CharSheet, CharView, Hp, TokenView } from '../../../shared/view.ts';

/** The viewer holds the numbers of this character, not only its card. */
export const hasSheet = (c: CharView): c is CharSheet | CharGm => c.view !== 'card';

/**
 * Защита as the server computed it for this viewer, with what the lasting effects of `tokens` (its figurines) add. A
 * view from before the numbers of the sheet (an older server) carries only the final number: no addends then.
 */
export function defenseOf(c: CharSheet | CharGm, tokens: readonly TokenView[] = []): CalcNum {
  const base = c.calc?.defense ?? { value: c.defense, parts: [], override: null };
  // what the lasting effects on the given figurines add while they last, shown and never stored (`defenseTokens`
  // says which figurines count: every one of a unique character, the one in view of a template)
  if (tokens.length === 0) return base;
  const effects = tokens.filter((t) => t.char === c.id).flatMap((t) => t.effects ?? []);
  return effects.length === 0 ? base : lastingDefense(base, effects, c.calc?.mods ?? [], c.ceAbility ?? null);
}

/**
 * The figurines whose lasting effects count in a character's Защита: every one of a unique character; of a template only
 * the figurine in view (`token`), as each keeps its own conditions, and none without one (its sheet of defaults).
 */
export function defenseTokens(c: CharView, all: readonly TokenView[], token: Id | null): TokenView[] {
  if (c.view !== 'card' && !c.unique) return token === null ? [] : all.filter((t) => t.id === token);
  return all.filter((t) => t.char === c.id);
}

/** Only the GM holds the status, so only the GM sees the mark: anything not effectively approved. */
export const isDraft = (a: AbilityView): boolean => a.view === 'gm' && a.effective !== 'approved';

/** HP as this view carries it: a card has its own copy (null for an NPC), a sheet and the GM's view have the vitals. */
export function publicHp(c: CharView): Hp | null {
  if (c.view === 'card') return c.hp;
  return { hp: c.vitals.hp, hpMax: c.vitals.hpMax, hpTemp: c.vitals.hpTemp };
}

/** How full the bar is, 0..1; 0 when there is no maximum. */
export function hpPercent(v: Hp): number {
  return v.hpMax > 0 ? Math.min(1, Math.max(0, v.hp / v.hpMax)) : 0;
}
