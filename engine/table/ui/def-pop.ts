// «Защита» (the approved mockup's #defpop): what a computed number is made of, as the server sent
// it — the title with the value, one line per addend, the override marked, and a hint. The chip «Защита» of the bottom
// panel opens it, and so does the one in the sheet's head (openDefensePop); openCalcPop serves any other number of the
// sheet. It reads the store on every draw, so an item taken off changes the open popover at once. Esc and a press outside
// close it (engine/shell/pop.ts).

import { html, nothing, type TemplateResult } from 'lit-html';
import type { Id } from '../../../shared/model.ts';
import type { CalcNum, CalcPart } from '../../../shared/sheet-calc.ts';
import { defenseOf, defenseTokens, hasSheet } from '../state/read.ts';
import type { Table } from '../table.ts';
import { infoTip } from './info-tip.ts';
import type { Tpl } from './view.ts';

/** The popover's width and padding, px (the mockup). */
export const DEF_POP_WIDTH = 250;
export const DEF_POP_PADDING = 10;

const HINT = 'Сними предмет в инвентаре, и число пересчитается. Вручную число задаётся в «Правке» листа, раздел «Бой».';
/** Where the replacement is cleared: the field of the tile in «Бой» of the sheet's «Правка». */
const HINT_PINNED = 'Число задано вручную. Очистить его можно в «Правке» листа, раздел «Бой».';

/** An addend as the mockup writes it: «+2», «−1», «+0». */
export const signed = (n: number): string => (n < 0 ? `−${-n}` : `+${n}`);

function line(p: CalcPart): TemplateResult {
  return html`<div class="ln sm"><span class="sp">${p.label}${p.note ? html` <span class="mut">(${p.note})</span>` : nothing}</span>${p.base
    ? String(p.n)
    : signed(p.n)}</div>`;
}

/** The breakdown of one number: «<title> N», its addends, «по расчёту» when an override stands, the hint. */
export function calcBreakdown(title: string, num: CalcNum, hint = HINT, tip: Tpl | typeof nothing = nothing): TemplateResult {
  const pinned = num.override !== null;
  const sum = num.parts.reduce((s, p) => s + p.n, 0);
  return html`<div class="defpop">
    <b>${title} ${num.value}</b>${tip}${pinned ? html` <span class="mut sm defpop-pin" title="Задано вручную">· задано вручную</span>` : nothing}
    ${num.parts.map(line)}
    ${pinned && num.parts.length > 0 ? html`<div class="ln sm mut"><span class="sp">По расчёту</span>${sum}</div>` : nothing}
    <div class="mut sm defpop-hint">${pinned ? HINT_PINNED : hint}</div>
  </div>`;
}

/** Opens the breakdown of `get()` at `anchor`; nothing to show (the character left the view) shows the title alone. */
export function openCalcPop(
  table: Pick<Table, 'ctx'>, anchor: Element, title: string, get: () => CalcNum | null, o: { label?: string; hint?: string; tip?: Tpl } = {},
): void {
  table.ctx.ui.shell.pop.open(anchor, () => {
    const num = get();
    return num ? calcBreakdown(title, num, o.hint, o.tip) : html`<div class="defpop"><b>${title}</b>${o.tip ?? nothing}</div>`;
  }, { label: o.label ?? `Из чего сложено: ${title}`, width: DEF_POP_WIDTH, padding: DEF_POP_PADDING });
}

/** «Защита» of a character the viewer holds the sheet of; `token`: the figurine in view (a template's own addends). */
export function openDefensePop(table: Pick<Table, 'ctx' | 'store'>, anchor: Element, char: Id, token: Id | null = null): void {
  openCalcPop(table, anchor, 'Защита', () => {
    const c = table.store.char(char);
    return c && hasSheet(c) ? defenseOf(c, defenseTokens(c, table.store.tokensOf(char), token)) : null;
  }, { label: 'Из чего сложена Защита', tip: infoTip('sheet.defense') });
}
