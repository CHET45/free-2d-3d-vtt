// The walls, doors and floors of a 2D map.

import { nameKey } from '../../shared/ids.ts';
import type { WallRequests } from '../../shared/protocol.ts';
import type { Family, TableDeps } from './context.ts';

export const wallHandlers = ({ walls, tellWalls, followWalls, wallsAs }: TableDeps): Family<WallRequests> => ({
  'door:set': async (s, req) => {
    const a = s.data.actor;
    const d = walls.door(req.id);
    // a door behind a wall, in another room or a secret one does not exist for a player
    if (d === null || (a.role !== 'gm' && walls.view(a)?.doors.some((x) => x.id === req.id) !== true)) return { ok: false, code: 'not-found', msg: 'Этой двери больше нет.' };
    if (a.role !== 'gm' && d.gm) return { ok: false, code: 'forbidden', msg: 'Эту дверь открывает ведущий.' };
    if (a.role !== 'gm' && !walls.byDoor(a, req.id)) return { ok: false, code: 'range', msg: 'Подойдите к двери ближе.' };
    if (walls.setDoor(req.id, req.open)) followWalls(true);
    return { ok: true };
  },
  'walls:forget': async (s) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    walls.forget();
    // a floor nobody stands on is forgotten whole, with what stands there
    followWalls(true);
    return { ok: true };
  },
  'floor:show': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    if (walls.show(req.id, req.on)) followWalls(true);
    return { ok: true };
  },
  'walls:parts': async (s, req) => ({ ok: true, ...walls.parts(s.data.actor, req.floor) }),
  'walls:as': async (s, req) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    if (req.name === null) wallsAs.delete(s);
    else wallsAs.set(s, nameKey(req.name));
    tellWalls();
    return { ok: true };
  },
});
