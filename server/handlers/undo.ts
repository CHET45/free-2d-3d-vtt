// Ctrl+Z of the GM: the newest step of all taken back (server/undo.ts).

import type { UndoRequests } from '../../shared/protocol.ts';
import { point } from '../chronicle.ts';
import { far } from '../drags.ts';
import type { Family, Handlers, TableDeps } from './context.ts';

/** `others`: the handlers of the requests a step is taken back by. */
export const undoHandlers = ({ w, undo, finish, record, safely, moveLine }: TableDeps, others: Omit<Handlers, keyof UndoRequests>): Family<UndoRequests> => ({
  'undo:step': async (s, req, after) => {
    if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
    const stood = new Map([...w.tokens()].map((t) => [t.id, point(t.p)]));
    const r = await undo.run(s, req, others, after);
    // the chronicle compares no places: a figurine put back where it stood is a move of its own line
    for (const id of r.ok ? r.touched.moved ?? [] : []) {
      const [t, from] = [w.token(id), stood.get(id)];
      if (t && from && far(from, point(t.p))) safely(() => record(moveLine(t, from, point(t.p)), s.data.actor), undefined);
    }
    return finish(r, after);
  },
});
