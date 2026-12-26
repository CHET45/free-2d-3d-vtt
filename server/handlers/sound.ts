// What plays at the table. The GM's helper turns the music alone, of the tracks marked for him; each step of his is a line
// for the GM, under his name.

import type { SoundRequests } from '../../shared/protocol.ts';
import { mayHelp } from '../../shared/permissions.ts';
import type { Family, TableDeps } from './context.ts';

/** The name without what every file of sound ends with. */
const trackName = (name: string): string => name.replace(/\.(?:mp3|ogg|oga|m4a)$/i, '') || name;

export const soundHandlers = ({ assets, sound, helper, record }: TableDeps): Family<SoundRequests> => ({
  'sound:play': async (s, req) => {
    const a = s.data.actor;
    const v = mayHelp(a, 'music');
    if (!v.ok) return v;
    const track = assets.get(req.asset);
    if (a.role !== 'gm') {
      if (req.channel !== 'music') return { ok: false, code: 'forbidden' };
      // one not marked is as one that is not there: which files the GM has is no answer of the server
      if (!track || !helper.marks().includes(req.asset)) return { ok: false, code: 'not-found' };
      record({ kind: 'help:sound', did: 'play', asset: req.asset, name: trackName(track.name) }, a);
    }
    if (track?.kind !== 'sound') return { ok: false, code: 'not-found' };
    sound.play(req.channel, req.asset);
    return { ok: true };
  },
  'sound:set': async (s, req) => {
    const a = s.data.actor;
    const v = mayHelp(a, 'music');
    if (!v.ok) return v;
    if (a.role !== 'gm') {
      if (req.channel !== 'music' || req.loop !== undefined) return { ok: false, code: 'forbidden' };
      if (req.volume !== undefined && req.volume !== sound.now().music.volume) record({ kind: 'help:sound', did: 'volume', volume: req.volume }, a);
    }
    sound.set(req.channel, req);
    return { ok: true };
  },
  'sound:stop': async (s, req) => {
    const a = s.data.actor;
    const v = mayHelp(a, 'music');
    if (!v.ok) return v;
    if (a.role !== 'gm') {
      if (req.channel !== 'music') return { ok: false, code: 'forbidden' };
      if (sound.now().music.asset !== null) record({ kind: 'help:sound', did: 'stop' }, a);
    }
    sound.stop(req.channel);
    return { ok: true };
  },
  'sound:list': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    // a track whose file is gone is still moved, and stays while others go: only a new one needs its file
    const were = new Map(sound.now().music.list?.items.map((i) => [i.asset, i.name]));
    const items = req.items.map(({ asset, ms }) => {
      const name = assets.get(asset)?.name ?? were.get(asset);
      return { asset, ms, ...(name === undefined ? {} : { name }) };
    });
    if (items.some((i) => !were.has(i.asset) && assets.get(i.asset)?.kind !== 'sound')) return { ok: false, code: 'not-found' };
    sound.list(items, req.shuffle);
    return { ok: true };
  },
  'sound:next': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    return sound.next(req.index) ? { ok: true } : { ok: false, code: 'not-found' };
  },
  'sound:mark': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    if (req.on && assets.get(req.asset)?.kind !== 'sound') return { ok: false, code: 'not-found' };
    if (!sound.mark(req.asset, req.on)) return { ok: false, code: 'limit' };
    helper.tell();
    return { ok: true };
  },
});
