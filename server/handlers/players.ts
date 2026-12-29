// Players: a name of one's own, the roster of personal links, the GM's word at the door.

import { nameKey } from '../../shared/ids.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { PlayerRequests } from '../../shared/protocol.ts';
import { isTv } from '../../shared/view.ts';
import { NO_PRINT } from '../name-binds.ts';
import { atDoor } from '../name-door.ts';
import { emptyTouched, renameOwner } from '../ops.ts';
import { ROSTER_UNSETTLED } from '../player-keys.ts';
import type { Family, TableDeps } from './context.ts';

export const playerHandlers = ({
  w, keys, greet, journal, fan, deliver, durableNow, record, door, tvDoor, players, announceRoster, enforceKeys, handKeys, announceKeys, lockedOut,
  forgetViewer, evictScreens, tellWalls, rollAsks,
}: TableDeps): Family<PlayerRequests> => ({
  'rename': async (s, req, after) => {
    const locked = lockedOut(s);
    if (locked) return locked;
    const a = s.data.actor;
    // a page at the door knows nothing yet: a name that is free seats it as one that has just come
    const dark = atDoor(s);
    const fromKey = a.role === 'player' ? a.key : '';
    const toKey = nameKey(req.to);
    if (door.shut(req.to, s.data.print ?? NO_PRINT)) {
      // a watcher who asks for a name goes on watching while he waits for it
      if (a.role === 'spectator' && s.data.want === undefined) s.data.watches = true;
      door.ask(s, req.to);
      door.settle();
      return { ok: false, code: 'waiting' };
    }
    // a watcher who takes a name takes a player's place
    if (a.role !== 'player' && players().filter((x) => x.data.actor.role === 'player').length >= LIMITS.sockets) return { ok: false, code: 'limit', msg: 'за столом больше нет места' };
    delete s.data.want;
    delete s.data.watches;
    let carried = 0;
    let touched = emptyTouched();
    const othersUse = players().some((x) => x !== s && x.data.actor.role === 'player' && x.data.actor.key === toKey);
    if (req.carry && fromKey !== '' && fromKey !== toKey && !othersUse) {
      // the name of somebody else's characters is somebody else's: he would read the private lines on his return
      if (![...w.chars()].some((c) => c.owner !== null && nameKey(c.owner) === toKey)) journal.rename(fromKey, req.to);
      const r = renameOwner(w, fromKey, req.to);
      if (r.ok) {
        carried = r.data.carried;
        touched = r.touched;
      }
    }
    record({ kind: 'rename', from: a.role === 'player' ? a.name : '', to: req.to, carried }, a);
    s.data.actor = { role: 'player', name: req.to, key: toKey };
    // from now on it hears the table: the whole of it comes before any change of it
    if (dark) greet(s);
    forgetViewer(a, s);
    evictScreens(s);
    // a permission that moved with the name is saved and told as a change of the settings is
    deliver(touched);
    tellWalls();
    if (!dark) {
      fan.resync(s, s.data.actor);
      // another name may know other lines: its own hidden rolls and messages
      journal.sendHistory(s);
    }
    rollAsks.renamed(s, a, !players().some((x) => x.data.actor.role === 'player' && x.data.actor.key === fromKey));
    announceRoster();
    door.settle();
    after.wait = durableNow();
    return { ok: true, name: req.to, carried };
  },
  // the same answer whether it waited or not: a page asks it again after every loss of the link
  'door:watch': async (s) => {
    const watchers = () => players().filter((x) => x.data.actor.role === 'spectator' && !isTv(x.data.actor) && !atDoor(x)).length;
    if (atDoor(s) && watchers() >= LIMITS.spectators) return { ok: false, code: 'limit', msg: 'все места зрителей заняты, попробуйте позже' };
    door.see(s);
    return { ok: true };
  },
  // the write is waited for here, not in `after`: a hand edit that won the race turns the answer into a refusal
  'players:set': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const r = keys.apply(req.op);
    if (!r.ok) return r;
    // an old link stops at once; the pages that play by a typed name wait for the write, since some of them get a key
    if (req.op.kind !== 'add') enforceKeys();
    try {
      await r.wait;
    } finally {
      if (req.op.kind === 'add') handKeys(req.op.hand ?? []);
      enforceKeys();
      announceKeys();
    }
    // a hand edit landed between the check and the write: the file keeps it and the GM is told, never a silent loss
    if ((await r.wait) === 'parked') return { ok: false, code: 'conflict', msg: ROSTER_UNSETTLED };
    return { ok: true };
  },
  // no answer before the write either, and every page open by the old link is cut off at once
  'tv:set': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const r = keys.applyTv(req.op);
    if (!r.ok) return r;
    enforceKeys();
    announceKeys();
    if ((await r.wait) === 'parked') return { ok: false, code: 'conflict', msg: ROSTER_UNSETTLED };
    return { ok: true };
  },
  'tv:connect': async (s, { code }) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const nobody = { ok: false, code: 'not-found', msg: 'с таким кодом телевизор не ждёт: посмотрите на экран, код мог смениться' } as const; // lang: gm
    // before anything is made, and held while the link is written: a code that leads nowhere leaves no link behind
    const page = tvDoor.claim(code);
    if (page === null) return nobody;
    try {
      if (keys.tv() === null) {
        const r = keys.applyTv({ kind: 'new' });
        if (!r.ok) return r;
        const made = keys.tv();
        announceKeys();
        if ((await r.wait) === 'parked') {
          keys.undoTv(made);
          enforceKeys();
          announceKeys();
          return { ok: false, code: 'conflict', msg: ROSTER_UNSETTLED };
        }
      }
      return page.give() ? { ok: true } : nobody;
    } finally {
      page.leave();
    }
  },
  'player:admit': async (_s, req) => (door.answer(req.id, req.ok) ? { ok: true } : { ok: false, code: 'not-found' }),
});
