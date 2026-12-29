// «Вернуть вещь»: a player's gift goes back to him by its line of the GM's journal. Three files change, so the journal is
// written first with how the sheets stood: a server that stopped in between finishes at its start what it had begun.

import { deepEqual } from '../shared/merge.ts';
import type { Id } from '../shared/model.ts';
import type { Actor } from '../shared/view.ts';
import { giftMark, giftOf, turnGift } from './gifts.ts';
import type { GiftTurned, KeptGift } from './gifts.ts';
import type { Journal } from './journal.ts';
import type { OpEnv } from './ops.ts';
import type { World } from './world.ts';

interface Deps { w: World; journal: Journal; opEnv: OpEnv }

/** The sheets change here, before the first await, and both owners read of it. */
export function giveBack({ w, journal, opEnv }: Deps, by: Actor, line: Id, gift: KeptGift): GiftTurned {
  const g = giftOf(gift);
  const r = turnGift(w, g, false, opEnv);
  journal.sentBack(line, r.gift !== null);
  if (r.gift === null) return r;
  void r.kept?.then(() => journal.cameBack(line));
  journal.gift(by, { item: g.item.name, qty: r.gift.qty, from: w.char(g.to)!, to: w.char(g.from)! });
  return r;
}

/** At the start of the server. Sheets that are not as they were have changed already: nothing moves twice. */
export function finishBack(o: Deps): void {
  for (const { line, gift, mark, back } of o.journal.unsent()) {
    if (deepEqual(giftMark(o.w, gift), mark)) giveBack(o, { role: 'gm' }, line, gift);
    else {
      const [from, to] = [o.w.char(gift.from), o.w.char(gift.to)];
      const came = giftMark(o.w, gift).had - mark.had;
      if (!back && from && came <= 0) {
        // the one who gave it has no more of it than before: the sheets were changed otherwise, and nothing came back
        o.journal.sentBack(line, false);
        continue;
      }
      // the last second of the journal went with the stop, and the return with it: the players' lines are of before too
      if (!back && from && to) o.journal.gift({ role: 'gm' }, { item: gift.item.name, qty: Math.min(gift.qty, came), from: to, to: from });
      o.journal.sentBack(line, true);
      o.journal.cameBack(line);
    }
  }
}
