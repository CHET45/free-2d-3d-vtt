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
});
