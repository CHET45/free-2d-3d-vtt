// Several figurines in the GM's hand at once, what is the same on the flat view and in 3D: which ones they are and the
// right click's menu that hides, shows, hurts, heals, puts a condition on, leads into the order of turns or takes off them all. The choice is this page's own: the table's
// selection stays one figurine (the panels), and the server hears the requests it always had, one per figurine. How they
// are picked and carried along is the view's (engine2d/gm/group.ts, engine/gm/group3d.ts).

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { icon } from '../../shell/icons.ts';
import type { TableHost } from '../../table/host.ts';
import type { Table, TableSlots } from '../../table/table.ts';
import { conditionHolder, openConditionPicker, type ConditionHolder } from '../../table/ui/conditions.ts';
import { errorText } from '../../table/ui/errors.ts';
import { changeHp, readAmount } from '../../table/ui/hp-pop.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { auraRow } from './aura.ts';
import { clearFallen, fallenLabel, fallenOf, fallenTitle } from './fallen.ts';
import { sendTurn } from './turn-queue.ts';
import { conditionName } from '../../../shared/conditions.ts';
import { LIMITS } from '../../../shared/limits.ts';
import { clamp } from '../../../shared/map-cells.ts';
import type { Id } from '../../../shared/model.ts';
import { t } from '../../../shared/i18n.ts';

/** The most figurines in one group: the server takes that many off at once, and answers so many moves without a wait. */
export const GROUP_MAX = LIMITS.removeIds;
/** Before the figurines (100) and the things: only a press with Shift is taken here. */
export const GROUP_ORDER = 110;
/** Over the selection's own Escape: the first press lets the group go and keeps the one chosen. */
export const GROUP_ESCAPE = 11;

/** A figurine with its place on the floor, metres (or on the screen, pixels). */
export interface Spot { id: Id; x: number; z: number }

/** The figurines whose middle lies in the frame between two corners, whichever way it was drawn. */
export function inFrame(all: readonly Spot[], a: readonly [number, number], b: readonly [number, number]): Id[] {
  const [x0, x1] = a[0] < b[0] ? [a[0], b[0]] : [b[0], a[0]];
  const [z0, z1] = a[1] < b[1] ? [a[1], b[1]] : [b[1], a[1]];
  return all.filter((t) => t.x >= x0 && t.x <= x1 && t.z >= z0 && t.z <= z1).map((t) => t.id);
}

/**
 * How far a group goes when it is moved by (dx, dz) on a map of `w` × `h` metres: the way is shortened for all alike at
 * the edge, so that nobody is pushed onto another.
 */
export function wayInside(group: readonly Spot[], dx: number, dz: number, w: number, h: number): [number, number] {
  const way = (d: number, at: (m: Spot) => number, side: number): number => {
    const lo = Math.max(...group.map((m) => Math.min(0, -at(m))));
    const hi = Math.min(...group.map((m) => Math.max(0, side - at(m))));
    return clamp(d, lo, hi);
  };
  return group.length === 0 ? [0, 0] : [way(dx, (m) => m.x, w), way(dz, (m) => m.z, h)];
}

export interface FigureGroup {
  ids(): Id[];
  has(id: Id): boolean;
  /** Two and more: one alone is only the selection. */
  many(): boolean;
  /** Takes figurines out or, when it is not of the group, adds it: Shift and a click. */
  toggle(id: Id): void;
  /** Adds the figurines a frame has taken. */
  add(ids: readonly Id[]): void;
  clear(): void;
  dispose(): void;
}

/** The figurines in the GM's hand as the sections of the console see them: the group, or the one selected. */
export interface Chosen {
  ids(): Id[];
  /** The group became another one; the selection has its own topic of the store. */
  onChange(fn: () => void): void;
  /** «Сохранить как заготовку…» of the group's menu, given by encounters.ts; without it the menu has no such row. */
  keep?: () => void;
  /** «Копировать» and «Вставить копию…» of the menus of one figurine and of the group, given by copy.ts. */
  copyRows?: (ids: Id[], menu: { close(): void }) => TemplateResult;
}
interface Hand extends Chosen { group: () => Id[]; changed: Array<() => void> }
const hands = new WeakMap<object, Hand>();

function handOf(table: Table<TableHost>): Hand {
  let hand = hands.get(table);
  if (!hand) {
    const made: Hand = {
      group: () => [], changed: [],
      ids() {
        const [list, sel] = [made.group(), table.store.selection()];
        return list.length > 0 ? list : sel === null ? [] : [sel];
      },
      onChange: (fn) => void made.changed.push(fn),
    };
    hands.set(table, hand = made);
  }
  return hand;
}
/** The same for every caller, whether the view has made its group already or not. */
export const chosenOf = (table: Table<TableHost>): Chosen => handOf(table);

