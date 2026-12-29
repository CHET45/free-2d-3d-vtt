// `step`, which the requests of one press of the GM carry (protocol/undo.ts): the server takes it for an opaque word, except
// that one of a press of «Урон целям» names the line of its cast too, one of «Нанести урон» on an attack's damage the line of
// that roll, and the line wears the mark while the step stands.

import type { Id } from './model.ts';

/** The step of a press that deals the damage of the cast at `line`. */
export const castStep = (press: Id, line: string): string => `${press}@${line}`;

/** The line a step deals the damage of; null: it is no such step. */
export function castOfStep(step: string | null): string | null {
  const at = step?.indexOf('@') ?? -1;
  return at < 0 ? null : step!.slice(at + 1);
}
