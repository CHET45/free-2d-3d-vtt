// The GM's chip beside the name in the bottom panel, through the panel's slot: «скрыт» or «виден», a button that hides
// or shows the figurine; and his rows of the figurine's menu (right click): hide or show, a name of its own, damage and healing, a condition, its hit points for the
// players, take off the scene (asked once more). «На стену» is in «Инструменты»; more figurines of a template are placed from «Персонажи».

import { html, nothing } from 'lit-html';
import { icon } from '../../shell/icons.ts';
import { conditionHolder, openFigureConditions } from '../../table/ui/conditions.ts';
import { errorText } from '../../table/ui/errors.ts';
import { changeHp, readAmount } from '../../table/ui/hp-pop.ts';
import { plainLabel } from '../../../shared/encounter.ts';
import { LIMITS } from '../../../shared/limits.ts';
import { labelTells } from '../../../shared/view.ts';
import type { TokenView } from '../../../shared/view.ts';
import type { Table, TableSlots } from '../../table/table.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { auraRow } from './aura.ts';
import { fallRow } from './fall-told.ts';
import { chosenOf } from './figure-group.ts';
import { queueRow } from './turn-queue.ts';
import { t } from '../../../shared/i18n.ts';

/** What the chip says and does for a figurine; null without one (the public part then says «Не на сцене»). */
export function vitalsChipState(token: TokenView | undefined): { text: string; title: string; hidden: boolean } | null {
  if (!token) return null;
  return token.hidden
    ? { text: t('скрыт'), title: t('Скрыта от игроков. Щёлкните, чтобы показать'), hidden: false }
    : { text: t('виден'), title: t('Видна игрокам. Щёлкните, чтобы скрыть'), hidden: true };
}

export function gmVitalsChip(table: Table): NonNullable<TableSlots['vitalsChip']> {
  const { store } = table;
  return (t): Tpl => {
    const token = t.token === null ? undefined : store.token(t.token);
    const s = vitalsChipState(token);
    if (!s || !token) return nothing;
    const id = token.id;
    return html`<button class=${`sh-chip gm-vchip${token.hidden ? ' off' : ''}`} type="button" title=${s.title} aria-pressed=${String(token.hidden)}
      ?disabled=${store.phase() !== 'ready'} @click=${() => store.patchToken(id, { hidden: s.hidden })}>${s.text}</button>`;
  };
}

