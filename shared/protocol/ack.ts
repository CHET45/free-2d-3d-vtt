// The answer to a request: done, or the code of a refusal with what to show.

import type { Issue } from '../issue.ts';

export type ErrCode =
  | 'bad-input' | 'not-found' | 'forbidden' | 'locked' | 'act' | 'turn' | 'taken' | 'limit' | 'rate'
  | 'stale' | 'conflict' | 'internal'
  /** A cast aimed past the ability's range: refused, never played. */
  | 'range'
  /** A wall of the 2D map stops the figurine: it is back where it was. / The map has no spot for a player's new figurine. */
  | 'wall' | 'entry'
  /** The name is taken by another browser and does not know this one: the GM is asked (`Waiting`). */
  | 'waiting'
  /** The GM paused the table (`Settings.paused`): a player's figurines, casts and things wait. */
  | 'paused'
  /** The counter an ability spends is not on the sheet or holds too little: `msg` is the whole sentence. */
  | 'counter'
  /** The damage of that line was dealt a moment before, on another page of the GM (shared/step.ts). */
  | 'dealt';
export type Ack<T = {}> = ({ ok: true } & T) | { ok: false; code: ErrCode; msg?: string; issues?: Issue[]; current?: string };
export type AckFn<T = {}> = (r: Ack<T>) => void;
