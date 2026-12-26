// A line for the player whose figurine got a thing from somebody else (server/handlers/objects.ts): who gave it and what. The
// player who took it himself hears nothing, nor does anybody else.

import type { ObjectGiven } from '../../../shared/protocol.ts';
import { t } from '../../../shared/i18n.ts';
import { cardOf } from '../state/objects.ts';
import type { Table } from '../table.ts';

export function attachGiven({ store, toast, clock }: Pick<Table, 'store' | 'toast' | 'clock'>): void {
  store.wire.on('object:given', (g: ObjectGiven) => {
    const thing = cardOf(store, g.id)?.title ?? '';
    const from = g.from === undefined ? '' : store.nameOf(g.from);
    if (thing === '') return;
    // the last of one thing stands for the ones before: it went from hand to hand
    const tell = (): void => toast(from === '' ? t`У вас в руке: ${thing}` : t`${from} передаёт вам: ${thing}`, `given ${g.id}`);
    // one thrown is in the hand when it has landed there
    const held = store.object(g.id);
    const m = held?.view === 'public' ? held.motion : undefined;
    const wait = m === undefined ? 0 : m.t0 + m.dur - clock.now();
    if (wait <= 0) return tell();
    setTimeout(() => {
      const now = store.object(g.id);
      if (now?.view === 'public' && now.carrier?.kind === 'token' && now.carrier.id === g.to) tell();
    }, wait);
  });
}
