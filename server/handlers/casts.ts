// Casts of abilities, and their stop.

import type { Vec3 } from '../../shared/model.ts';
import type { CastRequests } from '../../shared/protocol.ts';
import { castLine } from '../chronicle-diff.ts';
import { point } from '../chronicle.ts';
import { far } from '../drags.ts';
import { dropPendingZones } from '../object-ops.ts';
import { castResolve } from '../ops.ts';
import { refusal } from './context.ts';
import type { Family, TableDeps } from './context.ts';
import { standing } from './standing.ts';

export const castHandlers = ({
  clock, w, opEnv, journal, casts, fan, fog, figureName, deliver, record, safely, placeOf, moveLine, followWalls,
  followFog, walls, crossings, fogHides, entry, dragFrom, castSaves,
}: TableDeps): Family<CastRequests> => ({
  'cast': async (s, req) => {
    const a = s.data.actor;
    // on a flat map an ability takes a player's figurine where nothing stops it on the way, or where he sees now: over a
    // fence or through a window, never into a room he knows nothing of
    const lands = (at: Vec3, to: Vec3): boolean => !walls.holds(a) || !walls.stops([at, to]) || !walls.unseen(a, to);
    const was = w.token(req.caster);
    const from = was ? point(was.p) : null;
    const r = castResolve(w, s.data.actor, req, opEnv, casts.running(clock()), lands);
    if (!r.ok) return refusal(r);
    // the GM's dry preview plays on his screens only and changes nothing: no event of the session
    if (req.dry !== true) {
      safely(() => {
        record(castLine(r.data.cast.gm, w, { place: placeOf, dry: false, to: r.data.cast }), s.data.actor);
        const m = r.data.moved;
        if (m && from && far(from, point(m.p))) record(moveLine(m, from, point(m.p), 'cast'), s.data.actor);
      }, undefined);
    }
    casts.add(r.data.cast);
    // in 3D nothing is refused, the GM is asked: before the eyes follow, as with a move by hand
    if (a.role === 'player' && fogHides() && req.dry !== true) {
      if (r.data.moved && from && far(from, point(r.data.moved.p))) crossings.note(r.data.moved, from, [], a, true);
      const does = w.ability(req.ability)?.does;
      for (const id of does?.kind === 'summon' ? r.touched.tokens : []) {
        const t = w.token(id);
        if (t?.summon?.by === req.caster) crossings.put(t, standing(w, a, dragFrom).filter((x) => x.id !== id), entry.at, a, true);
      }
    }
    // a cast that moved its caster (a commit) moves its eyes as a final move does
    const judged = r.data.moved ? fog.move(r.data.moved.id, true, clock()) : null;
    fan.cast(r.data.cast, r.data.moved);
    if (judged) followFog(judged);
    if (req.dry !== true) journal.cast(r.data.cast, figureName);
    // Spending a counter can change only the sheet; its owner pages still need the new value immediately.
    if (r.touched.turn || r.touched.objects !== undefined || r.touched.notices !== undefined || r.touched.tokens.size > 0 || r.touched.chars.size > 0) deliver(r.touched);
    if (r.data.moved) followWalls();
    const ev = r.data.cast.gm;
    return { ok: true, id: ev.id, at: ev.at, audience: ev.gm?.audience ?? 'all' };
  },
  'cast:saves': async (s, req) => (s.data.actor.role === 'gm' ? castSaves.ask(req) : { ok: false, code: 'forbidden' }),
  'cast:stop': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const stopped = casts.stop(req.id);
    fan.castStop(stopped, req.id === null);
    if (stopped.length > 0) record({ kind: 'cast:stop', ids: stopped.map((c) => c.gm.id), all: req.id === null }, s.data.actor);
    // a zone is stored at the commit with its moment ahead: a cast stopped before then takes it back
    if (stopped.length > 0) deliver(dropPendingZones(w, stopped.map((c) => c.gm.id), opEnv));
    return { ok: true };
  },
});
