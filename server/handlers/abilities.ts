// The GM's edits of the abilities.

import type { AbilityRequests } from '../../shared/protocol.ts';
import { abilityBlock, abilityDelete, abilityNew, abilityRemark, abilitySave, abilityStatus } from '../ops.ts';
import type { Family, TableDeps } from './context.ts';

export const abilityHandlers = ({ w, opEnv, finish }: TableDeps): Family<AbilityRequests> => ({
  'ability:new': (s, req, after) => finish(abilityNew(w, s.data.actor, req, opEnv), after),
  'ability:save': (s, req, after) => finish(abilitySave(w, s.data.actor, req, opEnv), after),
  'ability:block': (s, req, after) => finish(abilityBlock(w, s.data.actor, req, opEnv), after),
  'ability:delete': (s, req, after) => finish(abilityDelete(w, s.data.actor, req.id), after),
  'ability:status': (s, req, after) => finish(abilityStatus(w, s.data.actor, req), after),
  'ability:remark': (s, req, after) => finish(abilityRemark(w, s.data.actor, req.id, req.op, opEnv), after),
});
