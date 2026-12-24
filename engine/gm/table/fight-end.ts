// «Закончить бой» of the round bar: the counter back to the first round and the order of turns cleared, with an order or
// without one. «‹» does not take that back, only the GM's Ctrl+Z does (../undo.ts), so the button asks first, and names
// what still lasts with a term: conditions and effects, zones. They go only where the GM ticks them.

import { html, nothing } from 'lit-html';
import { conditionName } from '../../../shared/conditions.ts';
import type { Table } from '../../table/table.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { t } from '../../../shared/i18n.ts';
import { sendTurn } from './turn-queue.ts';

/** How many names a line of the popover gives before «и ещё …». */
const NAMED = 4;

/** What still lasts with a term, one line for each: «Отравлен: Гоблин». The same things the server takes off. */
export function lastingWithTerm(table: Table): { conditions: string[]; zones: string[] } {
  const { store } = table;
  const conditions: string[] = [];
  for (const c of store.chars()) {
    if (c.view === 'gm') for (const x of c.conditions ?? []) if (x.rounds !== null) conditions.push(`${conditionName(x.id)}: ${c.name}`);
  }
  for (const k of store.tokens()) {
    const name = store.nameOf(k.id);
    for (const x of k.conditions ?? []) if (x.rounds !== null) conditions.push(`${conditionName(x.id)}: ${name}`);
    for (const e of k.effects ?? []) if (e.ends !== null) conditions.push(`${e.name ?? t('Эффект')}: ${name}`);
  }
  const zones = store.objects().flatMap((o) => (o.view !== 'absent' && o.body.kind === 'zone' && o.traits?.lasting !== undefined ? [o.name] : []));
  return { conditions, zones };
}

const some = (names: readonly string[]): string =>
  names.slice(0, NAMED).join(', ') + (names.length > NAMED ? ` ${t`и ещё ${names.length - NAMED}`}` : '');

/** The button; nothing while there is nothing to end. */
export function endButton(table: Table): () => Tpl {
  const { store } = table;
  const pop = table.ctx.ui.shell.pop;
  const begun = (): boolean => (store.turn()?.round ?? 1) > 1 || store.turn()?.queue !== undefined;
  let conditions = false;
  let zones = false;
  let busy = false;
  let anchor: Element | null = null;

  const end = (): void => {
    if (busy) return;
    busy = true;
    pop.close();
    void sendTurn(table, { kind: 'end', ...(conditions ? { conditions } : {}), ...(zones ? { zones } : {}) }).finally(() => (busy = false));
  };
  const tick = (names: readonly string[], label: string, on: boolean, set: (v: boolean) => void) => (names.length === 0 ? nothing : html`<label class="gm-check">
    <input type="checkbox" .checked=${on} @change=${(e: Event) => {
      set((e.currentTarget as HTMLInputElement).checked);
      pop.refresh();
    }}><span>${label}<small>${some(names)}</small></span></label>`);
  const box = () => {
    const left = lastingWithTerm(table);
    const open = begun();
    const hint = !open ? (left.conditions.length + left.zones.length > 0 ? t('Бой уже окончен, но кое-что ещё длится.') : t('Со сроком ничего не осталось.'))
      : store.turn()?.queue ? t('Счётчик вернётся к первому раунду, порядок ходов сотрётся. Вернуть можно кнопкой «↶» или Ctrl+Z.')
        : t('Счётчик вернётся к первому раунду. Вернуть можно кнопкой «↶» или Ctrl+Z.');
    return html`<div class="gm-end"><h6>${t('ЗАКОНЧИТЬ БОЙ')}</h6>
      <p class="sh-pop-hint">${hint}</p>
      ${tick(left.conditions, t`Снять состояния и эффекты со сроком (${left.conditions.length})`, conditions, (v) => (conditions = v))}
      ${tick(left.zones, t`Убрать зоны со сроком (${left.zones.length})`, zones, (v) => (zones = v))}
      <button type="button" class="sh-btn pri gm-end-do" ?disabled=${store.phase() !== 'ready' || (!open && !conditions && !zones)} @click=${end}>${t('Закончить бой')}</button></div>`;
  };
  // what the box counts changes while it stands open
  store.on(['turn', 'tokens', 'chars', 'objects', 'phase'], () => {
    if (anchor !== null && pop.isOpen(anchor)) pop.refresh();
  });
  return () => {
    const left = lastingWithTerm(table);
    if (!begun() && left.conditions.length + left.zones.length === 0) return nothing;
    return html`<button type="button" class="sh-btn turn-end" title=${t('Закончить бой: счётчик раундов начнётся сначала, порядок ходов сотрётся. Сначала спросит')} ?disabled=${store.phase() !== 'ready'}
      @click=${(e: Event) => {
        const at = e.currentTarget as Element;
        if (pop.isOpen(at)) return pop.close();
        anchor = at;
        conditions = zones = false;
        pop.open(at, box, { label: t('Закончить бой'), width: 340 });
      }}>${t('Закончить бой')}</button>`;
  };
}
