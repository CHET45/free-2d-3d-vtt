// The recording of a session.

import type { RecordRequests } from '../../shared/protocol.ts';
import type { Family, TableDeps } from './context.ts';

export const recordHandlers = ({ io, play }: TableDeps): Family<RecordRequests> => ({
  'session:control': async (s, req) => {
    const result = await play.control(s.data.actor, req);
    io.to('gm').emit('session:state', play.status());
    return result;
  },
  'chronicle:places': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    play.setPlaces(req.places);
    return { ok: true };
  },
});
