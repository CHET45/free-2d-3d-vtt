// `step`, which the requests of one press of the GM carry (protocol/undo.ts): the server takes it for an opaque word, except
// that one of a press of «Урон целям» names the line of its cast too, one of «Нанести урон» on an attack's damage the line of
// that roll, and the line wears the mark while the step stands.

import type { Id } from './model.ts';

/**
 * The step of a press that deals the damage of the line `line`. `knew`: how many such presses at it the page had shown the
 * GM by then: the server refuses the press ('dealt') when more of them stand, dealt on another page a moment before.
 */
export const castStep = (press: Id, line: string, knew?: number): string => `${press}${knew === undefined ? '' : `.${knew}`}@${line}`;

/** How many presses its page knew of at the line; null: the page does not say (one of before, or no such step). */
export function knewOfStep(step: string | null): number | null {
  const m = /^[^@.]*\.(\d{1,6})@/.exec(step ?? '');
  return m === null ? null : Number(m[1]);
}

/** The line a step deals the damage of; null: it is no such step. */
export function castOfStep(step: string | null): string | null {
  const at = step?.indexOf('@') ?? -1;
  return at < 0 ? null : step!.slice(at + 1);
}
