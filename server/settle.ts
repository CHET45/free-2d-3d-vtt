// The spots in a request, each put through `at` before anything answers it: a player on a 2D map must not learn of a
// floor he has not heard of by naming heights until one is refused (server/walls.ts `settle`). What a figurine does
// itself (its move, where a cast lands it) stays on its own floor.

import type { Id, Vec3 } from '../shared/model.ts';
import type { ObjectOp, Requests } from '../shared/protocol.ts';

/** `token`: the figurine whose floor the spot is on. */
export type At = (p: Vec3, token?: Id) => Vec3;

function op(o: ObjectOp, at: At): ObjectOp {
  switch (o.kind) {
    case 'place':
    case 'recall':
      return { ...o, at: at(o.at) };
    case 'throw':
      return o.at === undefined ? o : { ...o, at: at(o.at) };
    case 'move':
      return o.to === undefined ? o : { ...o, to: { ...o.to, p: at(o.to.p) } };
    default:
      return o;
  }
}

export function settled<E extends keyof Requests>(event: E, raw: Requests[E]['req'], at: At): Requests[E]['req'];
export function settled(event: keyof Requests, raw: unknown, at: At): unknown {
  switch (event) {
    case 'token:add': {
      const r = raw as Requests['token:add']['req'];
      return { ...r, at: r.at.map((p) => at(p)) };
    }
    case 'token:move': {
      const r = raw as Requests['token:move']['req'];
      const own = (p: Vec3): Vec3 => at(p, r.id);
      return { ...r, p: own(r.p), ...(r.path ? { path: { ...r.path, segs: r.path.segs.map((s) => ({ ...s, points: s.points.map(own) })) } } : {}) };
    }
    case 'cast': {
      const r = raw as Requests['cast']['req'];
      return { ...r, aim: { ...r.aim, point: r.aim.point && at(r.aim.point), dest: r.aim.dest && at(r.aim.dest, r.caster) } };
    }
    case 'object:set': {
      const r = raw as Requests['object:set']['req'];
      return { ...r, op: op(r.op, at) };
    }
    case 'construct': {
      const r = raw as Requests['construct']['req'];
      return { ...r, at: at(r.at) };
    }
    case 'make': {
      const r = raw as Requests['make']['req'];
      return r.at === undefined ? r : { ...r, at: at(r.at) };
    }
    default:
      return raw;
  }
}
