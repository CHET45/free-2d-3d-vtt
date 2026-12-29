// Characters: made, changed, taken and given back, deleted and brought back.

import { LIMITS } from '../../shared/limits.ts';
import type { Character } from '../../shared/model.ts';
import type { CharacterRequests, UndoLeft } from '../../shared/protocol.ts';
import { parseCharacterFile } from '../../shared/validate.ts';
import { captureWorld, changeLines } from '../chronicle-diff.ts';
import { charClaim, charCreate, charDelete, charPatch, charRelease, charRestore, emptyTouched } from '../ops.ts';
import { giveBack } from '../gift-back.ts';
import { giftMark, itemGive } from '../gifts.ts';
import { createBucket, MAKES } from '../rate.ts';
import type { Removed } from '../store/backups.ts';
import { parseStored } from '../store/collection.ts';
import type { Family, TableDeps } from './context.ts';

export function characterHandlers({ clock, w, opEnv, backups, log, finish, journal, lockedOut, record, safely, placeOf, undo }: TableDeps): Family<CharacterRequests> {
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
    'item:give': (s, req, after) => {
      const a = s.data.actor;
      const r = itemGive(w, a, req, opEnv);
      if (!r.ok) return finish(r, after);
      const { gift: g, kept } = r.data;
      after.kept = kept;
      // the GM's own goes back by his Ctrl+Z; a player's by its line of the journal, and takes no place among his steps
      if (a.role === 'gm') undo.gave(g);
      journal.gift(a, { item: g.item.name, qty: g.qty, from: w.char(g.from)!, to: w.char(g.to)! }, g);
      return finish({ ...r, data: {} }, after);
    },
    'item:back': async (s, req, after) => {
      const was = journal.given(req.id);
      if (was === null) return finish({ ok: false, code: 'not-found', msg: 'Этой передачи в журнале уже нет.' }, after); // lang: gm
      if (was === 'gm') return finish({ ok: false, code: 'conflict', msg: 'Передачу делали вы, кнопки у неё нет: её отменяет Ctrl+Z.' }, after); // lang: gm
      if (was.back) return finish({ ok: true, data: { done: false, left: [] }, touched: emptyTouched() }, after);
      const kept = await journal.sendsBack(req.id, giftMark(w, was.gift));
      // from here to the change nothing awaits: the lines of the recording are read off the world around it alone
      const before = safely(() => captureWorld(w), null);
      const r = giveBack({ w, journal, opEnv }, s.data.actor, req.id, was.gift);
      if (r.gift === null) return finish({ ok: true, data: { done: false, left: r.left }, touched: r.touched }, after);
      if (before) for (const line of safely(() => changeLines(before, w, { place: placeOf }), [])) record(line, s.data.actor);
      after.kept = r.kept;
      const left: UndoLeft[] = kept ? r.left : [...r.left, { why: 'unkept', who: '' }];
      const answer = finish({ ok: true, data: { done: true, left }, touched: r.touched }, after);
      // the line that it went back follows the sheets to the disk, and the answer follows the line
      const sheets = after.wait;
      after.wait = (async () => {
        await sheets;
        await journal.written();
      })();
      return answer;
    },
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
