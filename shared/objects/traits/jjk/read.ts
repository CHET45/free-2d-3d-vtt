// Reading the JJK behaviours of an object, from a record of version 2 or a player's view (shared/objects/traits/read.ts
// reads the rest).

import type { Id, ObjectMade } from '../../../model.ts';
import type { Traited } from '../read.ts';

export const madeOf = (o: Traited): Partial<Pick<ObjectMade, 'char'>> & Omit<ObjectMade, 'char'> | undefined => o.traits?.['jjk.made'];
export const memoOf = (o: Traited): { marks: number; past: ReadonlyArray<Id | null> } | undefined => o.traits?.['jjk.memo'];
export const isCursed = (o: Traited): boolean => o.traits?.['jjk.cursed'] !== undefined;

/** A thing holds cursed energy: marked so, or it remembers its holders (the Core holds it by definition). */
export const holdsCursed = (o: Traited): boolean => isCursed(o) || memoOf(o) !== undefined;

/** What a cast aiming at a thing learns of it by the pack (`CastThing`); the pages' aim reads the same off a view. */
export const castMarks = (o: Traited): { cursed: boolean } => ({ cursed: holdsCursed(o) });
