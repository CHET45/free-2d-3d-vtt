// The GM's order of turns: the switch «Порядок ходов» of «Инструменты» (off by default: the table keeps rounds alone), the
// list behind «Список» of the round bar, where he adds and takes out figurines, writes their initiative, rolls it for
// those without a number and gives the turn to anyone, and a row of the figurine's menu.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id } from '../../../shared/model.ts';
import type { TurnOp } from '../../../shared/protocol.ts';
import { icon } from '../../shell/icons.ts';
import type { Table } from '../../table/table.ts';
import { fallenHere, foeDown } from '../../table/state/turn.ts';
import { avatar } from '../../table/ui/parts.ts';
import { errorText } from '../../table/ui/errors.ts';
import { field } from '../../table/ui/field.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { clearFallen, fallenLabel, fallenOf, fallenTitle } from './fallen.ts';
import { decimal, t } from '../../../shared/i18n.ts';

/** «14», «14,5», «-1»; an empty field takes the number away. */
function initiative(raw: string): number | null | undefined {
  const s = raw.trim().replace(',', '.').replace(/[\u2212\u2013]/u, '-');
  if (s === '') return null;
  if (!/^-?\d{1,3}(\.\d{1,2})?$/.test(s)) return undefined;
  const n = Number(s);
  return n < LIMITS.initiative[0] || n > LIMITS.initiative[1] ? undefined : n;
}

const written = (n: number | null): string => (n === null ? '' : decimal(n));

export async function sendTurn(table: Table, op: TurnOp): Promise<void> {
  const r = await table.store.turnSet(op);
  if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
}

/** The figurines the GM has not hidden that are not in the order, and how many hidden ones there are: those come in by the GM's hand alone. */
function outside(table: Table): { shown: Id[]; hidden: number } {
  const { store } = table;
  const inside = new Set((store.turn()?.queue?.list ?? []).map((s) => s.token));
  const others = store.tokens().filter((x) => !inside.has(x.id));
  return { shown: others.filter((x) => !x.hidden).map((x) => x.id), hidden: others.filter((x) => x.hidden).length };
}

/** One of the GM's own with nothing to fight with: no attack, no ability, no weapon among the things. */
function peaceful({ store }: Table, id: Id): boolean {
  const c = store.charOf(id);
  return c !== undefined && c.view !== 'card' && c.kind !== 'pc' && c.owner === null && !c.attacks?.length && c.abilities.length === 0
    && !c.records?.inventory.items.some((x) => x.attack);
}

/**
 * Whom the one button before the first turn brings in: neither the hidden nor a fallen foe; a player's character that lies there has its death saves to roll.
 * The peaceful stay out while somebody else of the GM's can fight; where nobody can, the GM has written no attacks, and all come. Nobody once the fight goes.
 */
function joiners(table: Table): { come: Id[]; stay: Id[] } {
  const { store } = table;
  const queue = store.turn()?.queue;
  if (!queue || queue.at !== null || queue.spent) return { come: [], stay: [] };
  const all = outside(table).shown.filter((id) => !foeDown(store, id));
  const stay = all.filter((id) => peaceful(table, id));
  const foe = (id: Id): boolean => {
    const c = store.charOf(id);
    return c !== undefined && c.kind !== 'pc' && c.owner === null && !peaceful(table, id);
  };
  const fights = all.some(foe) || queue.list.some((s) => foe(s.token));
  return fights ? { come: all.filter((id) => !stay.includes(id)), stay } : { come: all, stay: [] };
}

/** How many names a line gives before «и ещё …». */
const NAMED = 4;
const peaceNote = ({ store }: Table, ids: readonly Id[]): string => {
  const names = ids.slice(0, NAMED).map((id) => store.nameOf(id)).join(', ');
  return t`Без атак и способностей, поэтому не встанут: ${names}${ids.length > NAMED ? ` ${t`и ещё ${ids.length - NAMED}`}` : ''}. Нужны в бою — добавьте в «Списке» или из меню фигурки`;
};

/** Before the first turn: one button for everyone the GM has not hidden, seen by the players now or not, with the initiative of those without a player. The fallen foes stay out. */
export function joinOffer(table: Table, cls: string): Tpl {
  const { store } = table;
  const { come: tokens, stay } = joiners(table);
  if (tokens.length === 0) return nothing;
  const { hidden } = outside(table);
  const title = [ t`В порядок ходов встанут все фигурки сцены, кроме скрытых и павших противников, их ${tokens.length}: и те, кого игроки сейчас не видят в темноте или за стеной. На полоске игроков таких не будет. Инициативу стол бросит всем, у кого нет игрока`,
    ...(stay.length > 0 ? [peaceNote(table, stay)] : []), ...(hidden > 0 ? [hiddenNote(hidden)] : [])].join('. ');
  return html`<button type="button" class=${`${cls} turn-join`} ?disabled=${store.phase() !== 'ready'} title=${title}
    @click=${() => void sendTurn(table, { kind: 'join', tokens, roll: true })}>${t('Добавить нескрытых и бросить инициативу')}</button>`;
}

