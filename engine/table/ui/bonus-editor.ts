// The editor of a list of bonuses: of a feature on the sheet, of an item in the inventory.

import { html, nothing } from 'lit-html';
import { LIMITS } from '../../../shared/limits.ts';
import type { Bonus, BonusTarget } from '../../../shared/model.ts';
import { isBonusRef, SKILLS } from '../../../shared/sheet.ts';
import { STAT_NAMES } from '../../../shared/sheet-calc.ts';
import { magicWords } from '../state/magic.ts';
import type { Table } from '../table.ts';
import { bonusTargets, ofLimit, statOptions, type SheetChar } from './sheet-sections.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

/**
 * «Правка»: the bonuses of a feature or an item: target, which one, the value, a number and/or a
 * stat's modifier. `latest()` is the list as the store holds it at the moment of a change: two changes before the next
 * draw both count.
 */
export function bonusEditor(table: Table, c: SheetChar, list: readonly Bonus[], latest: () => readonly Bonus[], commit: (next: Bonus[]) => void): Tpl {
  const magic = magicWords(table.store);
  const set = (i: number, b: Partial<Bonus>) => commit(latest().map((x, k) => (k === i ? { ...x, ...b } : x)));
  const refs = (to: BonusTarget): ReadonlyArray<readonly [string, string]> => {
    if (to === 'save') return STAT_NAMES.map((s, i) => [String(i), s] as const);
    if (to === 'skill') return [...SKILLS.map((s) => [s.id, s.label] as const), ...c.customSkills.map((s) => [`custom.${s.id}`, s.name] as const)];
    if (to === 'hit') return c.attacks.map((a) => [a.id, a.name] as const);
    return [];
  };
  const one = (b: Bonus, i: number) => {
    const options = refs(b.to);
    return html`<div class="ln sheet-bonus">
      <select class="inp" aria-label=${t('Цель бонуса')} @change=${(e: Event) => {
        const to = (e.target as HTMLSelectElement).value as BonusTarget;
        set(i, { to, ref: isBonusRef(to, b.ref) ? b.ref : null });
      }}>${bonusTargets(magic).map(([v, w]) => html`<option value=${v} ?selected=${b.to === v}>${w}</option>`)}</select>
      ${options.length
        ? html`<select class="inp" aria-label=${t('Какой')} @change=${(e: Event) => { const v = (e.target as HTMLSelectElement).value; set(i, { ref: v === '' ? null : v }); }}>
            <option value="" ?selected=${b.ref === null}>${t('все')}</option>${options.map(([v, w]) => html`<option value=${v} ?selected=${b.ref === v}>${w}</option>`)}</select>`
        : nothing}
      <input class="inp num" inputmode="numeric" aria-label=${t('Значение бонуса')} .value=${String(b.n)} @change=${(e: Event) => {
        const el = e.target as HTMLInputElement;
        const n = Number(el.value.trim().replace('−', '-'));
        if (Number.isInteger(n) && n >= LIMITS.bonus[0] && n <= LIMITS.bonus[1]) set(i, { n });
        else el.setAttribute('aria-invalid', 'true');
      }}>
      <select class="inp mod" aria-label=${t('Модификатор')} @change=${(e: Event) => { const v = (e.target as HTMLSelectElement).value; set(i, { stat: v === '' ? null : Number(v) }); }}>
        ${statOptions(b.stat, t('без модификатора'))}</select>
      <button class="sh-btn small" type="button" aria-label=${t('Убрать бонус')} @click=${() => commit(latest().filter((_x, k) => k !== i))}>×</button>
    </div>`;
  };
  const full = list.length >= LIMITS.bonuses;
  return html`<div class="sheet-bonuses">${list.map(one)}
    <button class="sh-chip sheet-add" type="button" ?disabled=${full} title=${ofLimit(list.length, LIMITS.bonuses)}
      @click=${() => commit([...latest(), { to: 'defense', ref: null, n: 1, stat: null }])}>${t('+ бонус')}</button></div>`;
}
