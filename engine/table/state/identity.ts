// Who a typed name means when it is not a player's: a player who types his character's name («Акира») instead of
// his own (Rem) is offered that character and its owner's name, so he lands on his sheet without making anything.

import { nameKey, sameName } from '../../../shared/ids.ts';
import type { CharView } from '../../../shared/view.ts';

/** A word of a character's name may stand for it from this many letters on: «Дорин» for «Илья Дорин». */
const WORD_MIN = 3;

const words = (name: string): string[] => nameKey(name).split(/[\s\-.,]+/u).filter((w) => w.length >= WORD_MIN);

/**
 * The player characters another player holds whose name `typed` is: the whole name first; when none has it, the ones
 * with a word of that name equal to it. Empty when `typed` owns a character itself, since then it is a player's name.
 */
export function charsNamed(typed: string, chars: readonly CharView[]): CharView[] {
  const key = nameKey(typed);
  if (key === '' || chars.some((c) => sameName(c.owner, typed))) return [];
  const held = chars.filter((c) => c.kind === 'pc' && c.owner !== null);
  const whole = held.filter((c) => nameKey(c.name) === key);
  if (whole.length > 0 || key.length < WORD_MIN) return whole;
  return held.filter((c) => words(c.name).includes(key));
}
