// The title of a player's tab: his nick and the scene. While the tab is not on view it begins with what came for him: his
// turn (not while the table is on pause: he can do nothing with it), a roll the GM asks for. Nothing blinks and nothing
// sounds; opening the tab brings the title back.

import { t } from '../../shared/i18n.ts';
import type { Snapshot } from '../../shared/protocol.ts';
import { isMine } from '../table/state/can.ts';
import type { TableStore } from '../table/state/store.ts';
import { turnCall } from '../table/state/turn.ts';

/** Gives the title of the page without the news; `plain` is the one it has now. */
export function mountTabTitle(store: TableStore, plain: string): (plain: string) => void {
  /** The turn he had the tab open in, by its round and figurine: it is no news, he may have ended it already. */
  let seen: string | null = null;
  let asked = 0;
  function paint(): void {
    const away = document.hidden === true;
    const turn = store.turn();
    const { now } = turnCall(turn?.queue, (id) => {
      const c = store.charOf(id);
      return c !== undefined && isMine(store.me(), c);
    });
    const his = now === null ? null : `${turn?.round}/${now}`;
    if (!away) seen = his;
    else if (seen !== his) seen = null;
    // without a link the page knows neither
    const tell = away && store.phase() === 'ready';
    const title = [...(tell && his !== seen && store.settings().paused !== true ? [t('Ваш ход')] : []), ...(tell && asked > 0 ? [t('Ведущий просит бросок')] : []), plain].join(' · ');
    if (document.title !== title) document.title = title;
  }
  store.on(['phase', 'turn', 'chars', 'tokens', 'me', 'settings'], paint);
  store.wire.on('snapshot', (s: Snapshot) => {
    asked = s.asked?.length ?? 0;
    paint();
  });
  store.wire.on('asked', (list) => {
    asked = list.length;
    paint();
  });
  document.addEventListener('visibilitychange', paint);
  return (now) => {
    plain = now;
    paint();
  };
}
