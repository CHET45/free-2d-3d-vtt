// The hit point popover (the approved mockup's #hpop): a number, then damage, healing or new
// temporary hit points. Each button sends one edit and closes the popover; the table never changes a number by itself.
// The panel's hit point bar opens it, and so will the sheet's head.

import { html } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { LIMITS } from '../../../shared/limits.ts';
import { hurtHp, setHp, setHpTemp } from '../state/edits.ts';
import { applyDamage, applyHeal, applyTemp } from '../state/panel.ts';
import type { Target } from '../state/store.ts';
import type { Table } from '../table.ts';
import { t } from '../../../shared/i18n.ts';

/** The popover's width, px (the mockup). */
export const HP_POP_WIDTH = 330;

/** A whole number of 0 and up as typed; undefined for anything else. */
export function readAmount(text: string): number | undefined {
  const m = /^\s*(\d+)\s*$/.exec(text);
  return m ? Math.min(Number(m[1]), LIMITS.hp[1]) : undefined;
}

type Act = 'dmg' | 'heal' | 'tmp';

/** One edit of the target's hit points, reckoned from what they are now. Damage and healing go also when nothing shows: another hand may have moved the number. */
export function changeHp(store: Pick<Table['store'], 'hpOf' | 'patchVitals'>, target: Target, act: Act, n: number): void {
  const now = store.hpOf(target);
  if (!now || (n === 0 && act !== 'tmp')) return;
  if (act === 'dmg') {
    const next = applyDamage(now, n);
    store.patchVitals(target, hurtHp(next, now, n));
  } else if (act === 'heal') {
    const next = applyHeal(now, n);
    store.patchVitals(target, setHp(next.hp, { was: now.hp, by: n }));
  } else {
    const next = applyTemp(n);
    if (next.hpTemp !== now.hpTemp) store.patchVitals(target, setHpTemp(next.hpTemp));
  }
}

export function openHpPop(table: Pick<Table, 'ctx' | 'store'>, anchor: Element, target: Target): void {
  const { store } = table;
  const pop = table.ctx.ui.shell.pop;
  let input: HTMLInputElement | null = null;
  const run = (act: Act): void => {
    if (!input) return;
    const n = readAmount(input.value);
    if (n === undefined) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    changeHp(store, target, act, n);
    pop.close();
  };
  const bind = (el: Element | undefined): void => {
    if (el instanceof HTMLInputElement) input = el;
  };
  pop.open(anchor, () => html`<div class="hpop">
    <div class="hpop-row">
      <input class="inp num hpop-in" type="number" min="0" inputmode="numeric" aria-label=${t('Сколько хитов')} ${ref(bind)}
        @input=${(e: Event) => (e.currentTarget as HTMLElement).removeAttribute('aria-invalid')}>
      <button class="sh-btn" type="button" @click=${() => run('dmg')}>${t('Нанести урон')}</button>
      <button class="sh-btn" type="button" @click=${() => run('heal')}>${t('Вылечить')}</button>
    </div>
    <div class="hpop-row"><button class="sh-btn hpop-wide" type="button" @click=${() => run('tmp')}>${t('Дать временные хиты (заменяют прежние)')}</button></div>
    <div class="hpop-note">${t('Урон сначала снимает временные хиты. Число вводите вы, стол сам ничего не снимает.')}</div>
  </div>`, { label: t('Урон, лечение, временные хиты'), width: HP_POP_WIDTH });
  (input as HTMLInputElement | null)?.focus();
}
