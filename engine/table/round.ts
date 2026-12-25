// The round bar of a page, the same on the 3D and the 2D client: «Раунд N» in the top region of the shell (the shell
// places it beside the top-left block, layout.ts placeTurn) with the GM's buttons, and a short toast when the round
// changes. While the GM keeps an order of turns, the same place shows it, a player hears that he is next and of his own turn, and the camera
// goes to whose turn it is where the viewer lets it (menu «⋯»). The 3D page adds the chips, the speed ring and the hit point numbers over it (turns.ts).

import './turns.css';
import { t } from '../../shared/i18n.ts';
import type { Id } from '../../shared/model.ts';
import type { Delta } from '../../shared/protocol.ts';
import { onTv } from '../net/player-key.ts';
import { isMine } from './state/can.ts';
import { roundLabel, turnCall } from './state/turn.ts';
import type { Table } from './table.ts';
import { mountTurnBar } from './ui/turn-bar.ts';
import type { Tpl } from './ui/view.ts';

export interface RoundOptions {
  /** A short sound for a new round. Absent: the cue is silent. */
  sound?(): void;
  /** The GM page: buttons that only the GM's bundle holds («‹», «Следующий раунд»). */
  extra?(): Tpl;
}
export interface RoundLayer { refresh(): void; dispose(): void }

export function attachRound(table: Table, o: RoundOptions = {}): RoundLayer {
  const { ctx, store } = table;
  const shell = ctx.ui.shell;
  const barHost = document.createElement('div');
  barHost.className = 'turn-bar-host';
  shell.strip.appendChild(barHost);

  let dead = false;
  const bar = mountTurnBar(barHost, table, {
    ...(o.extra ? { extra: o.extra } : {}),
    painted: () => {
      if (!dead) shell.relayout();
    },
  });
  shell.setTurn(bar);

  /** The round the page last showed; null before the first snapshot. */
  let shown: number | null = null;
  /** Whose turn the page last showed. */
  let turnOf: Id | null = null;
  const turnCue = (byDelta: boolean): void => {
    const at = store.turn()?.queue?.at ?? null;
    if (at === turnOf) return;
    turnOf = at;
    if (!byDelta || at === null) return;
    const { now, next } = turnCall(store.turn()?.queue, (id) => {
      const c = store.charOf(id);
      return c !== undefined && isMine(store.me(), c);
    });
    if (now !== null) {
      table.toast(t`Ваш ход: ${store.nameOf(now)}`);
      o.sound?.();
    } else if (next !== null) table.toast(t`Вы следующий: ${store.nameOf(next)}`);
    // a television holds the whole party in the picture instead (engine/net/tv/follow.ts)
    if (shell.following(table.role) && !onTv()) table.focusToken(at);
  };
  /** The page last showed that the fight had ended. */
  let over = false;
  const cue = (byDelta: boolean): void => {
    const turn = store.turn();
    const round = turn?.round ?? 1;
    const before = shown;
    shown = round;
    const ended = turn?.over === true && !over;
    over = turn?.over === true;
    if (byDelta && ended) {
      table.toast(t('Бой окончен'));
      return;
    }
    // a snapshot is a page load or a reconnect: no toast for the round it finds
    if (!byDelta || before === null || before === round) return;
    table.toast(round > before ? `${roundLabel(round)}` : t`Назад: ${roundLabel(round).toLowerCase()}`);
    if (round > before) o.sound?.();
  };
  store.wire.on('snapshot', () => {
    if (dead) return;
    cue(false);
    turnCue(false);
  });
  store.wire.on('delta', (d: Delta) => {
    if (dead || d.turn === undefined) return;
    cue(true);
    turnCue(true);
  });

  return {
    refresh: () => bar.refresh(),
    dispose() {
      dead = true;
      shell.setTurn(null);
      bar.dispose();
      barHost.remove();
    },
  };
}
