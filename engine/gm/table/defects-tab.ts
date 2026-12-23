// The GM's tab «Дефекты» in the sheet of a character with «Созидание»: the seven defect tables of
// the technique, and a roll of a few defects in a couple of presses — the table, how many, a natural 1's dangerous one
// — whose list goes into the journal for the GM alone. The tab is the GM layer's: a player's sheet never has it.

import { html, nothing } from 'lit-html';
import { LIMITS } from '../../../shared/limits.ts';
import { CONSTRUCT_ABILITY } from '../../../shared/objects/traits/jjk/construct.ts';
import { hasSheet } from '../../table/state/read.ts';
import type { Table, TableSlots } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { DEFECT_TABLES } from './defects-data.ts';
import type { DefectRoll } from './defects-roll.ts';
import { defectLines, MAX_ROLLED, rollDefects } from './defects-roll.ts';
import './defects-tab.css';
import { t } from '../../../shared/i18n.ts';

/** 1..sides from the browser's own randomness. */
function die(sides: number): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return 1 + (a[0] % sides);
}

export function defectsTab(table: Table): NonNullable<TableSlots['sheetGmTab']> {
  let pick = 0;
  let count = 3;
  let dangerous = false;
  let sending = false;
  let last: { name: string; roll: DefectRoll } | null = null;

  const roll = async (): Promise<void> => {
    if (sending) return;
    const one = DEFECT_TABLES[pick];
    if (!one) return;
    const r = rollDefects(one, count, dangerous, die);
    last = { name: one.name, roll: r };
    sending = true;
    table.refresh();
    try {
      for (const line of defectLines(one, r, LIMITS.sayText)) {
        const res = await table.journal.say(line, 'gm');
        if (!res.ok) {
          table.toast(t`Дефекты не ушли в журнал: ${errorText(res)}`);
          break;
        }
      }
    } finally {
      sending = false;
      table.refresh();
    }
  };

  const body = () => html`<div class="gm-defects">
    <p class="hint">${t('Видно только ведущему. Бросок уходит в журнал строкой «Ведущему».')}</p>
    <div class="gm-defects-roll">
      <label>${t('Таблица')}
        <select @change=${(e: Event) => { pick = Number((e.target as HTMLSelectElement).value); table.refresh(); }}>
          ${DEFECT_TABLES.map((t, i) => html`<option value=${i} ?selected=${i === pick}>${t.name}</option>`)}
        </select>
      </label>
      <label>${t('Сколько')}
        <input type="number" min="1" max=${MAX_ROLLED} .value=${String(count)}
          @change=${(e: Event) => { count = Math.max(1, Math.min(MAX_ROLLED, Number((e.target as HTMLInputElement).value) || 1)); table.refresh(); }}>
      </label>
      <label class="gm-check" title=${t('Натуральная 1 на проверке: ещё один дефект из опасной половины таблицы (11–20)')}>
        <input type="checkbox" .checked=${dangerous} @change=${(e: Event) => { dangerous = (e.target as HTMLInputElement).checked; table.refresh(); }}>
        ${t('+ опасный (натуральная 1)')}
      </label>
      <button class="btn" type="button" ?disabled=${sending} @click=${() => void roll()}>${t('Бросить')}</button>
    </div>
    ${last
      ? html`<ol class="gm-defects-last" aria-label=${t('Последний бросок')}>
          ${last.roll.rows.map((r) => html`<li value=${r.n}><b>${r.cursed ? '◆ ' : ''}${r.name}</b> — ${r.text}</li>`)}
        </ol>`
      : nothing}
    ${DEFECT_TABLES.map((t, i) => html`<details class="gm-defects-table" ?open=${i === pick}>
      <summary>${t.name}</summary>
      <ol>${t.rows.map((r) => html`<li value=${r.n}><b>${r.cursed ? '◆ ' : ''}${r.name}</b> — ${r.text}</li>`)}</ol>
    </details>`)}
    <p class="hint">${t('◆ — от проклятой энергии: исправить может только сам создатель своей техникой.')}</p>
  </div>`;

  return (_t, char) => (hasSheet(char) && char.abilities.includes(CONSTRUCT_ABILITY) ? { label: t('Дефекты'), body } : null);
}
