// The rounds of the table and the order of turns.

import type { TurnRequests } from '../../shared/protocol.ts';
import { turnSet } from '../ops.ts';
import type { Family, TableDeps } from './context.ts';

export const turnHandlers = ({ w, opEnv, finish }: TableDeps): Family<TurnRequests> => ({
  'turn:set': (s, req, after) => finish(turnSet(w, s.data.actor, req.op, opEnv), after),
});
