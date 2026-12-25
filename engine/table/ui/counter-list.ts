// A counter's bar of the bottom panel (the approved mockup's .bar.ce) and the list of every counter
// behind «ещё N». The panel (vitals.ts) and the sheet's head (sheet.ts) open the same list.

import { html, nothing, type TemplateResult } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { LIMITS } from '../../../shared/limits.ts';
import type { Counter } from '../../../shared/model.ts';
import { setCounterCur } from '../state/edits.ts';
import type { Target } from '../state/store.ts';
import type { Table } from '../table.ts';
import { openNumberPop } from './number-pop.ts';
import { counterStep, latestCounter } from './parts.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

/** The list scrolls inside this share of the stage's height. */
const LIST_SHARE = 0.6;

const by = (e: MouseEvent): number => (e.shiftKey ? 5 : 1);
const percent = (share: number): string => `${(Math.min(1, Math.max(0, share)) * 100).toFixed(1)}%`;
const counterShare = (c: Counter): number => (c.max !== null && c.max > 0 ? c.cur / c.max : 0);
const counterValue = (c: Counter): string => (c.max === null ? String(c.cur) : `${c.cur} / ${c.max}`);

export interface CounterBarOptions {
  /** A bar of the list: no name inside (the row shows it). */
  mini?: boolean;
  /** Where the number popover stands (the chip «ещё» for a row of the list); without it the number itself. */
  numberAt?: () => Element | null;
  /** The number popover was opened at `at`. */
  onNumber?: (at: Element) => void;
}

/** A counter's bar: minus, the number (it opens the number popover), plus. */
export function counterBar(table: Table, target: Target, c: Counter, o: CounterBarOptions = {}): Tpl {
  const { store } = table;
  const shell = table.ctx.ui.shell;
  const openNumber = (e: Event) => {
    const own = e.currentTarget as Element;
    const at = o.numberAt?.() ?? own;
    if (!o.numberAt && shell.pop.isOpen(at)) {
      shell.pop.close();
      return;
    }
    openNumberPop(table, at, {
      label: c.name,
      value: () => latestCounter(table, target, c).cur,
      range: LIMITS.counter,
      max: () => latestCounter(table, target, c).max ?? LIMITS.counter[1],
      commit: (cur, step) => store.patchVitals(target, setCounterCur(c.id, cur, step)),
    });
    o.onNumber?.(at);
  };
  const value = counterValue(c);
  return html`<div class=${o.mini ? 'bar ce mini' : 'bar ce'} title=${c.name}>
    ${c.max === null ? nothing : html`<i style=${`width:${percent(counterShare(c))}`}></i>`}
    <button class="pm" type="button" aria-label=${t`Убавить: ${c.name}`} @click=${(e: MouseEvent) => counterStep(table, target, c, -by(e))}>−</button>
    <button class="mid" type="button" title=${`${c.name}: ${value}`} @click=${openNumber}>${o.mini
      ? nothing
      : html`<span class="bn">${c.name}</span>`}<span class="bv">${value}</span></button>
    <button class="pm" type="button" aria-label=${t`Прибавить: ${c.name}`} @click=${(e: MouseEvent) => counterStep(table, target, c, by(e))}>+</button>
  </div>`;
}

/**
 * Every counter of the subject, pinned or not: the full name, a mini bar with minus, the number and plus. A row's number
 * opens its popover at `numberAt` (the chip that opened the list), so the chip brings the list back.
 */
export function counterList(table: Table, t: Target, o: { numberAt: () => Element | null; onNumber?: (at: Element) => void }): TemplateResult {
  const stage = table.ctx.ui.hud.clientHeight;
  const limit = stage > 0 ? `${Math.round(stage * LIST_SHARE)}px` : `${LIST_SHARE * 100}vh`;
  return html`<div class="vit-list" style=${`max-height:${limit}`}>
    ${repeat(table.store.countersOf(t), (c) => c.id, (c) => html`<div class="vit-lrow">
      <span class="vit-lname">${c.name}</span>${counterBar(table, t, c, { mini: true, numberAt: o.numberAt, onNumber: o.onNumber })}
    </div>`)}
  </div>`;
}

/** The popover's options for the list. */
export const COUNTER_LIST_POP = { label: t('Все счётчики'), width: 330 } as const;
