// The fog of war of a 3D scene, the sight geometry it needs, and the fog the GM draws by hand.

import type { FogRequests } from '../../shared/protocol.ts';
import { captureWorld, changeLines } from '../chronicle-diff.ts';
import { point } from '../chronicle.ts';
import { far } from '../drags.ts';
import { maskSet } from '../mask-ops.ts';
import { tokenRemove } from '../ops.ts';
import { refusal } from './context.ts';
import type { Family, TableDeps } from './context.ts';

export const fogHandlers = ({
  w, opEnv, fan, sight, fog, crossings, walls, entry, putBack, deliver, durableNow, record, safely, placeOf, dragFrom,
  moveLine, tellWalls, pushEyes, fogTell, eyesOf,
}: TableDeps): Family<FogRequests> => ({
  'sight:check': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const r = await sight.check(req.hash, req.build);
    if (!r.stale && req.entry !== undefined) entry.at = req.entry;
    return { ok: true, ...r };
  },
  'sight:put': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const r = await sight.put(req.data, req.build);
    return r.ok ? { ok: true, hash: r.hash, tris: r.tris } : { ok: false, code: r.code, msg: r.msg };
  },
  'sight:drop': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const r = await sight.drop(req.build, req.why);
    return r.ok ? { ok: true, dropped: r.dropped } : r;
  },
  'sight:frames': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const r = await sight.putFrames(req.data, req.build);
    return r.ok ? { ok: true, written: r.written, frames: r.frames } : { ok: false, code: r.code, msg: r.msg };
  },
  'sight:get': async (s) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    return { ok: true, hash: sight.current()?.hash ?? null, data: sight.bytes() };
  },
  'fog:eyes': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const was = eyesOf.get(s);
    if (was !== undefined) fog.watch(was.char, false);
    eyesOf.delete(s);
    fogTell.tell();
    if (req.char === null) return { ok: true };
    if (w.char(req.char) === undefined) return { ok: false, code: 'not-found' };
    fog.watch(req.char, true);
    eyesOf.set(s, { char: req.char, ver: -2 });
    pushEyes();
    return { ok: true };
  },
  'fog:dir': async (s) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const d = fog.dir();
    return { ok: true, cellsId: d.cellsId, count: d.count, centres: new Uint8Array(d.centres.buffer, d.centres.byteOffset, d.centres.byteLength) };
  },
  'fog:reset': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    if (req.char !== null && w.char(req.char) === undefined) return { ok: false, code: 'not-found' };
    crossings.clear(req.char);
    fog.reset(req.char);
    pushEyes();
    return { ok: true };
  },
  'fog:crossed': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const r = crossings.answer(req.token, req.back, {
      move(t, to) {
        const was = point(t.p);
        dragFrom.delete(t.id);
        putBack(t, to);
        const now = w.token(t.id);
        if (now && far(was, point(now.p))) safely(() => record(moveLine(now, was, point(now.p)), s.data.actor), undefined);
      },
      off(t) {
        const before = safely(() => captureWorld(w), null);
        const gone = tokenRemove(w, s.data.actor, [t.id], opEnv);
        if (!gone.ok) return;
        if (before) for (const line of safely(() => changeLines(before, w, { place: placeOf }), [])) record(line, s.data.actor);
        deliver(gone.touched);
      },
    });
    if (r === null) return { ok: false, code: 'not-found' };
    pushEyes();
    return { ok: true, ...r };
  },
  'mask:set': async (s, req, after) => {
    const r = maskSet(w, s.data.actor, req.op, req.opId);
    if (!r.ok) return refusal(r);
    const { change, actions, points } = r.data;
    if (change !== null) {
      // the mask first, then who holds which figurine under it: a page paints the fog before the figurines go; to the
      // screens of the table, as every change of it goes (fanout)
      fan.mask(change);
      tellWalls();
      safely(() => record({ kind: 'mask', op: change.op }, s.data.actor), undefined);
      fan.sync(r.touched);
      walls.meet();
      after.wait = durableNow();
    }
    return { ok: true, rev: w.maskRev, changed: change !== null, actions, points };
  },
});
