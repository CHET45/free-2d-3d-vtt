// The round bar of a page, the same on the 3D and the 2D client: «Раунд N» in the top region of the shell (the shell
// places it beside the top-left block, layout.ts placeTurn) with the GM's buttons, and a short toast when the round
// changes. The 3D page adds the chips, the speed ring and the hit point numbers over it (turns.ts).

import './turns.css';
import type { Delta } from '../../shared/protocol.ts';
import { roundLabel } from './state/turn.ts';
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
  const cue = (byDelta: boolean): void => {
    const round = store.turn()?.round ?? 1;
    const before = shown;
    shown = round;
    // a snapshot is a page load or a reconnect: no toast for the round it finds
    if (!byDelta || before === null || before === round) return;
    table.toast(round > before ? `${roundLabel(round)}` : `Назад: ${roundLabel(round).toLowerCase()}`);
    if (round > before) o.sound?.();
  };
  store.wire.on('snapshot', () => {
    if (!dead) cue(false);
  });
  store.wire.on('delta', (d: Delta) => {
    if (!dead && d.turn !== undefined) cue(true);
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
