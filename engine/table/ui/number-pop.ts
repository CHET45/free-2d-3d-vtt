// The popover for an exact value of a counter (or any number of the panel): "23" sets it, "+5" and "−7" change it
// within zero and the maximum (readVital). The panel itself holds no text field.

import { html } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import type { Table } from '../table.ts';
import { readVital, typedStep } from './parts.ts';
import type { Step } from '../state/edits.ts';
import { t } from '../../../shared/i18n.ts';

export interface NumberPopOptions {
  /** What the number is: the counter's name in full. */
  label: string;
  /** The value of this moment; read again when the number is applied. */
  value(): number;
  /** Where a plain number may go. */
  range: readonly [number, number];
  /** Where a signed change stops (the maximum, or the top of `range` when there is none). */
  max(): number;
  /** `step`: of a signed change. */
  commit(v: number, step?: Step): void;
}

/** Opens the popover at `anchor`, the field focused with the current value selected; Enter or «Задать» applies and closes. */
export function openNumberPop(table: Pick<Table, 'ctx'>, anchor: Element, o: NumberPopOptions): void {
  const pop = table.ctx.ui.shell.pop;
  let input: HTMLInputElement | null = null;
  const apply = (): void => {
    if (!input) return;
    const now = o.value();
    const v = readVital(input.value, now, o.range, o.max());
    if (v === undefined) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    const step = typedStep(input.value, now);
    if (v !== now || step?.by) o.commit(v, step);
    pop.close();
  };
  const bind = (el: Element | undefined): void => {
    if (!(el instanceof HTMLInputElement) || el === input) return;
    input = el;
    input.value = String(o.value());
  };
  const keys = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    apply();
  };
  pop.open(anchor, () => html`<div class="npop">
    <div class="npop-name" title=${o.label}>${o.label}</div>
    <div class="npop-row">
      <input class="inp num npop-in" inputmode="numeric" aria-label=${o.label} title=${t('Число, +5 или −7')} ${ref(bind)} @keydown=${keys}>
      <button class="sh-btn" type="button" @click=${apply}>${t('Задать')}</button>
    </div>
    <div class="npop-hint">${t('Число задаёт значение, +5 и −7 меняют его.')}</div>
  </div>`, { label: o.label, width: 250 });
  // the box is drawn by now: the field takes the keys at once
  const field = input as HTMLInputElement | null;
  field?.focus();
  field?.select();
}