/**
 * Before the first turn, beside «Начать»: the initiative of those who have none. It waits for the button above, which rolls
 * for the opponents, unless the GM fills the list by hand. «Начать» works without it.
 */
export function rollOffer(table: Table, cls: string): Tpl {
  const { store } = table;
  const queue = store.turn()?.queue;
  if (!queue || queue.at !== null || queue.spent) return nothing;
  const without = queue.list.filter((s) => s.init === undefined);
  if (without.length === 0) return nothing;
  if (joiners(table).come.length > 0 && queue.list.every((s) => (store.charOf(s.token)?.owner ?? null) !== null)) return nothing;
  return html`<button type="button" class=${`${cls} turn-rest`} ?disabled=${store.phase() !== 'ready'}
    title=${t`1к20 и инициатива из листа: ${without.map((s) => store.nameOf(s.token)).join(', ')}. Без числа они пойдут последними, начать можно и так`}
    @click=${() => void sendTurn(table, { kind: 'roll' })}>${t`Бросить за остальных (${without.length})`}</button>`;
}

/** The fight goes on, and these figurines of players stand on the scene out of the order: they came later. */
function latecomers(table: Table): Id[] {
  const { store } = table;
  const queue = store.turn()?.queue;
  if (!queue || (queue.at === null && !queue.spent)) return [];
  return outside(table).shown.filter((id) => (store.charOf(id)?.owner ?? null) !== null && !fallenHere(store, id));
}

/** One button for them; nobody is added by himself. */
export function lateOffer(table: Table, cls: string): Tpl {
  const { store } = table;
  const tokens = latecomers(table);
  if (tokens.length === 0) return nothing;
  const names = tokens.map((id) => store.nameOf(id));
  return html`<button type="button" class=${`${cls} turn-late`} ?disabled=${store.phase() !== 'ready'}
    title=${t`Пришли посреди боя, в порядке ходов их нет: ${names.join(', ')}. Инициативу игрок бросит сам`}
    @click=${() => void sendTurn(table, { kind: 'join', tokens, roll: true })}><span>${names.length === 1 ? t`Добавить: ${names[0]}` : t`Добавить пришедших (${names.length})`}</span></button>`;
}

const hiddenNote = (n: number): string => t`Скрытых фигурок не в списке: ${n}. Сами они не встанут: добавьте их из меню фигурки`;

