// What plays at the table.

import type { SoundRequests } from '../../shared/protocol.ts';
import type { Family, TableDeps } from './context.ts';

export const soundHandlers = ({ assets, sound }: TableDeps): Family<SoundRequests> => ({
  'sound:play': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    if (assets.get(req.asset)?.kind !== 'sound') return { ok: false, code: 'not-found' };
    sound.play(req.channel, req.asset);
    return { ok: true };
  },
  'sound:set': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    sound.set(req.channel, req);
    return { ok: true };
  },
  'sound:stop': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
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
});
