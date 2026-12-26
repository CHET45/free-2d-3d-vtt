// What plays at the table.

import type { AssetId } from '../model.ts';

/** The music of the table and, over it, the noise of the place: rain, a tavern, a forest. */
export type SoundChannel = 'music' | 'ambient';
export interface SoundTrack {
  /** null: silent. The name of the file stays with the GM (`asset:list`): it may say too much. */
  asset: AssetId | null;
  /** Server clock, ms, at which it began: a page that comes later joins it where it is. */
  t0: number;
  /** With a list playing: the list starts again after its last track; false to everybody but the GM, whom the server tells every turn. */
  loop: boolean;
  /** 0..1, the GM's; every page has a volume of its own over it. */
  volume: number;
  /** The music only and the GM alone: his list of tracks. `shared/sound.ts` says which of them plays at a moment of the clock. */
  list?: SoundList;
  /** What plays after it by itself, and from when: told to everybody but the GM in its last seconds, to be loaded in time. */
  next?: { asset: AssetId; t0: number };
}
export interface SoundListItem {
  asset: AssetId;
  /** Its length, ms, as the GM's browser read it: the list moves on by the clock, not by a page. */
  ms: number;
  /** What the file is called, as the server knew it last: it names the track to the GM once the file is gone. */
  name?: string;
}
export interface SoundList {
  /** In the GM's order, each track once. */
  items: SoundListItem[];
  shuffle: boolean;
  /** Indexes of `items` in the order they play; the server shuffles it, so it is the same everywhere. */
  order: number[];
  /** The place in `order` of the track that `asset` and `t0` hold; -1: the channel plays no list. */
  at: number;
}
export type TableSound = Record<SoundChannel, SoundTrack>;

/** A helper of the GM (`mayHelp`) sends the first three for the music alone: of the tracks marked for him, and never the loop. */
export interface SoundRequests {
  /** Every screen plays the sound from its beginning, over what the channel played; `sound` goes to each. */
  'sound:play':     { req: { channel: SoundChannel; asset: AssetId };                res: {} };
  'sound:set':      { req: { channel: SoundChannel; loop?: boolean; volume?: number }; res: {} };
  'sound:stop':     { req: { channel: SoundChannel };                                res: {} };
  /** GM only: the list of the music; what plays goes on, in its new place. A track that was not on it needs its file. */
  'sound:list':     { req: { items: Array<Omit<SoundListItem, 'name'>>; shuffle: boolean }; res: {} };
  /** GM only: the music goes to the track `index` of `items`, unless the list has just come to it (another device asked for the same); a list not playing starts. */
  'sound:next':     { req: { index: number };                                        res: {} };
  /** GM only: his helper may play this track, and reads its name; or no more. The marks come back as `sound:marks`. */
  'sound:mark':     { req: { asset: AssetId; on: boolean };                          res: {} };
}

export interface SoundEvents {
  /** Every screen: what plays at the table now, at each change and at each turn of the list. */
  sound(s: TableSound): void;
  /** GM only: the tracks marked for his helper, all of them on every change. */
  'sound:marks'(list: AssetId[]): void;
}
