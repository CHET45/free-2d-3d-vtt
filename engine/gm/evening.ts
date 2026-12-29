// The line a GM finds at the start of an evening, when the table is not new: the scene, who is there, «Начать сессию». Once a
// day in one browser, closed by a press or by the session begun; never in the middle of a game that goes on after a reload.
// The same line, once a day too, when a fight begins and nothing is recorded.

import './evening.css';
import { html, nothing, render } from 'lit-html';
import type { PlaySessionStatus, Snapshot } from '../../shared/protocol.ts';
import type { Table } from '../table/table.ts';
import { t } from '../../shared/i18n.ts';
import { icon } from '../shell/icons.ts';

const KEY = 'dnd3d-evening';
const FIGHT_KEY = 'dnd3d-evening-fight';
/** An evening that lasts past midnight is still the same one. */
const NIGHT_MS = 6 * 3600e3;
const dayOf = (ms: number): string => new Date(ms - NIGHT_MS).toDateString();

/** Whether this is the first time today in this campaign; asking makes it no longer so. */
function firstToday(what: string, campaign: string, now: number): boolean {
  const key = `${what}:${campaign}`;
  try {
    if (localStorage.getItem(key) === dayOf(now)) return false;
    localStorage.setItem(key, dayOf(now));
    return true;
  } catch {
    return false;
  }
}

const fights = (turn: { round: number; queue?: unknown } | null | undefined): boolean => turn != null && (turn.round > 1 || turn.queue !== undefined);

/** A table that has been played or got ready, and nothing goes on at it. */
export function eveningBegins(s: Pick<Snapshot, 'table' | 'playSession'>, now: number): boolean {
  const { playSession: play, table: { chars, turn } } = s;
  if (play === undefined || play.active || (play.stoppedAt !== null && dayOf(play.stoppedAt) === dayOf(now))) return false;
  if (fights(turn)) return false;
  return play.hasStart || chars.some((c) => c.kind === 'pc' && c.owner !== null);
}

export interface Evening {
  /** Which campaign this is (`ScenesState.table`), and whether «С чего начать» greets the GM: one of the two is enough. */
  campaign(id: string, greeted: boolean): void;
  /** `off`: the session cannot be begun just now. */
  refresh(status: PlaySessionStatus | null, off: boolean): void;
  dispose(): void;
}

export function mountEvening(table: Table, start: () => void): Evening {
  const { store } = table;
  const { shell } = table.ctx.ui;
  const host = document.createElement('div');
  host.className = 'gm-evening-host';
  host.hidden = true;
  shell.notices.appendChild(host);
  let open: 'evening' | 'fight' | null = null;
  let dead = false;
  let last: { status: PlaySessionStatus | null; off: boolean } = { status: null, off: true };

  function paint(): void {
    if (dead) return;
    if (last.status?.active) open = null;
    host.hidden = open === null;
    if (open === null) {
      render(nothing, host);
      return;
    }
    const here = store.roster().filter((p) => p.screens > 0).map((p) => p.name);
    // the button of the scene has its title already, in the language of the page
    const scene = shell.top.querySelector('.sh-scene-name')?.textContent ?? '';
    render(html`<div class="panel gm-door-row gm-evening" role="group" aria-label=${open === 'fight' ? t('Бой без записи') : t('Начало вечера')}>
      <span class="gm-evening-text">${open === 'fight' ? t('Бой начался, а сессия не записывается') : html`${scene ? html`<b>${scene}</b> · ` : nothing}${here.length > 0 ? t`за столом: ${here.join(', ')}` : t('игроков пока нет')}`}</span>
      <button class="btn primary gm-evening-start" type="button" ?disabled=${last.off} title=${t('Записать вечер: его можно будет пересмотреть или вернуть стол к его началу')} @click=${start}>${t('Начать сессию')}</button>
      <button class="sh-ib gm-evening-close" type="button" title=${t('Закрыть')} aria-label=${t('Закрыть')} @click=${() => { open = null; paint(); }}>${icon('x')}</button></div>`, host);
  }

  let world: Snapshot | null = null;
  let at: { id: string; greeted: boolean } | null = null;
  /** With both the table and its campaign known, whichever comes last. */
  function look(): void {
    const now = Date.now();
    if (dead || world === null || at === null || new URLSearchParams(location.search).has('debug') || !firstToday(KEY, at.id, now)) return;
    if (!at.greeted && eveningBegins(world, now)) open = 'evening';
    paint();
  }
  let fighting: boolean | null = null;
  /** A fight that began while this page looked on; one that goes on after a reload is no news. */
  function fight(): void {
    const was = fighting;
    fighting = fights(store.turn());
    if (dead || fighting === was) return;
    if (!fighting && open === 'fight') {
      open = null;
      paint();
    }
    const now = Date.now();
    const { status, off: noStart } = last;
    if (was !== false || !fighting || open !== null || at === null || status === null || status.active || noStart) return;
    // stopped by the GM today: he knows
    if ((status.stoppedAt !== null && dayOf(status.stoppedAt) === dayOf(now)) || !firstToday(FIGHT_KEY, at.id, now)) return;
    open = 'fight';
    paint();
  }
  store.wire.on('snapshot', (s: Snapshot) => {
    world = s;
    look();
    fight();
  });
  const offs = [store.on('roster', paint), store.on('turn', fight)];
  return {
    campaign(id, greeted) {
      at = { id, greeted };
      look();
    },
    refresh(status, noStart) {
      last = { status, off: noStart };
      paint();
    },
    dispose() {
      dead = true;
      for (const off of offs) off();
      render(nothing, host);
      host.remove();
    },
  };
}
