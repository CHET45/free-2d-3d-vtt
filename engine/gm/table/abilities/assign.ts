// Who has the open ability: a checklist of characters, player characters first. A tick appends the ability to the
// character's list (the order is edited on the sheet), an untick takes it out.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { LIMITS } from '../../../../shared/limits.ts';
import type { Id } from '../../../../shared/model.ts';
import type { CharView } from '../../../../shared/view.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { t } from '../../../../shared/i18n.ts';

export interface AssignRow { id: Id; name: string; owner: string | null; kind: 'pc' | 'npc'; checked: boolean; full: boolean; list: Id[] }

const collator = new Intl.Collator('ru');
const fold = (s: string): string => s.toLocaleLowerCase('ru').replace(/ё/g, 'е'); // lang: as is

export function assignRows(chars: readonly CharView[], ability: Id, query: string): AssignRow[] {
  const q = fold(query.trim());
  const rows: AssignRow[] = [];
  for (const c of chars) {
    if (!('abilities' in c)) continue;
    if (q !== '' && !fold(c.name).includes(q) && !fold(c.owner ?? '').includes(q)) continue;
    rows.push({
      id: c.id,
      name: c.name,
      owner: c.owner,
      kind: c.kind,
      checked: c.abilities.includes(ability),
      full: c.abilities.length >= LIMITS.abilitiesPerChar,
      list: c.abilities,
    });
  }
  return rows.sort((a, b) => Number(a.kind !== 'pc') - Number(b.kind !== 'pc') || collator.compare(a.name, b.name));
}

export function toggled(list: readonly Id[], ability: Id, on: boolean): Id[] {
  if (on) return list.includes(ability) ? [...list] : [...list, ability];
  return list.filter((x) => x !== ability);
}

export interface AssignDeps {
  chars: readonly CharView[];
  ability: Id;
  /** No valid version: nothing can be assigned. */
  usable: boolean;
  off: boolean;
  query: string;
  setQuery(q: string): void;
  setList(char: Id, list: Id[]): void;
}

export function assignPanel(d: AssignDeps): Tpl {
  const rows = assignRows(d.chars, d.ability, d.query);
  const row = (r: AssignRow): Tpl => html`<li class="ab-assign-row">
    <label class="ab-tick">
      <input type="checkbox" .checked=${r.checked} ?disabled=${d.off || (!d.usable && !r.checked) || (r.full && !r.checked)}
        @change=${(e: Event) => d.setList(r.id, toggled(r.list, d.ability, (e.target as HTMLInputElement).checked))}>
      <span class="ab-assign-name">${r.name}</span>
      <span class="ab-sub">${r.kind === 'pc' ? (r.owner ? t`игрок: ${r.owner}` : t('свободен')) : 'NPC'}</span>
      ${r.checked && !d.usable ? html`<span class="ab-badge bad">${t('нет файла')}</span>` : nothing}
      ${r.full && !r.checked ? html`<span class="ab-sub">${t`уже ${LIMITS.abilitiesPerChar}, больше нельзя`}</span>` : nothing}
    </label>
  </li>`;
  return html`<section class="ab-section">
    <h4 class="gm-block-title">${t('Кому назначена')}</h4>
    ${d.usable ? nothing : html`<p class="ab-hint">${t('У способности нет рабочей версии, назначить её нельзя.')}</p>`}
    <input class="inp" type="search" placeholder=${t('Найти персонажа')} .value=${d.query}
      @input=${(e: Event) => d.setQuery((e.target as HTMLInputElement).value)}>
    ${rows.length ? html`<ul class="ab-assign">${repeat(rows, (r) => r.id, row)}</ul>`
      : html`<p class="ab-hint">${d.query.trim() ? t('Никого не нашлось.') : t('Персонажей пока нет.')}</p>`}
  </section>`;
}
