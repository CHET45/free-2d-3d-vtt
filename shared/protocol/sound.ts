// What plays at the table.

import type { AssetId } from '../model.ts';

/** The music of the table and, over it, the noise of the place: rain, a tavern, a forest. */
export type SoundChannel = 'music' | 'ambient';
export interface SoundTrack {
  /** null: silent. The name of the file stays with the GM (`asset:list`): it may say too much. */
  asset: AssetId | null;
  /** Server clock, ms, at which it began: a page that comes later joins it where it is. */
  t0: number;
  loop: boolean;
  /** 0..1, the GM's; every page has a volume of its own over it. */
  volume: number;
}
export type TableSound = Record<SoundChannel, SoundTrack>;

export interface SoundRequests {
  /** GM only: every screen plays the sound from its beginning, over what the channel played; `sound` goes to each. */
  'sound:play':     { req: { channel: SoundChannel; asset: AssetId };                res: {} };
  'sound:set':      { req: { channel: SoundChannel; loop?: boolean; volume?: number }; res: {} };
  'sound:stop':     { req: { channel: SoundChannel };                                res: {} };
}

export interface SoundEvents {
  /** Every screen: what plays at the table now. */
  sound(s: TableSound): void;
}
