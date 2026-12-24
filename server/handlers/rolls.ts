// Rolls of dice.

import type { RollRequests } from '../../shared/protocol.ts';
import type { Family, TableDeps } from './context.ts';

export const rollHandlers = ({ rolls }: TableDeps): Family<RollRequests> => ({
  // a roll touches nothing of the world: no delta, no file
  'roll': async (s, req) => rolls.roll(s, req),
  'roll:landed': async (s, req) => rolls.landed(s, req.id),
});
