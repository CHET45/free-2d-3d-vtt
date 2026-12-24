// Rolls of dice, and the GM's requests for one.

import type { RollRequests } from '../../shared/protocol.ts';
import type { Family, TableDeps } from './context.ts';

export const rollHandlers = ({ rolls, rollAsks }: TableDeps): Family<RollRequests> => ({
  // a roll touches nothing of the world: no delta, no file
  'roll': async (s, req) => {
    if (req.ask === undefined) return rolls.roll(s, req);
    const { actor } = s.data;
    const answer = rollAsks.accept(actor, req);
    if (answer === null) return { ok: false, code: 'not-found' };
    const { ack, event } = rolls.rollFor(s, answer);
    if (event !== null) rollAsks.drawn(actor, req.ask, event);
    return ack;
  },
  'roll:landed': async (s, req) => rolls.landed(s, req.id),
  'roll:ask': async (s, req) => (s.data.actor.role === 'gm' ? rollAsks.ask(req) : { ok: false, code: 'forbidden' }),
  'roll:unask': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    rollAsks.close(req.id);
    return { ok: true };
  },
});
