// Which track of the music's list plays at a moment of the server's clock. One rule for the server (server/sound.ts) and
// every page (engine/table/sound.ts): at the end of a track the list moves on by the clock alone, so no page has to say so,
// a page that comes later lands in the same place, and the pages switch together without waiting for the server. The list is
// the GM's: everybody else gets the track that plays and, in its last seconds, the one after it (`heardOf`).

import type { SoundTrack } from './protocol.ts';

/** So long before its beginning the next track is told, for a page to load its first seconds. */
export const AHEAD_MS = 25_000;

/** True when the channel plays its list: the tracks follow each other and none repeats by itself. */
export const listed = (s: SoundTrack): boolean => s.asset !== null && s.list !== undefined && s.list.at >= 0;

/**
 * What plays at `now`: the track of the list whose time it is, with the moment it began. Without a list, the track as it
 * is. A list that does not start again stays on its last track, which is then over.
 */
export function playing(s: SoundTrack, now: number): SoundTrack {
  if (s.next !== undefined && now >= s.next.t0) {
    const { next, ...rest } = s;
    return { ...rest, ...next };
  }
  const list = s.list;
  if (!list || !listed(s)) return s;
  const n = list.order.length;
  const ms = (at: number): number => list.items[list.order[at]].ms;
  let { at } = list;
  let t0 = s.t0;
  if (now < t0 + ms(at)) return s;
  if (s.loop) {
    // a round of the list is as long from any of its tracks
    const round = list.items.reduce((sum, i) => sum + i.ms, 0);
    t0 += Math.floor((now - t0) / round) * round;
  }
  while (now >= t0 + ms(at) && (s.loop || at < n - 1)) {
    t0 += ms(at);
    at = (at + 1) % n;
  }
  return { ...s, asset: list.items[list.order[at]].asset, t0, list: { ...list, at } };
}

/** The server's clock at which `playing` gives another track; null when it never will by itself. */
export function nextChange(s: SoundTrack): number | null {
  if (s.next !== undefined) return s.next.t0;
  const list = s.list;
  if (!list || !listed(s) || (!s.loop && list.at >= list.order.length - 1)) return null;
  return s.t0 + list.items[list.order[list.at]].ms;
}

/** What everybody but the GM is told of the channel at `now`: no list, no order, not even that there are more tracks. */
export function heardOf(s: SoundTrack, now: number): SoundTrack {
  const { list, ...track } = playing(s, now);
  if (list === undefined || list.at < 0 || track.asset === null) return track;
  const end = nextChange({ ...track, list });
  return { ...track, loop: false, ...(end === null || now < end - AHEAD_MS ? {} : { next: { asset: playing({ ...track, list }, end).asset!, t0: end } }) };
}
