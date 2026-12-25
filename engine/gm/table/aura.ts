// «Аура…» of a figurine's menu and of the group's: the circle that goes with it, how far from its middle, its colour and
// who sees it. A press on «Поставить» puts it on all the chosen in one step of Ctrl+Z; what is set opens as it is.

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, TokenAura } from '../../../shared/model.ts';
import { INKS } from '../../../shared/sketch.ts';
import { formatFeet } from '../../../shared/units.ts';
import { icon } from '../../shell/icons.ts';
import type { TableHost } from '../../table/host.ts';
import type { Table } from '../../table/table.ts';
import { t } from '../../../shared/i18n.ts';

/** The radii of the buttons, feet. */
const QUICK_FEET = [5, 10, 15, 30, 60] as const;
/** What a new aura begins with. */
const FIRST: TokenAura = { r: 10, color: INKS[1] };

/** Feet as typed, a tenth at most; undefined for anything else. */
export function readFeet(text: string): number | undefined {
  const n = Number(text.trim().replace(',', '.'));
  const [lo, hi] = LIMITS.auraFeet;
  return text.trim() !== '' && n >= lo && n <= hi ? Math.round(n * 10) / 10 : undefined;
}

/** The row of the menu; `ids`: whose aura it is. */
export function auraRow(table: Table<TableHost>, ids: readonly Id[], menu: { at: Element }): TemplateResult {
  return html`<button type="button" class="sh-row" role="menuitem" ?disabled=${table.store.phase() !== 'ready'}
    @click=${() => openAura(table, ids, menu.at)}>${icon('aura')}${ids.length > 1 ? t('Аура всем…') : t('Аура…')}</button>`;
}

function openAura(table: Table<TableHost>, ids: readonly Id[], at: Element): void {
  const { store } = table;
  const { pop } = table.ctx.ui.shell;
  const has = (): boolean => ids.some((id) => store.token(id)?.aura !== undefined);
  let draft: TokenAura = ids.map((id) => store.token(id)?.aura).find((a) => a !== undefined) ?? FIRST;
  let typed = String(draft.r);
  let bad = false;
  const change = (set: Partial<TokenAura>): void => {
    draft = { ...draft, ...set };
    pop.refresh();
  };
  const put = (aura: TokenAura | null): void => {
    store.asStep(() => {
      for (const id of ids) if (store.token(id) && (aura !== null || store.token(id)!.aura)) store.patchToken(id, { aura });
    });
    pop.close();
  };
  const set = (e: Event): void => {
    e.preventDefault();
    const r = readFeet(typed);
    if (r !== undefined) return put({ r, color: draft.color, ...(draft.gm ? { gm: true } : {}) });
    bad = true;
    pop.refresh();
  };
  const width = (text: string): void => {
    typed = text;
    bad = false;
    pop.refresh();
  };
  pop.open(at, () => {
    const r = readFeet(typed);
    return html`<form class="cond-pop gm-aura" @submit=${set}>
      <div class="cond-row"><span class="sp">${t('Радиус, фт')}</span>
        <span class="sh-seg" role="group" aria-label=${t('Радиус, фт')}>${QUICK_FEET.map((n) => html`<button type="button" aria-pressed=${String(r === n)} @click=${() => width(String(n))}>${n}</button>`)}</span>
        <input class="inp num cond-rounds" name="aura-r" inputmode="decimal" autocomplete="off" aria-label=${t('Радиус, фт')} aria-invalid=${String(bad)} .value=${typed}
          @input=${(e: Event) => width((e.currentTarget as HTMLInputElement).value)}></div>
      <p class="sh-pop-hint">${r === undefined ? t`От ${LIMITS.auraFeet[0]} до ${LIMITS.auraFeet[1]} футов` : t`${formatFeet(r)} от середины фигурки`}</p>
      <div class="cond-row"><span class="sp">${t('Цвет')}</span>
        <span class="gm-swatches" role="radiogroup" aria-label=${t('Цвет')}>${INKS.slice(0, 6).map((c) => html`<button type="button" class="gm-swatch" role="radio" style=${`--swatch:${c}`} aria-label=${c} title=${c}
          aria-checked=${String(draft.color === c)} @click=${() => change({ color: c })}></button>`)}</span>
        <input class="gm-aura-color" type="color" aria-label=${t('Свой цвет')} title=${t('Свой цвет')} .value=${draft.color} @change=${(e: Event) => change({ color: (e.currentTarget as HTMLInputElement).value })}></div>
      <div class="cond-row"><span class="sp">${t('Кто видит')}</span>
        <span class="sh-seg" role="group" aria-label=${t('Кто видит')}><button type="button" aria-pressed=${String(!draft.gm)} @click=${() => change({ gm: undefined })}>${t('Все')}</button><button
          type="button" aria-pressed=${String(draft.gm === true)} @click=${() => change({ gm: true })}>${t('Только я')}</button></span></div>
      <div class="cond-row"><button class="sh-btn" type="submit">${t('Поставить')}</button>
        ${has() ? html`<button class="sh-btn" type="button" @click=${() => put(null)}>${t('Убрать ауру')}</button>` : nothing}</div>
    </form>`;
  }, { label: t('Аура'), width: 360 });
}
