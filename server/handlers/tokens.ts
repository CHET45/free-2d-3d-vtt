// Figurines: put on the scene, led by the hand or along a path, up and down the stairs, changed, taken off.

import { cellsOf } from '../../shared/map-cells.ts';
import type { Id, Token, Vec3 } from '../../shared/model.ts';
import { mayMoveToken } from '../../shared/permissions.ts';
import type { TokenAddReq, TokenRequests } from '../../shared/protocol.ts';
import { tokenHidden } from '../../shared/view.ts';
import type { Actor } from '../../shared/view.ts';
import { point } from '../chronicle.ts';
import { far, FOG_TRAIL, goOn } from '../drags.ts';
import { moveFor } from '../fanout.ts';
import { tokenAdd, tokenClimb, tokenMove, tokenPatch, tokenRemove } from '../ops.ts';
import type { OpResult } from '../ops.ts';
import { refusal } from './context.ts';
import type { Family, TableDeps } from './context.ts';
import { standing } from './standing.ts';

export function tokenHandlers({
  clock, w, opEnv, fan, fog, fogHides, crossings, walls, entry, putBack, deliver, finish, record, safely, dragFrom,
  went, endDrag, moveLine, followWalls, followFog, pushEyes, party, entrance,
}: TableDeps): Family<TokenRequests> {
  /** Whether a wall of the map stops the actor's figurine on a way. */
  const stopped = (a: Actor, ...way: Vec3[]): boolean => walls.holds(a) && walls.stops(way);

  /** Figurines a player puts on the scene, or a spectator tries to. */
  const enter = (a: Exclude<Actor, { role: 'gm' }>, req: TokenAddReq): OpResult<{ ids: Id[] }> => {
    // whoever stands there counts though the player does not see him yet: he will, once he stands beside him, and the
    // party comes in one after another
    const at = walls.entrance(a, [...w.tokens()].filter((t) => !t.hidden).map((t) => t.p));
    const spot = (p: Vec3): Vec3 => (at !== 'any' && at !== null ? [...at] : p);
    const held = new Set([...w.tokens()].map((t) => t.id));
    const r = tokenAdd(w, a, { ...req, at: req.at.map(spot) }, opEnv, at !== null);
    if (r.ok && a.role === 'player' && fogHides()) {
      const near = standing(w, a, dragFrom).filter((t) => held.has(t.id));
      for (const t of w.tokens()) if (!held.has(t.id)) crossings.put(t, near, entry.at, a);
    }
    return r;
  };

  return {
    'token:add': (s, req, after) => {
      const a = s.data.actor;
      const r = a.role === 'gm' ? tokenAdd(w, a, req, opEnv) : enter(a, req);
      if (r.ok) party.stood(req.char);
      return finish(r, after);
    },
    'token:move': async (s, req) => {
      const was = w.token(req.id);
      const held = was ? dragFrom.get(req.id) : undefined;
      const from = held?.from ?? (was ? point(was.p) : null);
      const whose = was ? w.char(was.char) : undefined;
      let straight = true;
      if (was && whose && from && !tokenHidden(w, s.data.actor, was) && mayMoveToken(s.data.actor, was, whose).ok) {
        const here = point(was.p);
        if (req.path) straight = !stopped(s.data.actor, from, ...req.path.segs.flatMap((x) => x.points));
        // the hand leads it round the walls: each frame goes on from where the figurine stands, one past a wall is let go by
        else if (!req.final) {
          if (stopped(s.data.actor, here, req.p)) return { ok: true };
        } else straight = !stopped(s.data.actor, from, req.p);
        if (!straight && (req.path || stopped(s.data.actor, here, req.p))) {
          dragFrom.delete(req.id);
          putBack(was, from);
          return { ok: false, code: 'wall' };
        }
      }
      const r = tokenMove(w, s.data.actor, req, opEnv);
      if (!r.ok) {
        if (req.final) endDrag(req.id, s);
        // the mover's screen goes back to where the figurine really is
        const t = w.token(req.id);
        const c = t ? w.char(t.char) : undefined;
        if (t && c && !tokenHidden(w, s.data.actor, t)) s.emit('token:move', moveFor(w, s.data.actor, t, true, clock()));
        return refusal(r);
      }
      // still in the hand, wherever this frame has left it
      if (held) held.at = [...r.data.token.p];
      if (from && fogHides() && s.data.actor.role === 'player' && (req.final || req.path)) {
        const way = req.path ? req.path.segs.flatMap((x) => x.points) : held?.trail ?? [];
        crossings.note(r.data.token, from, way, s.data.actor);
      }
      // the fog first: a final move (or a path) moves the figurine's eyes, a drag frame only the figurine
      const judged = fog.move(req.id, req.final || req.path !== undefined, clock(), req.path ? [] : held?.trail);
      // a path starts at the server's moment, which the mover learns as everyone does: its own screen plays it too. A
      // figurine put down is told to the mover too: his page heard the moves of others made before this one, which
      // wrote over the spot it showed, and learns by its own coming after them that this one is the last
      // (engine/table/state/store.ts `ownMove`). Only the frames of a drag go to the others alone.
      fan.moved(r.data.token, req.final, req.final || req.path ? null : s);
      followFog(judged);
      if (from && !req.final) {
        const drag = held ?? { from, by: s, trail: [], at: [...r.data.token.p] };
        dragFrom.set(req.id, drag);
        if (walls.holds(s.data.actor)) goOn(drag.trail, r.data.token.p);
        else if (fogHides()) goOn(drag.trail, r.data.token.p, FOG_TRAIL);
      } else if (from) {
        const trail = held?.trail ?? [];
        if (!straight && trail.length > 0) went.set(req.id, trail);
        dragFrom.delete(req.id);
        const to = point(r.data.token.p);
        if (far(from, to)) safely(() => record(moveLine(r.data.token, from, to), s.data.actor), undefined);
      }
      // stepping off a carrier, or what the figurine holds following it, is a change of the views, not a move alone
      if (r.touched.objects !== undefined || r.touched.tokens.size > 0) deliver(r.touched);
      else if (r.touched.turn) fan.sync(r.touched);
      if (req.final || req.path) followWalls();
      else walls.meet(req.id);
      pushEyes();
      return { ok: true };
    },
    'token:patch': (s, req, after) => finish(tokenPatch(w, s.data.actor, req, opEnv), after),
    'token:remove': (s, req, after) => {
      const off = s.data.actor.role === 'player' && fogHides() ? req.ids.flatMap((id) => w.token(id) ?? []) : [];
      const r = tokenRemove(w, s.data.actor, req.ids, opEnv);
      // from the hand it goes back to where it was taken: the way of the hand is nobody's word
      for (const t of off) if (w.token(t.id) === undefined) crossings.left(t, dragFrom.get(t.id)?.from ?? point(t.p));
      return finish(r, after);
    },
    'party:land': (s, req, after) => {
      const a = s.data.actor;
      return finish(party.land(a, req.to, { entry: entry.at ?? entrance(), enter: (r) => (a.role === 'gm' ? tokenAdd(w, a, r, opEnv) : enter(a, r)) }), after);
    },
    'stairs:go': async (s, req) => {
      const a = s.data.actor;
      const t = w.token(req.token);
      const c = t && w.char(t.char);
      if (!t || !c || tokenHidden(w, a, t)) return { ok: false, code: 'not-found' };
      const may = mayMoveToken(a, t, c);
      if (!may.ok) return { ok: false, code: may.code };
      // as at the entry: nobody sees who stands on the other floor, and nobody comes out on top of him
      const cells = (x: Token): number => cellsOf(w.char(x.char)?.look.scale);
      const from = point(t.p);
      const to = walls.climb(a, req.place, from, cells(t), [...w.tokens()].filter((x) => x.id !== t.id && !x.hidden).map((x) => ({ p: x.p, cells: cells(x) })));
      if (to === 'none') return { ok: false, code: 'not-found', msg: 'Этой лестницы больше нет.' };
      if (to === 'far') return { ok: false, code: 'range', msg: 'Подойдите к лестнице ближе.' };
      const r = tokenClimb(w, a, { id: t.id, p: to }, opEnv);
      if (!r.ok) return refusal(r);
      dragFrom.delete(t.id);
      const judged = fog.move(t.id, true, clock());
      // the floor first: whoever comes to a new one gets it before the figurine that stands there
      followWalls();
      fan.moved(r.data.token, true, null);
      followFog(judged);
      safely(() => record(moveLine(r.data.token, from, point(r.data.token.p)), a), undefined);
      if (r.touched.objects !== undefined || r.touched.tokens.size > 0) deliver(r.touched);
      else if (r.touched.turn) fan.sync(r.touched);
      pushEyes();
      return { ok: true, p: to };
    },
  };
}
