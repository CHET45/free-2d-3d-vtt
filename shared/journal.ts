// What the server and the page agree on about a line of the journal.

import type { Id } from './model.ts';

/**
 * The id of a roll's line: the event `roll` is that line on the page, the history carries it under the same id. A line
 * id is opaque: it counts nothing, so the lines a viewer lacks leave no gap in what it gets.
 */
export const rollLineId = (rollId: Id): string => `r-${rollId}`;

/** The id of a cast's line, the same in the GM's version and in the players'. */
export const castLineId = (castId: Id): string => `c-${castId}`;
