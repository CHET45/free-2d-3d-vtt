// What the server and the page agree on about a line of the journal.

import type { Id } from './model.ts';
import type { JournalEntry } from './protocol.ts';

/**
 * The id of a roll's line: the event `roll` is that line on the page, the history carries it under the same id. A line
 * id is opaque: it counts nothing, so the lines a viewer lacks leave no gap in what it gets.
 */
export const rollLineId = (rollId: Id): string => `r-${rollId}`;

/**
 * The id of the line of what the GM's helper did (server/journal.ts): a service line that every page of the GM gets, asked
 * for or not. The mark is in the id, since the file of the journal keeps it with the line.
 */
export const helperLineId = (id: Id): string => `h-${id}`;
export const isHelperLine = (lineId: string): boolean => lineId.startsWith('h-');

/** The id of a cast's line, the same in the GM's version and in the players'. */
export const castLineId = (castId: Id): string => `c-${castId}`;

/** A line that divides the journal, of the kind `say` for the sake of older pages and programs: nobody wrote it to anybody. */
export const isMark = (e: Pick<JournalEntry, 'kind'> & { mark?: unknown }): boolean => e.kind === 'say' && e.mark !== undefined;
