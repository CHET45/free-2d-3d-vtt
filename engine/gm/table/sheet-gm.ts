// The GM's blocks inside a sheet's tabs, through the sheet's slot, both drawn in «Правка»: «О себе» ends with the GM's own
// notes (`gmNotes`), the type, template or not, the owner, and deleting the character; «Персонаж» has, under «Техники»,
// which abilities the character has and their order on its panel (the sections are in sheet-main.ts).

import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id } from '../../../shared/model.ts';
import type { AbilityView, CharGm, CharView } from '../../../shared/view.ts';
import type { CharEdit } from '../../table/state/patch.ts';
import { hasSheet } from '../../table/state/read.ts';
import type { SheetTab, Table, TableSlots } from '../../table/table.ts';
import { drawnIcon } from '../../table/ui/ability-icon.ts';
import { errorText } from '../../table/ui/errors.ts';
import { field } from '../../table/ui/field.ts';
import { abilityMark } from '../../table/ui/hotbar.ts';
import { safeColor, twoStep } from '../../table/ui/parts.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { assetOf, pictureButtons, type PictureSource } from '../picture-file.ts';
import { assignList } from './library-tab.ts';
import { t } from '../../../shared/i18n.ts';

/** Same pause as the players' notes: the text goes out while the GM types, not on every key. */
const NOTES_DEBOUNCE_MS = 600;

/** A player character is always one of a kind, so turning a character into one says so in the same patch. */
export function kindPatch(kind: 'pc' | 'npc'): CharEdit {
  return kind === 'pc' ? { kind: 'pc', unique: true } : { kind: 'npc' };
}

/** The character whose GM block a sheet tab ends with: «О себе» and «Персонаж» of a character the GM sees whole. */
export function gmBlockFor(tab: SheetTab, char: CharView): CharGm | null {
  return (tab === 'bio' || tab === 'main') && char.view === 'gm' ? char : null;
}

/** The hotbar order after a tick (at the end) or a cleared box. */
export function toggleAbility(list: readonly Id[], id: Id, on: boolean): Id[] {
  if (!on) return list.filter((x) => x !== id);
  return list.includes(id) ? [...list] : [...list, id];
}

/** The hotbar order after one step up (-1) or down (+1); the ends stay where they are. */
export function moveAbility(list: readonly Id[], id: Id, by: -1 | 1): Id[] {
  const next = [...list];
  const i = next.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= next.length) return next;
  [next[i], next[j]] = [next[j] as Id, next[i] as Id];
  return next;
}

