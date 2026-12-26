// «Высота…» of a figurine's menu on a flat map, seen flat or raised, the GM's and a player's for his own: how many feet it
// stands over its floor (flying, on a balcony). The disc then carries «↑30» (engine2d/tokens/draw.ts), in the 3D view the
// figurine itself stands that high with the same mark (tokens/view.ts, plates.ts), and the ruler and the range of abilities
// count it. Who may move the figurine may set it; the server holds the same rule (shared/permissions.ts mayPatchToken).

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { typeInto } from '../shell/focus.ts';
import { icon } from '../shell/icons.ts';
import type { TableHost } from './host.ts';
import type { Table, TableSlots } from './table.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { Id } from '../../shared/model.ts';
import { formatFeet } from '../../shared/units.ts';
import { t } from '../../shared/i18n.ts';

/** The heights of the buttons, feet. */
const QUICK_FEET = [0, 10, 20, 30, 60] as const;

/** Whole feet as typed, within LIMITS.heightFeet; undefined for anything else. */
export function readHeight(text: string): number | undefined {
  const s = text.trim();
  const n = Number(s);
  const [lo, hi] = LIMITS.heightFeet;
  return s !== '' && Number.isInteger(n) && n >= lo && n <= hi ? n : undefined;
}

/** The row «Высота…» in the menu of every figurine this page may move; returns the removal. */
export function mountHeight(table: Table<TableHost>): () => void {
  const rest: TableSlots['figurineRows'] = table.slots.figurineRows;
  table.slots.figurineRows = (id, menu) => html`${heightRow(table, id, menu)}${rest?.(id, menu) ?? nothing}`;
  return () => {
    if (rest) table.slots.figurineRows = rest;
    else delete table.slots.figurineRows;
  };
}

function heightRow(table: Table<TableHost>, id: Id, menu: { at: Element }): TemplateResult | typeof nothing {
  const { store } = table;
  if (!store.token(id) || !store.canAct(id)) return nothing;
  return html`<button type="button" class="sh-row" role="menuitem" ?disabled=${store.phase() !== 'ready'}
    @click=${() => openHeight(table, id, menu.at)}>${icon('height')}${t('Высота…')}</button>`;
}

function openHeight(table: Table<TableHost>, id: Id, at: Element): void {
  const { store } = table;
  const { pop } = table.ctx.ui.shell;
  let typed = String(store.token(id)?.height ?? 0);
  let bad = false;
  let field: HTMLInputElement | undefined = undefined as HTMLInputElement | undefined;
  const put = (e: Event): void => {
    e.preventDefault();
    const n = readHeight(typed);
    if (n === undefined) {
      bad = true;
      pop.refresh();
      return;
    }
    // the pause may have come, or the figurine gone, while the window was open
    if (store.token(id) && store.canAct(id) && n !== (store.token(id)?.height ?? 0)) store.patchToken(id, { height: n });
    pop.close();
  };
  const type = (text: string): void => {
    typed = text;
    bad = false;
    pop.refresh();
  };
  pop.open(at, () => {
    const n = readHeight(typed);
    const hint = n === undefined ? t`Целое число футов от ${LIMITS.heightFeet[0]} до ${LIMITS.heightFeet[1]}` : n === 0 ? t('На полу') : t`${formatFeet(n)} над полом`;
    return html`<form class="cond-pop" @submit=${put}>
      <div class="cond-row"><span class="sp">${t('Высота, фт')}</span>
        <span class="sh-seg" role="group" aria-label=${t('Высота, фт')}>${QUICK_FEET.map((f) => html`<button type="button" aria-pressed=${String(n === f)} @click=${() => type(String(f))}>${f}</button>`)}</span>
        <input class="inp num cond-rounds" name="height" inputmode="numeric" autocomplete="off" aria-label=${t('Высота, фт')} aria-invalid=${String(bad)} .value=${typed}
          ${ref((el) => { field = el as HTMLInputElement | undefined; })} @input=${(e: Event) => type((e.currentTarget as HTMLInputElement).value)}></div>
      <p class="sh-pop-hint">${hint}</p>
      <div class="cond-row"><button class="sh-btn" type="submit">${t('Готово')}</button></div>
    </form>`;
  }, { label: t('Высота'), width: 360 });
  if (field) typeInto(field);
}
