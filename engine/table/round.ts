// The round bar of a page, the same on the 3D and the 2D client: «Раунд N» in the top region of the shell (the shell
// places it beside the top-left block, layout.ts placeTurn) with the GM's buttons, and a short toast when the round
// changes; a player whom the GM lets help him has his own there (ui/helper.ts). While the GM keeps an order of turns, the same place shows it, a player hears that he is next and of his own turn, and the camera
// brings whose turn it is into the picture where the viewer lets it (menu «⋯»; ui/turn-camera.ts). The 3D page adds the
// chips, the speed ring and the hit point numbers over it (turns.ts).

import './turns.css';
import { t } from '../../shared/i18n.ts';
import type { Id } from '../../shared/model.ts';
import type { Delta } from '../../shared/protocol.ts';
import { onTv } from '../net/player-key.ts';
import { isMine } from './state/can.ts';
import { lastRounds, roundLabel, runOut, turnCall } from './state/turn.ts';
import type { Table } from './table.ts';
import { helperActions } from './ui/helper.ts';
import { mountTurnBar } from './ui/turn-bar.ts';
import { createTurnCamera, LOOKING_MS } from './ui/turn-camera.ts';
import type { Tpl } from './ui/view.ts';

export interface RoundOptions {
  /** A short sound for a new round. Absent: the cue is silent. */
  sound?(): void;
  /** The GM page: buttons that only the GM's bundle holds («‹», «Следующий раунд»). */
  extra?(): Tpl;
}
/** How many ended things the toast of a round names. */
const ENDED_NAMED = 3;

export interface RoundLayer { refresh(): void; dispose(): void }

export function attachRound(table: Table, o: RoundOptions = {}): RoundLayer {
  const { ctx, store } = table;
  const shell = ctx.ui.shell;
  const barHost = document.createElement('div');
  barHost.className = 'turn-bar-host';
  shell.strip.appendChild(barHost);

  let dead = false;
  // a player's page has buttons there only while the GM lets him help
  const extra = o.extra ?? (table.role === 'player' ? helperActions(table, () => bar.refresh()) : undefined);
  const bar = mountTurnBar(barHost, table, {
    ...(extra ? { extra } : {}),
    painted: () => {
      if (!dead) shell.relayout();
    },
  });
  shell.setTurn(bar);

  // a television holds the whole party in the picture instead (engine/net/tv/follow.ts)
  const camera = createTurnCamera(ctx.root, store, () => shell.following(table.role) && !onTv(), (id) => table.bringToken(id), table.role === 'player' ? LOOKING_MS : 0, () => table.restView());
  const offKeys = ctx.onKeysMove?.(camera.looks);

  /** The round the page last showed; null before the first snapshot. */
  let shown: number | null = null;
  /** Whose turn the page last showed. */
  let turnOf: Id | null = null;
  /** The page last showed an order of turns. */
  let ordered = false;
  const turnCue = (byDelta: boolean): string | null => {
    const was = ordered;
    ordered = store.turn()?.queue !== undefined;
    // an order with nobody's turn in it may hide whose it is: only its end is told by the view
    if (was && !ordered) {
      turnOf = null;
      camera.over();
      return null;
    }
    const queue = store.turn()?.queue;
    // the helper is told that one goes whom he does not see: then it is not the one the order names
    const at = queue?.unseen ? null : queue?.at ?? null;
    if (at === turnOf) return null;
    turnOf = at;
    if (!byDelta || at === null) {
      camera.turn(null);
      return null;
    }
    const { now, next } = turnCall(store.turn()?.queue, (id) => {
      const c = store.charOf(id);
      return c !== undefined && isMine(store.me(), c);
    });
    if (now !== null) o.sound?.();
    camera.turn(at);
    return now !== null ? t`Ваш ход: ${store.nameOf(now)}` : next !== null ? t`Вы следующий: ${store.nameOf(next)}` : null;
  };
  /** What is in its last round now: the next round says what of it went. */
  let last: ReadonlyMap<string, string> = new Map();
  const endedCue = (): string => {
    const ended = runOut(store, last);
    if (ended.length === 0) return '';
    const more = ended.length - ENDED_NAMED;
    return ` · ${t`Кончилось: ${ended.slice(0, ENDED_NAMED).join(', ')}`}${more > 0 ? ` ${t`и ещё ${more}`}` : ''}`;
  };
  /** The page last showed that the fight had ended. */
  let over = false;
  const cue = (byDelta: boolean): string | null => {
    const turn = store.turn();
    const round = turn?.round ?? 1;
    const before = shown;
    shown = round;
    const ended = turn?.over === true && !over;
    over = turn?.over === true;
    if (byDelta && ended) return t('Бой окончен');
    // a snapshot is a page load or a reconnect: no toast for the round it finds
    if (!byDelta || before === null || before === round) return null;
    if (round > before) o.sound?.();
    return round > before ? `${roundLabel(round)}${endedCue()}` : t`Назад: ${roundLabel(round).toLowerCase()}`;
  };
  // the round this page shows still goes: what stands in it, with the edits of this page and without them once they are answered
  const offLast = store.on(['chars', 'tokens'], () => {
    if ((store.turn()?.round ?? 1) === shown) last = lastRounds(store);
  });
  store.wire.on('snapshot', () => {
    if (dead) return;
    cue(false);
    turnCue(false);
    last = lastRounds(store);
  });
  store.wire.on('delta', (d: Delta) => {
    if (dead) return;
    if (d.turn !== undefined) sayTurn();
    if (d.turn !== undefined || d.tokens || d.chars) last = lastRounds(store);
  });
  function sayTurn(): void {
    // one line for the round and the turn, in the place of the last: what quick presses left behind is no longer so
    const was = turnOf;
    const said = [cue(true), turnCue(true)].filter((x) => x !== null).join(' · ');
    if (said !== '' || turnOf !== was) table.toast(said, 'turn');
  }

  return {
    refresh: () => bar.refresh(),
    dispose() {
      dead = true;
      offLast();
      offKeys?.();
      camera.dispose();
      shell.setTurn(null);
      bar.dispose();
      barHost.remove();
    },
  };
}
