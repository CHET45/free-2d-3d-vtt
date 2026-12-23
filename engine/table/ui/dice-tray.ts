// engine/table/ui/dice-tray.ts
// The tray «Кубики» (the approved mockup's #dice): a button of the bottom panel that opens the
// shell's popover with the seven dice, the formula field and «Кто видит бросок» (a player's «Все, Ведущий, Только я», the
// GM's «Все, Никто, Только я»). Every roll goes through `table.rolls`; the tray stays open for the next throw.

import { html, nothing, type TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { DICE_SIDES, parseFormula } from '../../../shared/dice.ts';
import { t } from '../../../shared/i18n.ts';
import { VIS_CHOICES } from '../state/rolls.ts';
import type { Table } from '../table.ts';
import './rolls.css';

/** The popover's width, px (the mockup's style="width:300px"); the box adds its padding and border to the content. */
export const TRAY_WIDTH = 300;

export function mountDiceTray(table: Table): () => void {
  const rolls = table.rolls;
  const pop = table.ctx.ui.shell.pop;
  /** Why the typed formula cannot be thrown, until the field changes or the tray closes (its field goes with it). */
  let problem: string | null = null;
  /** The field the problem was found in; a closed tray drops its field, and a new one starts clean. */
  let field: HTMLInputElement | null = null;
  let problemIn: HTMLInputElement | null = null;

  function throwFormula(input: HTMLInputElement): void {
    const src = input.value.trim();
    if (!src) return;
    const parsed = parseFormula(src);
    if (!parsed.ok) {
      problem = parsed.msg;
      problemIn = input;
      pop.refresh();
      return;
    }
    void rolls.free(src, src);
  }

  function menu(): TemplateResult {
    const vis = rolls.vis();
    if (problemIn !== null && (problemIn !== field || !problemIn.isConnected)) {
      problem = null;
      problemIn = null;
    }
    return html`<div class="dice-tray-box" style=${`width:${TRAY_WIDTH - 14}px`}>
      <div class="dice-tray-dice">${DICE_SIDES.map((d) => html`<button type="button" class="sh-btn" @click=${() => void rolls.free(`1d${d}`, `d${d}`)}>d${d}</button>`)}</div>
      <div class="dice-tray-pad"><input class="sh-f dice-formula" ${ref((el) => (field = el instanceof HTMLInputElement ? el : null))} aria-label=${t('Формула броска')} placeholder=${t('Формула: 2d6+3')} maxlength="80"
        aria-invalid=${problem ? 'true' : 'false'}
        @input=${() => {
          if (problem === null) return;
          problem = null;
          pop.refresh();
        }}
        @keydown=${(e: KeyboardEvent) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          throwFormula(e.currentTarget as HTMLInputElement);
        }}></div>
      ${problem ? html`<p class="sh-pop-hint dice-problem" role="alert">${problem}</p>` : nothing}
      <h6>${t('КТО ВИДИТ БРОСОК')}</h6>
      <div class="sh-pop-pad"><span class="sh-seg" role="group" aria-label=${t('Кто видит бросок')}>${VIS_CHOICES[table.role].map(([v, label]) => html`<button type="button"
        aria-pressed=${String(vis === v)} @click=${() => {
          rolls.setVis(v);
          pop.refresh();
        }}>${label}</button>`)}</span></div>
    </div>`;
  }

  return table.hudButtons.addPopButton({ id: 'dice', label: t('Кубики'), icon: 'dice', order: -10, menu });
}