/** Whether the players see the hit points of this figurine; none for a player's character, whose numbers they see as it is. */
function openHpRow(table: Table, id: string, off: boolean, close: () => void): Tpl {
  const { store } = table;
  const tok = store.token(id);
  if (!tok || store.charOf(id)?.kind !== 'npc' || (store.hpOf({ char: tok.char, token: id })?.hpMax ?? 0) <= 0) return nothing;
  const shown = store.hpShown(id);
  // figurines without hit points of their own share the sheet: the numbers of one are the numbers of all
  const about = tok.vitals === null && store.tokensOf(tok.char).length > 1
    ? t('Лист у этих фигурок общий: числа хитов появятся или пропадут на табличках всех фигурок этого персонажа')
    : t('Числа хитов этой фигурки на её табличке, у всех игроков и на телевизоре');
  return html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off} title=${about}
    @click=${() => {
      store.patchToken(id, { openHp: !shown });
      close();
    }}>${icon('eye')}${shown ? t('Не показывать хиты игрокам') : t('Показать хиты игрокам')}</button>`;
}

/** At most `max` units of text, cut between the signs a person sees: no half of a pair, no emoji of several parts torn. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  // a browser without Segmenter (Firefox before 125) may take an emoji of several parts apart, never a pair
  const signs = typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter().segment(text), (s) => s.segment) : [...text];
  let out = '';
  for (const sign of signs) {
    if (out.length + sign.length > max) break;
    out += sign;
  }
  return out;
}

/** A name of its own for one figurine: what everybody who sees it reads on its plate and in the lines after; empty: its number among those of its kind, or its character's name alone. */
function nameRow(table: Table, id: string, off: boolean, close: () => void): Tpl {
  const { store } = table;
  const tok = store.token(id);
  const c = store.charOf(id);
  if (!tok || !c) return nothing;
  const own = c.name;
  const others = store.tokensOf(tok.char).filter((x) => x.id !== id);
  // one in sight of the players is numbered after those in sight alone, or its number would tell of an ambush
  const plain = plainLabel({ name: own, unique: c.view !== 'gm' || c.unique }, tok.label, others.map((x) => x.label), tok.hidden ? undefined : others.flatMap((x) => (x.hidden ? [] : x.label)));
  const go = (input: HTMLInputElement): void => {
    if (off) return;
    const typed = cutText(input.value.trim().replace(/\s+/g, ' '), LIMITS.label).trim();
    const label = typed === '' ? plain : typed === own ? null : typed;
    if (label !== store.token(id)?.label) store.patchToken(id, { label });
    close();
  };
  // a name of its own hides the character's only while every figurine the players see has one (shared/view.ts `nameFor`)
  const open = c.kind !== 'pc' && tok.label !== null && !labelTells(tok.label, own) && others.some((x) => !x.hidden && (x.label === null || labelTells(x.label, own)));
  return html`${open ? html`<p class="gm-note gm-name-open" role="note">${t('У этого персонажа есть фигурка без подписи: игроки видят настоящее имя')}</p>` : nothing}<div class="hpop-row gm-name-row"><input class="inp gm-name-in" type="text" autocomplete="off" enterkeyhint="done" aria-label=${t('Имя этой фигурки')}
      placeholder=${plain ?? own} title=${t`Имя этой фигурки: на табличке, в порядке ходов и в журнале у всех, кто её видит. Пустое поле вернёт «${plain ?? own}».`} .value=${tok.label ?? ''}
      @input=${(e: InputEvent) => {
        // not `maxlength`: the browser cuts through the middle of an emoji
        const input = e.currentTarget as HTMLInputElement;
        if (!e.isComposing && input.value.length > LIMITS.label) input.value = cutText(input.value, LIMITS.label);
      }}
      @keydown=${(e: KeyboardEvent) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        go(e.currentTarget as HTMLInputElement);
      }}>
    <button class="sh-btn" type="button" ?disabled=${off} @click=${(e: Event) => go((e.currentTarget as HTMLElement).parentElement!.querySelector('input')!)}>${t('Назвать')}</button></div>`;
}

/** Damage and healing right in the menu, as the menu of a group has them; nothing for one without hit points. */
function hpRow(table: Table, id: string, off: boolean, close: () => void): Tpl {
  const { store } = table;
  const tok = store.token(id);
  if (!tok || (store.hpOf({ char: tok.char, token: id })?.hpMax ?? 0) <= 0) return nothing;
  const go = (act: 'dmg' | 'heal') => (e: Event): void => {
    const input = (e.currentTarget as HTMLElement).parentElement!.querySelector('input')!;
    const n = readAmount(input.value);
    if (n === undefined) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    changeHp(store, { char: tok.char, token: id }, act, n);
    close();
  };
  return html`<div class="hpop-row gm-group-hp"><input class="inp num hpop-in" type="number" min="0" inputmode="numeric" aria-label=${t('Сколько хитов')} placeholder=${t('Число')}
      @input=${(e: Event) => (e.currentTarget as HTMLElement).removeAttribute('aria-invalid')}>
    <button class="sh-btn" type="button" ?disabled=${off} title=${t('Урон сначала снимает временные хиты. Число вводите вы, стол сам ничего не снимает.')} @click=${go('dmg')}>${t('Нанести урон')}</button>
    <button class="sh-btn" type="button" ?disabled=${off} @click=${go('heal')}>${t('Вылечить')}</button></div>`;
}

export function gmFigurineRows(table: Table): NonNullable<TableSlots['figurineRows']> {
  const { store } = table;
  /** The figurine whose taking off is asked about; another menu asks anew. */
  let asked: { id: string; menu: object } | null = null;
  return (id, menu) => {
    const tok = store.token(id);
    if (!tok) return html``;
    const off = store.phase() !== 'ready';
    const sure = asked?.id === id && asked.menu === menu;
    const held = conditionHolder(table, { char: tok.char, token: id });
    return html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off} @click=${() => {
        store.patchToken(id, { hidden: !tok.hidden });
        menu.close();
      }}>${icon('eye')}${tok.hidden ? t('Показать игрокам') : t('Скрыть от игроков')}</button>
      ${nameRow(table, id, off, () => menu.close())}
      ${hpRow(table, id, off, () => menu.close())}
      ${held === null ? nothing : html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off}
        @click=${() => openFigureConditions(table, menu.at, held)}>${icon('figure')}${t('Состояние…')}</button>`}
      ${queueRow(table, id, () => menu.close())}
      ${openHpRow(table, id, off, () => menu.close())}
      ${fallRow(table, id, off, () => menu.close())}
      ${auraRow(table, [id], menu)}
      ${chosenOf(table).copyRows?.([id], menu) ?? nothing}
      <button type="button" class="sh-row" role="menuitem" ?disabled=${off} title=${t('Лист персонажа остаётся')} @click=${() => {
        if (!sure) {
          asked = { id, menu };
          menu.redraw();
          return;
        }
        asked = null;
        menu.close();
        void store.removeTokens([id]).then((r) => {
          if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
        });
      }}>${icon('x')}${sure ? t('Точно убрать?') : t('Убрать со сцены')}</button>`;
  };
}
