// Characters: made, changed, taken and given back, deleted and brought back.

import { LIMITS } from '../../shared/limits.ts';
import type { Character } from '../../shared/model.ts';
import type { CharacterRequests } from '../../shared/protocol.ts';
import { parseCharacterFile } from '../../shared/validate.ts';
import { captureWorld, changeLines } from '../chronicle-diff.ts';
import { charClaim, charCreate, charDelete, charPatch, charRelease, charRestore } from '../ops.ts';
import { createBucket, MAKES } from '../rate.ts';
import type { Removed } from '../store/backups.ts';
import { parseStored } from '../store/collection.ts';
import type { Family, TableDeps } from './context.ts';

export function characterHandlers({ clock, w, opEnv, backups, log, finish, lockedOut, record, safely, placeOf }: TableDeps): Family<CharacterRequests> {
  /** Characters of the players: another name is another count of `maxOwned`, so all of them together have a pace. */
  const makes = createBucket(MAKES, clock);
  /** The sheet of a deleted character; null: the server would not read it. */
  const sheetOf = (c: Removed): Character | null => {
    const r = parseStored(c.bytes, LIMITS.fileBytes.characters, 'characters', (raw) => parseCharacterFile(raw, c.id, opEnv.hooks));
    return r.ok ? r.value : null;
  };
  /** The copies on their way back: a second press comes before the first one's file is written. */
  const returning = new Set<string>();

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
    'char:removed': async () => ({
      ok: true,
      items: (await backups.removed('characters', LIMITS.removedList)).flatMap((r) => {
        const c = sheetOf(r);
        return c === null ? [] : [{ id: r.id, copy: r.copy, name: c.name, at: r.at, owner: c.owner }];
      }),
    }),
    'char:restore': async (s, { id, copy }, after) => {
      const key = `${id}/${copy}`;
      const found = returning.has(key) ? null : await backups.removedOne('characters', id, copy);
      const c = found && sheetOf(found);
      if (!c) return { ok: false, code: 'not-found' };
      // from here to the change nothing awaits: the lines are read off the world around this request alone
      const before = safely(() => captureWorld(w), null);
      const r = charRestore(w, s.data.actor, c, opEnv);
      if (r.ok && before) for (const line of safely(() => changeLines(before, w, { place: placeOf }), [])) record(line, s.data.actor);
      const done = await finish(r, after);
      if (!r.ok) return done;
      returning.add(key);
      // the copy leaves the list once the sheet is on the disk
      after.wait = (after.wait ?? Promise.resolve()).then(() => backups.returned('characters', id, copy)).catch((e: unknown) => {
        log(`Копия characters/${id}/${copy} не помечена возвращённой: ${e instanceof Error ? e.message : String(e)}`);
      }).finally(() => returning.delete(key));
      return done;
    },
  };
}
