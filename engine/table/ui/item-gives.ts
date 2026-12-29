// «Что даёт предмет» in the card of an item of the inventory: the ability it lends (the GM's to give), its attack, its
// counter and its bonuses. The ability and the bonuses work while the item is in hand or worn (shared/sheet-calc.ts itemActive).

import { html, nothing } from 'lit-html';
import { parseFormula } from '../../../shared/dice.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, Item, ItemAttack } from '../../../shared/model.ts';
import { parseNumber, parseText } from '../state/parse.ts';
import type { Table } from '../table.ts';
import { bonusEditor } from './bonus-editor.ts';
import { field } from './field.ts';
import { statOptions, v2 } from './sheet-sections.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

export interface ItemGivesDeps {
  /** This page writes the character as the GM. */
  gm: boolean;
  patch(set: Partial<Item>): void;
}

const picked = (e: Event): string => (e.target as HTMLSelectElement).value;

export function itemGives(table: Table, id: Id, it: Item, d: ItemGivesDeps): Tpl {
  const { store } = table;
  const char = store.char(id);
  if (!char || char.view === 'card') return html``;
  const c = v2(char);
  const latest = (): Item => {
    const now = store.char(id);
    return (now && now.view !== 'card' ? v2(now).records.inventory.items.find((x) => x.id === it.id) : undefined) ?? it;
  };
  const abilities = d.gm ? [...store.abilities()].sort((a, b) => a.name.localeCompare(b.name, 'ru')) : [];
  const counters = store.countersOf({ char: id, token: null });
  const attack = (set: Partial<ItemAttack>): void => {
    const now = latest().attack;
    if (now) d.patch({ attack: { ...now, ...set } });
  };
  const at = it.attack;
  return html`<details class="rec-gives"><summary>${t('Что даёт предмет')}</summary>
    <p class="mut sm">${t('Способность и бонусы действуют, пока предмет в руках или надет. Атаку можно бросить всегда.')}</p>
    ${d.gm ? html`<label class="rec-ln"><span class="mut">${t('Способность')}</span><select class="rec-f" name="item-ability" @change=${(e: Event) => d.patch({ ability: picked(e) || null })}>
        <option value="" ?selected=${it.ability === null}>${t('— нет —')}</option>
        ${it.ability !== null && !abilities.some((a) => a.id === it.ability) ? html`<option value=${it.ability} selected>${it.ability}</option>` : nothing}
        ${abilities.map((a) => html`<option value=${a.id} ?selected=${a.id === it.ability}>${a.name}</option>`)}</select></label>` : nothing}
    ${at ? html`<div class="rec-ln rec-attack"><span class="mut">${t('Атака')}</span>
        <select class="rec-f" aria-label=${t('Характеристика атаки')} @change=${(e: Event) => attack({ stat: picked(e) === '' ? null : Number(picked(e)) })}>${statOptions(at.stat)}</select>
        <label class="gm-check"><input type="checkbox" aria-label=${t('Владение атакой')} .checked=${at.prof} @change=${(e: Event) => attack({ prof: (e.target as HTMLInputElement).checked })}> ${t('Владение')}</label>
        <label class="rec-num"><span class="mut">${t('Прибавка')}</span><input class="rec-f" inputmode="numeric" aria-label=${t('Прибавка')} ${field<number>({
          value: at.hit, parse: (raw) => parseNumber(raw, at.hit, { min: LIMITS.bonus[0], max: LIMITS.bonus[1] }), commit: (hit) => attack({ hit }) })}></label>
        <label class="rec-num"><span class="mut">${t('Урон')}</span><input class="rec-f" name="item-damage" placeholder="1d8+3" maxlength=${LIMITS.formula} ${field<string>({
          value: at.damage,
          parse: (raw) => (raw.trim() === '' || parseFormula(raw).ok ? raw.trim() : undefined),
          commit: (damage) => attack({ damage }),
          refused: (raw) => table.toast(t`Не записано: «${raw}». Пишите кубики и числа, например 1d8+3.`),
        })}></label>
        <label class="rec-num"><span class="mut">${t('Дальность')}</span><input class="rec-f" maxlength=${LIMITS.rangeText} ${field<string>({
          value: at.range, parse: (raw) => parseText(raw, { max: LIMITS.rangeText }), commit: (range) => attack({ range }) })}></label>
        <button type="button" class="sh-chip" @click=${() => d.patch({ attack: null })}>${t('Убрать атаку')}</button></div>`
    : html`<div class="rec-ln"><button type="button" class="sh-chip" name="item-attack" @click=${() => d.patch({ attack: { name: it.name, stat: 0, prof: true, hit: 0, damage: '', range: '', note: '' } })}>${t('+ атака')}</button></div>`}
    ${counters.length > 0 || it.counter !== null ? html`<label class="rec-ln" title=${t('Прочность, заряды: счётчик из «Ресурсов» листа, который показан у предмета')}><span class="mut">${t('Счётчик')}</span><select class="rec-f" name="item-counter" @change=${(e: Event) => d.patch({ counter: picked(e) || null })}>
        <option value="" ?selected=${it.counter === null}>${t('нет')}</option>${counters.map((k) => html`<option value=${k.id} ?selected=${it.counter === k.id}>${k.name}</option>`)}</select></label>` : nothing}
    ${bonusEditor(table, c, it.bonuses, () => latest().bonuses, (bonuses) => d.patch({ bonuses }))}
  </details>`;
}