export function gmSheetExtra(table: Table): NonNullable<TableSlots['sheetExtra']> {
  const { store } = table;
  /** The character whose «Назначить игроку…» list is open. */
  let assigning: Id | null = null;
  /** The character whose portrait is on its way to the server. */
  let sending: Id | null = null;
  async function setPortrait(char: CharGm, p: PictureSource): Promise<void> {
    sending = char.id;
    table.refresh();
    const up = await assetOf(table, p);
    sending = null;
    if (up.ok) store.patchChar(char.id, { portrait: up.id });
    else table.toast(up.error);
    table.refresh();
  }
  /** «Портрет»; not in the workshop, whose page has its own. */
  const portraitField = (char: CharGm, off: boolean): Tpl => (table.slots.choosePicture === undefined ? nothing : html`<div class="gm-field">
    <span>${t('Портрет: он же картинка фигурки, если у неё нет своей')}</span>
    <div class="gm-owner">${pictureButtons(table, sending === char.id ? t('Загружаю…') : char.portrait === null ? t('Загрузить…') : t('Заменить…'), off || sending !== null, (p) => void setPortrait(char, p))}
      ${char.portrait === null ? nothing : html`<button class="btn" type="button" ?disabled=${off || sending !== null} @click=${() => store.patchChar(char.id, { portrait: null })}>${t('Убрать')}</button>`}</div>
  </div>`);

  const toggleAssign = (id: Id | null): void => {
    assigning = id;
    table.refresh();
  };

  const conflictBar = (id: Id, c: { current: string; silent?: true }): Tpl => html`<div class="gm-conflict" role="alert">
    <p>${c.silent ? t('Сервер не ответил, ваш текст мог не сохраниться. Ниже — то, что на сервере.') : t('Пока вы писали, этот текст изменил кто-то ещё. Ниже — их вариант.')}</p>
    <div class="gm-conflict-text">${c.current}</div>
    <div class="gm-conflict-actions">
      <button class="btn" type="button" @click=${() => store.resolveConflict(id, 'gmNotes', 'mine')}>${t('Оставить мой текст')}</button>
      <button class="btn" type="button" @click=${() => store.resolveConflict(id, 'gmNotes', 'theirs')}>${c.silent ? t('Взять с сервера') : t('Взять их текст')}</button>
    </div>
  </div>`;

  /** The list as it stands now: a click may come before the render of the previous one. */
  const assigned = (char: CharGm): Id[] => {
    const now = store.char(char.id);
    return now && hasSheet(now) ? now.abilities : char.abilities;
  };
  const assign = (char: CharGm, next: Id[]): void => store.patchChar(char.id, { abilities: next });

  function abilityRow(char: CharGm, id: Id, a: AbilityView | undefined, at: number | null, count: number, full: boolean): Tpl {
    const on = at !== null;
    const mark = a ? abilityMark(a) : null;
    return html`<li class=${on ? 'gm-ability on' : 'gm-ability'}>
      <label class="gm-check">
        <input type="checkbox" .checked=${live(on)} ?disabled=${!on && full}
          @change=${(e: Event) => assign(char, toggleAbility(assigned(char), id, (e.target as HTMLInputElement).checked))}>
        ${drawnIcon(a?.icon, 22) ?? html`<span class="gm-ability-glyph" style=${a ? `--slot:${safeColor(a.icon.color)}` : ''} aria-hidden="true">${a ? a.icon.glyph : '?'}</span>`}
        <span class="gm-ability-name">${a ? a.name : t('Способность не найдена')}</span>
        ${a ? nothing : html`<code class="gm-ability-id">${id}</code>`}
      </label>
      ${mark ? html`<span class="gm-ability-mark">${mark}</span>` : nothing}
      ${on
        ? html`<span class="gm-ability-order">
            <button class="icon-btn small" type="button" aria-label=${t('Выше в панели')} ?disabled=${at === 0}
              @click=${() => assign(char, moveAbility(assigned(char), id, -1))}>▲</button>
            <button class="icon-btn small" type="button" aria-label=${t('Ниже в панели')} ?disabled=${at === count - 1}
              @click=${() => assign(char, moveAbility(assigned(char), id, 1))}>▼</button>
          </span>`
        : nothing}
    </li>`;
  }

  /** «Назначить способности»: the assigned ones in hotbar order, then every other ability by name. */
  function abilitiesBlock(char: CharGm): Tpl {
    const list = char.abilities;
    const all = store.abilities();
    const known = new Map(all.map((a) => [a.id, a]));
    const rest = all.filter((a) => !list.includes(a.id)).sort((x, y) => x.name.localeCompare(y.name, 'ru'));
    const full = list.length >= LIMITS.abilitiesPerChar;
    // one keyed list, so a row follows its ability between the two groups instead of taking over its neighbour's box
    const entries: { id: Id; a: AbilityView | undefined; at: number | null }[] = [
      ...list.map((id, i) => ({ id, a: known.get(id), at: i })),
      ...rest.map((a) => ({ id: a.id, a, at: null })),
    ];
    return html`<section class="gm-block gm-abilities">
      <h3 class="gm-block-title">${t('Назначить способности')}</h3>
      ${entries.length === 0
        ? html`<p class="gm-empty">${t('В кампании пока нет способностей. Они появляются из файлов в campaign/abilities.')}</p>`
        : html`<ul class="gm-ability-list">
            ${repeat(entries, (e) => e.id, (e) => abilityRow(char, e.id, e.a, e.at, list.length, full))}
          </ul>`}
    </section>`;
  }

  return (tab, _t, view): Tpl => {
    const char = gmBlockFor(tab, view);
    if (!char) return nothing;
    if (tab === 'main') return abilitiesBlock(char);
    const id = char.id;
    const off = store.phase() !== 'ready';
    const conflict = store.conflict(id, 'gmNotes');
    const setKind = (kind: 'pc' | 'npc'): void => {
      if (kind !== char.kind) store.patchChar(id, kindPatch(kind));
    };
    return html`<section class="gm-block">
      <h3 class="gm-block-title">${t('Только для ведущего')}</h3>
      <div class="gm-field">
        <span>${t('Заметки ведущего')}</span>
        ${conflict ? conflictBar(id, conflict) : nothing}
        <textarea class="inp gm-notes" rows="5" aria-label=${t('Заметки ведущего')} ${field({
          // while the conflict is open the field holds the GM's own text and nothing goes out
          value: conflict ? conflict.mine : char.gmNotes,
          commit: (text, shown) => store.patchChar(id, { gmNotes: text }, { gmNotes: shown }),
          debounce: NOTES_DEBOUNCE_MS,
        })}></textarea>
      </div>
      ${portraitField(char, off)}
      <div class="gm-field">
        <span>${t('Тип')}</span>
        <div class="seg gm-seg" role="group" aria-label=${t('Тип')}>
          <button class=${char.kind === 'pc' ? 'btn active' : 'btn'} type="button" aria-pressed=${char.kind === 'pc' ? 'true' : 'false'}
            @click=${() => setKind('pc')}>${t('Игрок')}</button>
          <button class=${char.kind === 'npc' ? 'btn active' : 'btn'} type="button" aria-pressed=${char.kind === 'npc' ? 'true' : 'false'}
            @click=${() => setKind('npc')}>NPC</button>
        </div>
      </div>
      <label class="gm-check" ?hidden=${char.kind !== 'npc'}>
        <input type="checkbox" .checked=${!char.unique} @change=${(e: Event) => store.patchChar(id, { unique: !(e.target as HTMLInputElement).checked })}>
        ${t('Шаблон: у каждой фигурки свои хиты')}</label>
      <div class="gm-field">
        <span>${t('Владелец')}</span>
        <div class="gm-owner">
          <span class="gm-owner-name">${char.owner ?? t('никому')}</span>
          <button class="btn" type="button" aria-expanded=${assigning === id ? 'true' : 'false'}
            @click=${() => toggleAssign(assigning === id ? null : id)}>${t('Назначить игроку…')}</button>
        </div>
      </div>
      ${assigning === id ? assignList(table, char, () => toggleAssign(null), false) : nothing}
      <div class="gm-block-foot">
        ${twoStep(t('Удалить персонажа'), t('Точно удалить?'), () => {
          void store.deleteChar(id).then(async (res) => {
            if (!res.ok) return table.toast(t`Не получилось: ${errorText(res)}`);
            // the workshop's own table keeps none
            const kept = await store.removedChars();
            if (kept.ok && kept.items.some((r) => r.id === id)) table.toast(t('Вернуть персонажа можно в «Фигурках», внизу, в списке «Удалённые».'));
          });
        }, { cls: 'gm-danger', disabled: off })}
      </div>
    </section>`;
  };
}
