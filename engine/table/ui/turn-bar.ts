// The one bar of the fight (the approved mockup's #turn): the fight is by rounds,
// so the bar is the round counter of the table in one glass row, and on the GM page his buttons beside it («Назад»,
// «Следующий раунд»); under it, while the GM keeps an order of turns, its portraits (turn-strip.ts). The shell places it
// (layout.ts, placeTurn) from the widths it reports. Public code binds no key.

import { html, nothing, render } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import type { TurnOut } from '../../shell/layout.ts';
import { isPhone, onPhone } from '../../shell/phone.ts';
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

export function mountTurnBar(host: HTMLElement, table: Table, o: TurnBarOptions = {}): TurnBarView {
  const { store } = table;
  const widthOf = o.width ?? ((el: Element) => panelBox(el).width);
  let reported: { full: number; short: number; min: number } | null = null;
  /** The bar is drawn once the first snapshot came, and stays: a lost link greys it instead of hiding it. */
  let seen = false;

  const middle = createTurnMiddle();
  const word = createTurnWord(table, () => refresh());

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
    return html`<div class=${classMap({ 'sh-glass': true, 'turn-bar': true, dim: !ready })} role="group" aria-label=${t('Раунд')}>
      ${label === null ? nothing : html`<span class="sh-chip turn-round" title=${t('Раунд стола: длительные эффекты считаются по раундам')}>${label}</span>`}${extra}
    </div>${turnStrip(table, word)}`;
  }

  const steady = (last: number | undefined, now: number): number =>
    last !== undefined && now <= last && last - now < HYSTERESIS ? last : Math.ceil(now);

  function measure(): { full: number; short: number; min: number } | null {
    const bar = host.querySelector('.turn-bar');
    if (!bar) return null;
    // the strip under it stands as wide as its portraits want, else in the room there is, and scrolls
    host.style.maxWidth = '';
    const strip = host.querySelector('.turn-strip');
    const row = widthOf(bar);
    const w = strip ? Math.max(row, widthOf(strip)) : row;
    reported = { full: steady(reported?.full, w), short: steady(reported?.short, w), min: steady(reported?.min, w) };
    return reported;
  }

  let queued = false;
  let dead = false;
  function paint(): void {
    queued = false;
    if (dead) return;
    render(template(), host);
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
      render(nothing, host);
    },
  };
}