/** `paint`: draw the rings of the group, an empty list for none. */
export function createFigureGroup(table: Table<TableHost>, paint: (ids: Id[]) => void): FigureGroup {
  const { store } = table;
  const hand = handOf(table);
  let group = new Set<Id>();
  /** The menu whose «Убрать всех» was pressed once; another menu asks anew. */
  let asked: object | null = null;

  function set(next: Iterable<Id>): void {
    const ids = [...new Set(next)];
    if (ids.length > GROUP_MAX) table.toast(t`Больше ${GROUP_MAX} фигурок сразу не взять`);
    group = new Set(ids.slice(0, GROUP_MAX));
    paint(group.size > 1 ? [...group] : []);
    for (const fn of hand.changed) fn();
  }
  hand.group = () => [...group];
  /** The group as Shift goes on with it: the figurine selected alone is its first. */
  const begun = (): Id[] => {
    const sel = store.selection();
    return group.size > 0 ? [...group] : sel === null ? [] : [sel];
  };
  function toggle(id: Id): void {
    const ids = begun();
    if (!ids.includes(id)) {
      set([...ids, id]);
      if (store.selection() === null) store.select(id);
      return;
    }
    const left = ids.filter((x) => x !== id);
    set(left);
    if (store.selection() === id) store.select(left[0] ?? null);
  }

  function vitals(n: number, act: 'dmg' | 'heal'): void {
    const done = new Set<string>();
    for (const id of group) {
      const t = store.token(id);
      if (!t) continue;
      // figurines without hit points of their own share their character's: it is hurt once
      const key = t.vitals ? id : `char ${t.char}`;
      if (done.has(key)) continue;
      done.add(key);
      changeHp(store, { char: t.char, token: id }, act, n);
    }
  }

  /** «Состояние всем…»: the picker for the whole group, over it what is on any of them, taken off all by a press. */
  function conditions(at: Element): void {
    const seen = new Set<string>();
    const each = [...group].flatMap((id): ConditionHolder[] => {
      const t = store.token(id);
      if (!t) return [];
      // as the hit points: figurines that share their character's sheet are one
      const key = t.vitals ? id : `char ${t.char}`;
      const h = seen.has(key) ? null : conditionHolder(table, { char: t.char, token: id });
      seen.add(key);
      return h === null ? [] : [h];
    });
    const has = (h: ConditionHolder, id: string): boolean => h.conditions().some((c) => c.id === id);
    const all: ConditionHolder = {
      // what everyone has: the rest is offered
      conditions: () => each[0]?.conditions().filter((c) => each.every((h) => has(h, c.id))) ?? [],
      setCondition(id, set) {
        let full = 0;
        store.asStep(() => {
          for (const h of each) {
            if (set === null) {
              if (has(h, id)) h.setCondition(id, null);
            } else if (has(h, id)) {
              // it keeps its level; a new duration starts for it as for the others
              if (set.rounds !== undefined) h.setCondition(id, { rounds: set.rounds });
            } else if (h.conditions().length >= LIMITS.conditions) full++;
            else h.setCondition(id, set);
          }
        });
        if (full > 0) table.toast(t`Состояний уже ${LIMITS.conditions}, больше не взять. Таких фигурок: ${full}`);
      },
    };
    openConditionPicker(table, at, all, () => {
      const on = [...new Set(each.flatMap((h) => h.conditions().map((c) => c.id)))];
      return on.length === 0 ? nothing : html`<div class="cond-list"><span class="sh-pop-hint">${t('Снять у всех')}</span>${on.map((id) => html`<button class="sh-chip sheet-cond-row" type="button"
        title=${t`Снять у всех: ${conditionName(id)}`} @click=${() => {
          all.setCondition(id, null);
          table.ctx.ui.shell.pop.refresh();
        }}>${conditionName(id)}${icon('x')}</button>`)}</div>`;
    });
  }

  function rows(menu: { at: Element; close(): void; redraw(): void }): TemplateResult {
    const off = store.phase() !== 'ready';
    const list = [...group].flatMap((id) => store.token(id) ?? []);
    const hurt = (act: 'dmg' | 'heal') => (e: Event): void => {
      const input = (e.currentTarget as HTMLElement).parentElement!.querySelector('input')!;
      const n = readAmount(input.value);
      if (n === undefined) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      store.asStep(() => vitals(n, act));
      menu.close();
    };
    const hide = (hidden: boolean, label: string): Tpl => (list.some((t) => t.hidden !== hidden)
      ? html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off} @click=${() => {
        store.asStep(() => {
          for (const t of list) if (t.hidden !== hidden) store.patchToken(t.id, { hidden });
        });
        menu.close();
      }}>${icon('eye')}${label}</button>` : nothing);
    const inTurn = store.turn()?.queue?.list ?? [];
    const waits = list.some((x) => {
      const slot = inTurn.find((s) => s.token === x.id);
      return slot === undefined || (slot.init === undefined && store.char(x.char)?.owner === null);
    });
    const fallen = fallenOf(table, list.map((x) => x.id));
    return html`${hide(true, t('Скрыть всех'))}${hide(false, t('Показать всех'))}
      <div class="hpop-row gm-group-hp"><input class="inp num hpop-in" type="number" min="0" inputmode="numeric" aria-label=${t('Сколько хитов каждому')} placeholder=${t('Число')}
          @input=${(e: Event) => (e.currentTarget as HTMLElement).removeAttribute('aria-invalid')}>
        <button class="sh-btn" type="button" ?disabled=${off} title=${t('Число снимается с каждого, сначала временные хиты')} @click=${hurt('dmg')}>${t('Урон всем')}</button>
        <button class="sh-btn" type="button" ?disabled=${off} @click=${hurt('heal')}>${t('Вылечить всех')}</button></div>
      <button type="button" class="sh-row" role="menuitem" ?disabled=${off} @click=${() => conditions(menu.at)}>${icon('figure')}${t('Состояние всем…')}</button>
      ${waits ? html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off}
        title=${t('Все выбранные встанут в порядок ходов, вашим, у кого числа ещё нет, стол бросит инициативу: 1к20 и инициатива из листа. Игроки бросают себе сами. Если порядка нет, он включится, и игроки это увидят, но не то, что в нём есть скрытые')} @click=${() => {
          menu.close();
          void sendTurn(table, { kind: 'join', tokens: list.map((x) => x.id), roll: true });
        }}>${icon('dice')}${t('В порядок ходов')}</button>` : nothing}
      ${auraRow(table, [...group], menu)}
      ${hand.copyRows?.([...group], menu) ?? nothing}
      ${hand.keep ? html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off} title=${t('Поставить их потом одним щелчком, здесь или на другой сцене')} @click=${() => {
        menu.close();
        hand.keep?.();
      }}>${icon('party')}${t('Сохранить как заготовку…')}</button>` : nothing}
      ${fallen.length > 0 ? html`<button type="button" class="sh-row" role="menuitem" ?disabled=${off} title=${fallenTitle()} @click=${() => {
        menu.close();
        void clearFallen(table, fallen);
      }}>${icon('x')}${fallenLabel(fallen.length)}</button>` : nothing}
      <button type="button" class="sh-row" role="menuitem" ?disabled=${off} title=${t('Листы персонажей остаются')} @click=${() => {
        if (asked !== menu) {
          asked = menu;
          menu.redraw();
          return;
        }
        asked = null;
        menu.close();
        void store.removeTokens(list.map((t) => t.id)).then((r) => {
          if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
        });
      }}>${icon('x')}${asked === menu ? t`Точно убрать ${list.length}?` : t('Убрать всех со сцены')}</button>`;
  }
  const single: TableSlots['figurineRows'] = table.slots.figurineRows;
  table.slots.figurineRows = (id, menu) => (group.size > 1 && group.has(id) ? rows(menu) : single?.(id, menu) ?? html``);
  table.slots.figurineMany = (id) => (group.size > 1 && group.has(id) ? t`Выбрано фигурок: ${group.size}` : null);

  const offs = [
    table.ctx.input.bindKey('Escape', () => {
      if (group.size < 2) return false;
      set([]);
      return true;
    }, GROUP_ESCAPE),
    // another figurine chosen, here or in a list of the console: the group is let go
    store.on('selection', () => {
      const sel = store.selection();
      if (group.size > 0 && (sel === null || !group.has(sel))) set([]);
    }),
    store.on('tokens', () => {
      const left = [...group].filter((id) => store.token(id));
      if (left.length !== group.size) set(left);
    }),
  ];
  return {
    ids: () => [...group],
    has: (id) => group.has(id),
    many: () => group.size > 1,
    toggle,
    add: (ids) => set([...begun(), ...ids]),
    clear() {
      if (group.size > 0) set([]);
    },
    dispose() {
      for (const off of offs.splice(0).reverse()) off();
      if (single) table.slots.figurineRows = single;
      delete table.slots.figurineMany;
      hand.group = () => [];
      paint([]);
    },
  };
}
