// The one bar of the fight (the approved mockup's #turn): the fight is by rounds,
// so the bar is the round counter of the table in one glass row, and on the GM page his buttons beside it («Назад»,
// «Следующий раунд»); under it, while the GM keeps an order of turns, its portraits (turn-strip.ts). The shell places it
// (layout.ts, placeTurn) from the widths it reports. On a phone held sideways, while somebody goes, all of it is one row: the
// round, the buttons that pass the turn, the one who goes and the next; «▾» opens the rest. Public code binds no key.

import { html, nothing, render } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import type { TurnOut } from '../../shell/layout.ts';
import { isPhone, isSideways, onPhone, onSideways } from '../../shell/phone.ts';
import type { TurnSource } from '../../shell/shell.ts';
import { panelBox } from '../../shell/ui-scale.ts';
import { roundLabel } from '../state/turn.ts';
import type { Table } from '../table.ts';
import { createTurnMiddle } from './turn-scroll.ts';
import { createTurnWord, turnStrip } from './turn-strip.ts';
import type { Tpl, View } from './view.ts';
import { t } from '../../../shared/i18n.ts';

export interface TurnBarOptions {
  /** The GM page: its buttons beside the round. */
  extra?(): Tpl;
  /** After every paint: the page places the bar again (Shell.relayout), which measures it. */
  painted?(): void;
  /** Width of a painted element, px; the layout's own by default. Tests lay the bar out with it. */
  width?(el: Element): number;
}
export interface TurnBarView extends View, TurnSource {}

/** A width that shrinks by less than this is reported as before: rounding between forms cannot flip the form every frame. */
const HYSTERESIS = 2;
/** Between the bar and the strip beside it (turns.css `.fold`). */
const FOLD_GAP = 6;

export function mountTurnBar(host: HTMLElement, table: Table, o: TurnBarOptions = {}): TurnBarView {
  const { store } = table;
  const widthOf = o.width ?? ((el: Element) => panelBox(el).width);
  let reported: { full: number; short: number; min: number } | null = null;
  /** The bar is drawn once the first snapshot came, and stays: a lost link greys it instead of hiding it. */
  let seen = false;
  /** The whole bar was asked for on a phone held sideways; the next fight begins folded again. */
  let whole = false;

  const middle = createTurnMiddle();
  const word = createTurnWord(table, () => refresh());

  const canFold = (): boolean => {
    const queue = store.turn()?.queue;
    // the GM has the order to make before anybody goes; a player is not told of one he does not see
    return queue !== undefined && (queue.at !== null || table.role === 'player') && isSideways();
  };
  const flip = (): void => {
    whole = !whole;
    refresh();
  };

  function template(): Tpl {
    const ready = store.phase() === 'ready';
    seen ||= ready;
    if (!seen) {
      reported = null;
      return nothing;
    }
    const turn = store.turn();
    const extra = o.extra?.() ?? nothing;
    // the fight is over and no other has begun: no round to tell of
    const label = turn?.over ? null : roundLabel(turn?.round ?? 1, isPhone());
    if (label === null && extra === nothing) {
      reported = null;
      return nothing;
    }
    if (turn?.queue === undefined || turn.queue.at === null) whole = false;
    const folds = canFold();
    const goes = turn?.queue !== undefined && turn.queue.at !== null;
    // two of them and no buttons: nothing is left to open
    const more = folds && goes && (extra !== nothing || (turn?.queue?.list.length ?? 0) > 2);
    return html`<div class=${classMap({ 'sh-glass': true, 'turn-bar': true, dim: !ready })} role="group" aria-label=${t('Раунд')}>
      ${label === null ? nothing : html`<span class="sh-chip turn-round" title=${t('Раунд стола: длительные эффекты считаются по раундам')}>${label}</span>`}${extra}
      ${more ? html`<button type="button" class="sh-ib turn-all" aria-expanded=${String(whole)} title=${t('Весь порядок ходов и все кнопки боя')} aria-label=${t('Весь порядок ходов и все кнопки боя')} @click=${flip}>${whole ? '▴' : '▾'}</button>` : nothing}
    </div>${turnStrip(table, word, folds && goes && !whole)}`;
  }

  const steady = (last: number | undefined, now: number): number =>
    last !== undefined && now <= last && last - now < HYSTERESIS ? last : Math.ceil(now);

  function measure(): { full: number; short: number; min: number } | null {
    const bar = host.querySelector('.turn-bar');
    if (!bar) return null;
    // the strip under it stands as wide as its portraits want, else in the room there is, and scrolls: with no limit it would
    // go back to its beginning, so the limit is lifted for the measure alone
    const limit = host.style.maxWidth;
    const list = host.querySelector('.turn-list');
    const left = list?.scrollLeft ?? 0;
    host.style.maxWidth = '';
    const strip = host.querySelector('.turn-strip');
    const row = widthOf(bar);
    const w = !strip ? row : host.classList.contains('fold') ? row + FOLD_GAP + widthOf(strip) : Math.max(row, widthOf(strip));
    reported = { full: steady(reported?.full, w), short: steady(reported?.short, w), min: steady(reported?.min, w) };
    host.style.maxWidth = limit;
    if (list && list.scrollLeft !== left) list.scrollLeft = left;
    return reported;
  }

  let queued = false;
  let dead = false;
  function paint(): void {
    queued = false;
    if (dead) return;
    render(template(), host);
    host.classList.toggle('fold', canFold() && !whole);
    o.painted?.();
  }
  function refresh(): void {
    if (queued || dead) return;
    queued = true;
    requestAnimationFrame(paint);
  }
  // the GM's «Закончить бой» also stands there for a zone that still lasts
  const off = store.on(['turn', 'phase', 'tokens', 'chars', ...(o.extra ? ['objects' as const] : [])], refresh);
  const offPhone = onPhone(refresh);
  const offSideways = onSideways(refresh);
  paint();

  return {
    host,
    refresh,
    measure,
    place(out: TurnOut) {
      host.style.maxWidth = out.form === 'window' ? `${Math.floor(out.room)}px` : '';
      middle(host);
    },
    dispose() {
      dead = true;
      off();
      offPhone();
      offSideways();
      render(nothing, host);
    },
  };
}