/** The list behind «Список», as the shell's popover shows it. */
function queueBox(table: Table): Tpl {
  const { store } = table;
  const queue = store.turn()?.queue;
  if (!queue) return html`<p class="sh-pop-hint">${t('Порядок ходов выключен.')}</p>`;
  const off = store.phase() !== 'ready';
  const send = (op: TurnOp) => () => void sendTurn(table, op);
  const inList = (id: Id): boolean => queue.list.some((s) => s.token === id);
  const selected = store.selection();
  const late = latecomers(table);
  const { shown: seen, hidden } = outside(table);
  const shown = seen.filter((id) => !foeDown(store, id));
  const fallen = fallenOf(table, queue.list.map((s) => s.token));
  const { stay } = joiners(table);
  return html`<div class="gm-queue"><h6>${t('ПОРЯДОК ХОДОВ')}</h6>
    ${queue.list.length === 0 ? html`<p class="sh-pop-hint">${t('Пока никого. Добавьте фигурки кнопками ниже или из меню фигурки.')}</p>` : html`<div class="gm-queue-list">${repeat(queue.list, (s) => s.token, (s) => {
      const c = store.charOf(s.token);
      const name = store.nameOf(s.token);
      const tok = store.token(s.token);
      const hp = tok ? store.hpOf({ char: tok.char, token: tok.id }) : null;
      const now = s.token === queue.at;
      return html`<div class=${`gm-queue-row${now ? ' at' : ''}${fallenHere(store, s.token) ? ' down' : ''}`}>${c ? avatar(c, 26, table.assetUrl) : nothing}
        <span class="gm-queue-name" title=${name}>${name}${hp || tok?.hidden ? html`<small>${hp ? html`<span class="gm-queue-hp" aria-label=${t('Хиты')}>${hp.hp}/${hp.hpMax}${hp.hpTemp > 0 ? ` +${hp.hpTemp}` : ''}</span>` : nothing}${hp && tok?.hidden ? ' · ' : nothing}${tok?.hidden ? t('скрыта') : nothing}</small>` : nothing}</span>
        <input class="inp" type="text" inputmode="decimal" size="4" placeholder="—" aria-label=${t`Инициатива: ${name}`} ?disabled=${off}
          ${field<number | null>({ value: s.init ?? null, format: written, parse: initiative, commit: (init) => void sendTurn(table, { kind: 'init', token: s.token, init }) })}>
        <button type="button" class="sh-btn" aria-pressed=${String(now)} ?disabled=${off || now} title=${t('Отдать ход этой фигурке')} @click=${send({ kind: 'at', token: s.token })}>${now ? t('Ходит') : t('Ход')}</button>
        <button type="button" class="sh-ib" ?disabled=${off} title=${t('Убрать из порядка ходов')} aria-label=${t`Убрать из порядка: ${name}`} @click=${send({ kind: 'leave', token: s.token })}>${icon('x')}</button></div>`;
    })}</div>
    <p class="sh-pop-hint">${t('Больше число — раньше ход. Ничью решает дробь: 14,5 ходит раньше 14. Бросок инициативы из листа попадает сюда сам.')}</p>`}
    ${stay.length > 0 ? html`<p class="sh-pop-hint gm-queue-peace">${peaceNote(table, stay)}</p>` : nothing}
    ${hidden > 0 ? html`<p class="sh-pop-hint gm-queue-hidden">${hiddenNote(hidden)}</p>` : nothing}
    <div class="gm-queue-acts">
      ${joinOffer(table, 'sh-btn pri')}${lateOffer(table, 'sh-btn pri')}
      ${queue.list.some((s) => s.init === undefined) ? html`<button type="button" class="sh-btn" ?disabled=${off} title=${t('1к20 и инициатива из листа — каждому, у кого ещё нет числа')} @click=${send({ kind: 'roll' })}>${t('Бросить за остальных')}</button>` : nothing}
      ${selected !== null && !inList(selected) && !late.includes(selected) ? html`<button type="button" class="sh-btn" ?disabled=${off} @click=${send({ kind: 'join', tokens: [selected] })}>${t`Добавить: ${store.nameOf(selected)}`}</button>` : nothing}
      ${shown.length > 0 ? html`<button type="button" class="sh-btn" ?disabled=${off} @click=${send({ kind: 'join', tokens: shown })}>${t`Добавить всех нескрытых (${shown.length})`}</button>` : nothing}
      ${fallen.length > 0 ? html`<button type="button" class="sh-btn" ?disabled=${off} title=${fallenTitle()} @click=${() => void clearFallen(table, fallen)}>${fallenLabel(fallen.length)}</button>` : nothing}
      <button type="button" class="sh-btn" ?disabled=${off} title=${t('Не дожидаясь конца списка')} @click=${send({ kind: 'next', round: store.turn()?.round ?? 1 })}>${t('Следующий раунд')}</button>
    </div></div>`;
}

/** «Список» of the round bar. */
export function queueButton(table: Table): Tpl {
  const pop = table.ctx.ui.shell.pop;
  return html`<button type="button" class="sh-btn turn-edit" title=${t('Кто за кем ходит: добавить, убрать, вписать инициативу')} @click=${(e: Event) => {
    const at = e.currentTarget as Element;
    if (pop.isOpen(at)) pop.close();
    else pop.open(at, () => queueBox(table) as ReturnType<typeof html>, { label: t('Порядок ходов'), width: 380 });
  }}>${t('Список')}</button>`;
}

/** The row of the figurine's menu; nothing while there is no order of turns. */
export function queueRow(table: Table, id: Id, close: () => void): Tpl {
  const queue = table.store.turn()?.queue;
  if (!queue) return nothing;
  const inside = queue.list.some((s) => s.token === id);
  return html`<button type="button" class="sh-row" role="menuitem" ?disabled=${table.store.phase() !== 'ready'} @click=${() => {
    close();
    void sendTurn(table, inside ? { kind: 'leave', token: id } : { kind: 'join', tokens: [id] });
  }}>${icon('figure')}${inside ? t('Убрать из порядка ходов') : t('Добавить в порядок ходов')}</button>`;
}

export function mountTurnQueue(table: Table): () => void {
  const { store } = table;
  const on = (): boolean => store.turn()?.queue !== undefined;
  const offs = [
    table.hudButtons.addTool({
      id: 'turn-queue', label: t('Порядок ходов'), icon: 'figure', setting: true, active: on,
      toggle: () => void sendTurn(table, { kind: 'queue', on: !on() }),
    }),
    // the list open over the page follows the table; `refresh` of the buttons draws only a popover of their own
    store.on(['turn', 'tokens', 'chars', 'selection', 'phase'], () => {
      table.hudButtons.refresh();
      if (table.ctx.ui.hud.querySelector('.gm-queue')) table.ctx.ui.shell.pop.refresh();
    }),
  ];
  return () => {
    for (const off of offs) off();
  };
}
