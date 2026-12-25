// Prepared encounters: kept off the scene, changed, put down. The gate lets the GM alone ask (request-spec.ts).

import type { EncounterRequests } from '../../shared/protocol.ts';
import { gathered, mark, putDown } from '../encounters.ts';
import { joinTurns, mergeTouched } from '../ops.ts';
import { refusal } from './context.ts';
import type { After, Family, TableDeps } from './context.ts';

export function encounterHandlers({ w, opEnv, encounters, finish }: TableDeps): Family<EncounterRequests> {
  /** The answer waits for the file of the encounter as well as for the table's. */
  const also = (after: After, wait: Promise<unknown>): void => {
    after.wait = Promise.all([after.wait, wait]).then(() => {});
  };
  return {
    'encounter:save': async (_s, req, after) => {
      const { figures, tokens } = gathered(w, req.tokens);
      if (figures.length === 0) return { ok: false, code: 'bad-input', msg: 'Сохранять некого: персонажи игроков и призванные в заготовку не входят.' };
      const r = encounters.save({ ...req, figures });
      if (!r.ok) return refusal(r);
      const done = await finish({ ok: true, data: { id: r.id, left: req.tokens.length - tokens.length }, touched: mark(w, tokens, r.id) }, after);
      also(after, r.wait);
      return done;
    },
    'encounter:set': async (_s, req, after) => {
      const r = encounters.set(req);
      if (!r.ok) return refusal(r);
      also(after, r.wait);
      return { ok: true };
    },
    'encounter:place': async (_s, req, after) => {
      const e = req.id === undefined ? null : encounters.get(req.id);
      if (e === undefined) return { ok: false, code: 'not-found', msg: 'Этой заготовки больше нет.' };
      const r = putDown(w, e?.id ?? null, req.figures, opEnv);
      if (r.ok && e?.turns) mergeTouched(r.touched, joinTurns(w, r.data.ids, opEnv));
      return finish(r, after);
    },
  };
}
