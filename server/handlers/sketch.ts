// The pencil.

import type { SketchRequests } from '../../shared/protocol.ts';
import type { SketchPoint } from '../../shared/sketch.ts';
import type { Family, TableDeps } from './context.ts';

export const sketchHandlers = ({ w, walls, sketch, mapped, tellSketch }: TableDeps): Family<SketchRequests> => ({
  'sketch:draw': async (s, req) => {
    const a = s.data.actor;
    if (a.role !== 'gm' && !w.campaign.policy.playerDraw) return { ok: false, code: 'forbidden', msg: 'Ведущий не разрешил игрокам рисовать на карте.' };
    // a line of a flat map lies on one floor, the one it begins on; on the map itself it needs no height
    const y = req.points[0][2] ?? 0;
    const flat = !mapped ? null : walls.floorOf(y) === 0 || !walls.knows(a, y) ? [] : [y];
    const r = sketch.add(a, flat === null ? req : { color: req.color, points: req.points.map(([x, z]): SketchPoint => [x, z, ...flat as [number?]]) });
    if (!r.ok) return { ok: false, code: 'limit', msg: r.msg };
    tellSketch();
    return { ok: true, id: r.id };
  },
  'sketch:erase': async (s, req) => {
    const erased = sketch.erase(s.data.actor, req.ids);
    tellSketch();
    return { ok: true, erased };
  },
  'sketch:clear': async (s) => {
    const erased = sketch.clear(s.data.actor);
    tellSketch();
    return { ok: true, erased };
  },
});
