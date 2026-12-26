// The rounds of the table and the order of turns.

import type { TurnRequests } from '../../shared/protocol.ts';
import { roundOf } from '../../shared/turn.ts';
import { turnStops } from '../../shared/view.ts';
import { isTurnStep, turnSet } from '../ops.ts';
import type { Family, TableDeps } from './context.ts';

export const turnHandlers = ({ w, opEnv, finish, record, figureName }: TableDeps): Family<TurnRequests> => ({
  'turn:set': (s, req, after) => {
    const a = s.data.actor;
    const { op } = req;
    const was = w.turn;
    const stops = turnStops(w, a);
    const r = turnSet(w, a, op, opEnv);
    if (r.ok && a.role === 'player' && isTurnStep(op) && w.turn !== was) {
      const order = w.turn?.queue?.list.map((x) => x.token) ?? [];
      const [from, to] = [was, w.turn].map((t) => order.indexOf(t?.queue?.at ?? ''));
      // «Следующий раунд» cuts the round short for everybody; the new one may begin past a figurine nobody sees
      const over = op.kind === 'back' ? [] : roundOf(was) === roundOf(w.turn) ? order.slice(from + 1, to)
        : [...(op.kind === 'pass' && !was?.queue?.spent ? order.slice(from + 1) : []), ...order.slice(0, Math.max(0, to))];
      const passed = over.filter((id) => !stops.has(id)).map(figureName);
      const turns = w.turn?.queue !== undefined;
      const go = op.kind === 'back' ? (turns ? 'turn-back' : 'round-back') : op.kind === 'pass' && turns ? 'turn' : 'round';
      record({ kind: 'help:turn', go, round: roundOf(w.turn), ...(turns && roundOf(was) !== roundOf(w.turn) ? { crossed: true as const } : {}), name: to < 0 ? null : figureName(order[to]), passed }, a);
    }
    return finish(r, after);
  },
});
