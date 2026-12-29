// «Показать игрокам, что пал»: the table keeps back how wounded an opponent is (`Policy.showWounds`, off at first), so one at
// zero hit points stands before the players as if alive and the turn stops at it. Once damage has felled such a one, from
// whichever window it was dealt, a label over the bottom panel names it and one press tells of its fall alone, no number
// and no wound (`Token.toldDown`). The same row is in the menu of the figurine, there and back.

import { html, nothing, render } from 'lit-html';
import type { Id } from '../../../shared/model.ts';
import { fallenHere } from '../../table/state/turn.ts';
import type { Table } from '../../table/table.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { icon } from '../../shell/icons.ts';
import { t } from '../../../shared/i18n.ts';

/** How many names the label gives before «и ещё …». */
const NAMED = 3;

/** An opponent that lies there, of whose hit points the players are told nothing: neither by the setting of the table nor at this one. */
function kept({ store }: Pick<Table, 'store'>, id: Id): boolean {
  const c = store.charOf(id);
  return c !== undefined && c.kind === 'npc' && c.owner === null && fallenHere(store, id) && !store.campaign().policy.showWounds && !store.hpShown(id);
}

/** Of those, one that stands on the scene before the players and of whose fall they are not told. */
const untold = (table: Pick<Table, 'store'>, id: Id): boolean => {
  const tok = table.store.token(id);
  return tok !== undefined && !tok.hidden && !tok.toldDown && kept(table, id);
};

/** The row of the figurine's menu; nothing where the players know, or there is nothing to know. */
export function fallRow(table: Table, id: Id, off: boolean, close: () => void): Tpl {
  if (!kept(table, id)) return nothing;
  const told = table.store.token(id)?.toldDown === true;
  return html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off} title=${t('Фигурка ляжет на экранах игроков, порядок ходов её пропустит. Хитов они не увидят')} @click=${() => {
    table.store.patchToken(id, { toldDown: !told });
    close();
  }}>${icon('eye')}${told ? t('Не показывать игрокам, что пал') : t('Показать игрокам, что пал')}</button>`;
}

/** The label over the bottom panel. */
export function mountFallTold(table: Table): void {
  const { store } = table;
  const box = document.createElement('div');
  box.className = 'roll-toasts sh-pass fall-told';
  box.setAttribute('aria-live', 'polite');
  table.ctx.ui.shell.hud.above.append(box);
  /** Who lay when this page last looked: a scene that opens with the dead raises no label. */
  let lay: Set<Id> | null = null;
  /** Where that was. A link that comes back to the same world tells of who fell meanwhile. */
  let world: string | null = null;
  let waits: Id[] = [];
  /** Whom this page had on the scene before the change. */
  let seen = new Set<Id>();

  const tell = (): void => {
    const ids = waits.filter((id) => untold(table, id));
    waits = [];
    // one press, one step of Ctrl+Z
    store.asStep(() => { for (const id of ids) store.patchToken(id, { toldDown: true }); });
    draw();
  };
  function draw(): void {
    const names = waits.map((id) => store.nameOf(id) || t('Без имени'));
    const said = names.slice(0, NAMED).join(', ') + (names.length > NAMED ? ` ${t`и ещё ${names.length - NAMED}`}` : '');
    render(names.length === 0 ? nothing : html`<div class="roll-toast roll-toast-next"><span>${t`Хитов не осталось: ${said}. Игроки об этом не знают`}</span>
      <button type="button" class="sh-btn fall-tell" ?disabled=${store.phase() !== 'ready'} title=${t('Фигурка ляжет на экранах игроков, порядок ходов её пропустит. Хитов они не увидят')}
        @click=${tell}>${names.length === 1 ? t('Показать игрокам, что пал') : t('Показать игрокам, кто пал')}</button>
      <button type="button" class="icon-btn small roll-toast-close" title=${t('Закрыть')} aria-label=${t('Закрыть')} @click=${() => {
        waits = [];
        draw();
      }}>×</button></div>`, box);
  }
  store.on(['tokens', 'chars', 'campaign', 'phase'], () => {
    if (store.phase() !== 'ready' && lay === null) return;
    const now = new Set(store.tokens().filter((x) => fallenHere(store, x.id)).map((x) => x.id));
    // in another scene, or in this one begun anew, who lies did not fall before this page
    const before = store.world() === world ? lay : null;
    world = store.world();
    lay = now;
    // a fallen one that was brought in just now did not fall here
    if (before !== null) waits.push(...[...now].filter((id) => !before.has(id) && seen.has(id) && untold(table, id) && !waits.includes(id)));
    seen = new Set(store.tokens().map((x) => x.id));
    waits = waits.filter((id) => untold(table, id));
    draw();
  });
}
