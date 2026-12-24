// Characters: made, changed, taken and given back.

import type { CharacterRequests } from '../../shared/protocol.ts';
import { charClaim, charCreate, charDelete, charPatch, charRelease } from '../ops.ts';
import { createBucket, MAKES } from '../rate.ts';
import type { Family, TableDeps } from './context.ts';

export function characterHandlers({ clock, w, opEnv, finish, lockedOut }: TableDeps): Family<CharacterRequests> {
  /** Characters of the players: another name is another count of `maxOwned`, so all of them together have a pace. */
  const makes = createBucket(MAKES, clock);

  return {
    'char:create': (s, req, after) => {
      const locked = lockedOut(s);
      if (locked) return locked;
      const player = s.data.actor.role !== 'gm';
      if (player && !makes.has()) return Promise.resolve({ ok: false, code: 'rate' });
      const r = charCreate(w, s.data.actor, req, opEnv);
      if (player && r.ok) makes.take();
      return finish(r, after);
    },
    'char:patch': (s, req, after) => finish(charPatch(w, s.data.actor, req, opEnv), after),
    'char:claim': (s, req, after) => lockedOut(s) ?? finish(charClaim(w, s.data.actor, req.id), after),
    'char:release': (s, req, after) => lockedOut(s) ?? finish(charRelease(w, s.data.actor, req.id, opEnv), after),
    'char:delete': (s, req, after) => finish(charDelete(w, s.data.actor, req.id, opEnv), after),
  };
}
