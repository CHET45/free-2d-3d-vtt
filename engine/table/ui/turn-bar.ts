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

  const word = createTurnWord(table, () => refresh());

  function template(): Tpl {
    const ready = store.phase() === 'ready';
    seen ||= ready;
    if (!seen) {
      reported = null;
      return nothing;
    }
    const round = store.turn()?.round ?? 1;
    const label = roundLabel(round, isPhone());
    const extra = o.extra?.() ?? nothing;
    return html`<div class=${classMap({ 'sh-glass': true, 'turn-bar': true, dim: !ready })} role="group" aria-label=${t('Раунд')}>
      <span class="sh-chip turn-round" title=${t('Раунд стола: длительные эффекты считаются по раундам')}>${label}</span>${extra}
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
      const list = host.querySelector<HTMLElement>('.turn-list');
      const at = list?.querySelector<HTMLElement>('.turn-p.at');
      // whose turn it is stands in the middle of a strip that scrolls
      if (list && at) list.scrollLeft = at.offsetLeft - (list.clientWidth - at.offsetWidth) / 2;
    },
    dispose() {
      dead = true;
      off();
      offPhone();
      render(nothing, host);
    },
  };
}
