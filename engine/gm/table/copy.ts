// Copies of figurines: Ctrl+C keeps the chosen ones, Ctrl+V puts a copy of them under the mouse; the same in two rows of
// their menu, where a click tells the spot. A copy is a fresh figurine of its character, with the hit points of its sheet,
// a number of its own, the aura and the height of the one it was made of. It is put down as a prepared encounter is (encounters.ts), in
// one request, so one Ctrl+Z takes the whole of it back; it is hidden from the players when the one it was made of was.
// What is kept is this page's own and goes with it.

import { html, nothing } from 'lit-html';
import { kept as keptOf } from '../../../shared/encounter.ts';
import type { EncounterFigure } from '../../../shared/encounter.ts';
import type { Id, TokenAura } from '../../../shared/model.ts';
import { icon } from '../../shell/icons.ts';
import type { TableHost } from '../../table/host.ts';
import type { Table } from '../../table/table.ts';
import { touchPage } from '../touch-page.ts';
import { figures, leftOut, placeRequest, standing } from './encounters.ts';
import { chosenOf } from './figure-group.ts';
import { groupTitle, placeTokens, type PlaceRequest } from './place.ts';
import { t } from '../../../shared/i18n.ts';

const FIELDS = 'input, textarea, select, [contenteditable]';
const DIALOGS = '[data-modal], dialog[open], [aria-modal="true"]';

/** Ctrl+C and Ctrl+V of the page. In a field, in a window and with a text marked they stay the browser's own. */
export function bindCopyKeys(press: (paste: boolean) => boolean): () => void {
  const onChord = (e: KeyboardEvent): void => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.repeat) return;
    // the physical key: on a Russian layout `key` is «с» or «м»
    if (e.code !== 'KeyC' && e.code !== 'KeyV') return;
    const paste = e.code === 'KeyV';
    if ((e.target as Element | null)?.closest?.(FIELDS) || document.querySelector(DIALOGS)) return;
    if (!paste && String(window.getSelection?.() ?? '') !== '') return;
    if (press(paste)) e.preventDefault();
  };
  window.addEventListener('keydown', onChord, true);
  return () => window.removeEventListener('keydown', onChord, true);
}

/**
 * `under`: puts them down where the mouse is, false when it is not over the map; without it, and then, the place mode
 * asks for a click.
 */
export function mountCopies(table: Table<TableHost>, under?: (req: PlaceRequest) => boolean): () => void {
  const { store, ctx } = table;
  const chosen = chosenOf(table);
  let kept: Array<EncounterFigure & { hidden: boolean; aura?: TokenAura; height?: number }> = [];

  function copy(ids: readonly Id[]): boolean {
    if (ids.length === 0) return false;
    const list = keptOf(ids.flatMap((id) => store.token(id) ?? []), (id) => {
      const c = store.char(id);
      return c && { name: c.name, owner: c.owner, unique: c.view === 'gm' && c.unique };
    });
    if (list.length === 0) {
      table.toast(t('Копировать некого: персонажи игроков и призванные фигурки не копируются'));
      return true;
    }
    // told at once and not at the paste: a second figurine of a character that is not a template never stands
    if (list.every(({ figure }) => standing(store, figure.char) === 'there')) {
      const names = list.map(({ figure }) => store.char(figure.char)?.name ?? '').join(', ');
      table.toast(t`${names}: второй такой фигурки не бывает. Чтобы ставить копии, отметьте в листе «Шаблон»`);
      return true;
    }
    kept = list.map(({ from, figure }) => ({ ...figure, hidden: from.hidden, ...(from.aura ? { aura: from.aura } : {}), ...(from.height ? { height: from.height } : {}) }));
    const left = ids.length - kept.length;
    const done = touchPage()
      ? t`Скопировано: ${figures(kept.length)}. Ставит копию строка «Вставить копию…» в меню фигурки`
      : t`Скопировано: ${figures(kept.length)}. Ctrl+V поставит копию под мышью`;
    ctx.ui.flashHint(`${done}${left > 0 ? `. ${t`Без персонажей игроков, призванных и повторов: ${left}`}` : ''}`);
    return true;
  }
  function paste(here: boolean): boolean {
    if (kept.length === 0) return false;
    const name = store.char(kept[0].char)?.name ?? '';
    const same = kept.every((f) => f.char === kept[0].char);
    const req = placeRequest(table, {
      name: same ? groupTitle(name, kept.length) : figures(kept.length), figures: kept, told: (n) => t`Копий на сцене: ${n}.`,
    });
    if (req === null) table.toast(t`Ставить некого. ${leftOut(store, kept.map((f) => f.char))}`);
    else if (!here || under?.(req) !== true) placeTokens(table, req);
    return true;
  }

  chosen.copyRows = (ids, menu) => {
    const off = store.phase() !== 'ready';
    const row = (label: string, title: string, run: () => void) => html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off} title=${title} @click=${() => {
      menu.close();
      run();
    }}>${icon('copy')}${label}</button>`;
    return html`${row(t('Копировать'), t('Ctrl+C. Хиты у копии из листа, номер свой'), () => copy(ids))}
      ${kept.length > 0 ? row(t('Вставить копию…'), t('Ctrl+V ставит сразу под мышью, отсюда место покажет щелчок'), () => paste(false)) : nothing}`;
  };
  const off = bindCopyKeys((v) => {
    if (store.phase() !== 'ready' || ctx.input.dragging()) return false;
    // the map being set up covers the figurines
    if (ctx.input.mode()?.startsWith('map-') === true) return false;
    return v ? paste(true) : copy(chosen.ids());
  });
  return () => {
    off();
    delete chosen.copyRows;
  };
}
