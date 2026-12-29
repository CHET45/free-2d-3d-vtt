// «Закончил ход» of a player, one press however many places have the button: the strip of turns (turn-strip.ts), and on a
// phone, whose dock covers the strip, the foot of the sheet (sheet-rolls.ts).

import { t } from '../../../shared/i18n.ts';
import type { Id } from '../../../shared/model.ts';
import { isMine } from '../state/can.ts';
import { turnCall } from '../state/turn.ts';
import type { Table } from '../table.ts';
import { errorText } from './errors.ts';

/** The next turn may be of another figurine of his: the second tap of a double one is not for that turn, ms. */
export const AGAIN_MS = 450;

export interface TurnEnd {
  /** The figurine of this player whose turn it is; null for nobody, and once the turn was ended here. */
  at(): Id | null;
  /** Just after a press: the button takes no other one and keeps its place, or what is under it would come up under the finger. */
  resting(): boolean;
  end(): void;
  onChange(fn: () => void): void;
}

const ends = new WeakMap<Table, TurnEnd>();

export function turnEndOf(table: Table): TurnEnd {
  const had = ends.get(table);
  if (had) return had;
  const { store } = table;
  const fns = new Set<() => void>();
  const told = (): void => { for (const fn of [...fns]) fn(); };
  /**
   * The turn he has ended, by its round and figurine. Its button goes at the press and stays gone while his page shows that
   * turn: one he does not see may go after him, and a button that came back would say so.
   */
  let ended: string | null = null;
  let resting = false;
  const now = (): { round: number; at: Id } | null => {
    const turn = store.turn();
    const { now: at } = turnCall(turn?.queue, (id) => {
      const c = store.charOf(id);
      return c !== undefined && isMine(store.me(), c);
    });
    if (!turn || ended !== `${turn.round}/${at}`) ended = null;
    return turn && at !== null && ended === null ? { round: turn.round, at } : null;
  };
  const end: TurnEnd = {
    at: () => now()?.at ?? null,
    resting: () => resting,
    end() {
      const mine = now();
      if (!mine || resting) return;
      const key = `${mine.round}/${mine.at}`;
      ended = key;
      resting = true;
      setTimeout(() => {
        resting = false;
        told();
      }, AGAIN_MS);
      told();
      void store.turnSet({ kind: 'done', ...mine }).then((r) => {
        if (r.ok) return;
        if (ended === key) ended = null;
        table.toast(t`Не получилось: ${errorText(r)}`);
        told();
      });
    },
    onChange: (fn) => void fns.add(fn),
  };
  ends.set(table, end);
  return end;
}
