// A make on a page (shared/objects/traits/jjk/construct.ts): the list a cast of an ability whose `does` is
// `make` from a list opens before its aim — for «Созидание» its catalog with the price and the check of each thing, the
// ones the caster cannot pay for greyed, «Реакцией» and «Без броска»; for a make without `pay` («Достать из списка») only
// the items, no price — «Ничего» to cancel, then the request that brings the thing out at the aimed point or into the
// hand (the server rolls the check), and the block of the object card with which the maker's player handles his thing:
// into the hand, put down elsewhere, dismissed. A make from the stash is stash.ts. Public code: the GM keeps every
// object through his own card.

import './made.css';
import { html, nothing, render } from 'lit-html';
import type { Counter, Id } from '../../../../../shared/model.ts';
import { energyCounter } from '../../../../../shared/cursed-energy.ts';
import { counterTitle, noCounterText, spentCounter } from '../../../../../shared/spend.ts';
import { CONSTRUCT_ABILITY, CONSTRUCT_LIST, makeOf, REACTION_EXTRA } from '../../../../../shared/objects/traits/jjk/construct.ts';
import type { CatalogItem, MakeDoes } from '../../../../../shared/objects/traits/jjk/construct.ts';
import type { AimData } from '../../../../../shared/protocol.ts';
import type { CastPrelude } from '../../../table.ts';
import type { TableHost } from '../../../host.ts';
import type { Table } from '../../../table.ts';
import { errorText } from '../../../ui/errors.ts';
import type { Tpl } from '../../../ui/view.ts';
import { controlBlock } from '../../control.ts';
import { PLAYER_HAND_MODE } from '../../hand.ts';
import { createThingAsks } from './ask-thing.ts';
import { t } from '../../../../../shared/i18n.ts';

const NOTHING = t('Ничего');

const price = (n: number) => t`${n} ПЭ`;

export interface MadeLayer {
  /** The block of the object card for `id`: what this player may do with it (control.ts); nothing when nothing. */
  cardBlock(id: Id): Tpl;
  /** The picker as it stands, for scripts: null while closed. */
  picking(): { caster: Id; items: number } | null;
  dispose(): void;
}

/** `layer` is only asked to drop its selection; the workshop, which has no object layer, hands a stand-in. */
export function attachMade<C extends TableHost>(table: Table<C>, layer: { select(id: Id | null): void }): MadeLayer {
  const { store, ctx } = table;
  const things = createThingAsks(table);
  const host = document.createElement('div');
  host.className = 'made-host';
  ctx.ui.shell.hud.above.appendChild(host);

  interface Picking {
    caster: Id; char: Id; title: string; does: MakeDoes; items: CatalogItem[]; reaction: boolean; noCheck: boolean;
    done: (item: CatalogItem | null) => void;
  }
  /** The counter a paid make takes from ('' : the pool of cursed energy), and how its price reads: «3 ПЭ» or «3 Заряды». */
  const payer = (p: Picking, counters: readonly Counter[]): { counter: Counter | null; unit: (n: number) => string } | null => {
    const pay = p.does.pay;
    if (pay === undefined) return null;
    const energy = energyCounter(counters);
    const counter = spentCounter(pay.counter, counters) ?? null;
    return { counter, unit: counter === null || counter === energy ? price : (n) => `${n} ${counter.name}` };
  };
  let picking: Picking | null = null;
  let dead = false;

  const close = (item: CatalogItem | null) => {
    const p = picking;
    if (p === null) return;
    picking = null;
    paint();
    p.done(item);
  };

  const onKey = (e: KeyboardEvent) => {
    if (picking !== null && e.key === 'Escape') {
      e.preventDefault();
      close(null);
    }
  };
  document.addEventListener('keydown', onKey);

  const pickerTpl = (p: Picking): Tpl => {
    const counters = store.countersOf({ char: p.char, token: p.caster });
    const paid = payer(p, counters);
    const check = p.does.check === true;
    const groups: Array<{ group: string; items: CatalogItem[] }> = [];
    for (const it of p.items) {
      const last = groups[groups.length - 1];
      if (last !== undefined && last.group === it.group) last.items.push(it);
      else groups.push({ group: it.group, items: [it] });
    }
    const row = (it: CatalogItem) => {
      const cost = paid === null ? 0 : it.price + (p.does.pay?.extra ?? 0) + (p.reaction ? REACTION_EXTRA : 0);
      const why = paid === null ? ''
        : paid.counter === null ? t('на листе нет счётчика, с которого платить')
        : cost > paid.counter.cur ? t`не хватает: нужно ${paid.unit(cost)}, есть ${paid.counter.cur}` : '';
      const big = paid !== null && it.extra > 0 ? ` · ${it.size}, +${it.extra}` : '';
      const dc = !check || it.dc === null ? '' : p.noCheck ? t('без броска') : t`Сл ${it.dc}`;
      const tail = [paid === null ? '' : `${paid.unit(cost)}${big}`, dc].filter((x) => x !== '').join(' · ');
      return html`<button class="made-item" type="button" ?disabled=${why !== ''} title=${why || it.note}
        data-item=${it.id} @click=${() => close(it)}>
        <span class="made-item-head"><b class="made-item-name">${it.name}</b>${tail === '' ? nothing : html`<span class="made-item-cost">${tail}</span>`}</span>
        <span class="made-item-note">${it.note}</span>
      </button>`;
    };
    const pool = paid?.counter ?? null;
    const names = counterTitle(p.does.pay?.counter ?? '', counters);
    return html`<section class="panel made-picker" role="dialog" aria-label=${t`${p.title}: что достать`}>
      <div class="made-head">
        <b class="made-title">${p.title}</b>
        <button class="icon-btn small" type="button" aria-label=${t('Закрыть')} title=${t('Закрыть')} @click=${() => close(null)}>×</button>
      </div>
      ${paid === null ? nothing : html`<p class="made-line">
        ${pool === null ? noCounterText(names) : `${paid.unit(0).replace(/^0 /, '')} ${pool.max === null ? pool.cur : `${pool.cur}/${pool.max}`}`}
      </p>
      <label class="made-reaction"><input type="checkbox" .checked=${p.reaction}
        @change=${(e: Event) => { p.reaction = (e.target as HTMLInputElement).checked; paint(); }}> ${t`Реакцией (+${paid.unit(REACTION_EXTRA)})`}</label>`}
      ${!check ? nothing : html`<label class="made-reaction" title=${t('Работа с источниками, от 30 минут до нескольких часов: без проверки и без дефектов')}><input type="checkbox" .checked=${p.noCheck}
        @change=${(e: Event) => { p.noCheck = (e.target as HTMLInputElement).checked; paint(); }}> ${t('Без броска: время и источники')}</label>`}
      <div class="made-list">
        ${p.items.length === 0 ? html`<p class="made-line">${paid === null ? t('В списке пока ничего нет.') : t('В каталоге пока ничего нет.')}</p>` : nothing}
        ${groups.map((g) => html`<div class="made-group"><span class="made-group-name">${t(g.group)}</span>${g.items.map(row)}</div>`)}
      </div>
      <button class="btn made-nothing" type="button" @click=${() => close(null)}>${NOTHING}</button>
    </section>`;
  };

  function paint(): void {
    if (dead) return;
    render(picking === null ? nothing : pickerTpl(picking), host);
  }
  const offStore = store.on(['objects', 'chars', 'tokens'], () => {
    if (picking !== null) paint();
  });

  /** One more with every other player: a list still on its way to the one before opens for nobody. */
  let seat = 0;
  const offMe = store.on('me', () => {
    seat++;
    close(null);
  });

  async function catalog(list: string): Promise<CatalogItem[] | null> {
    const res = await store.wire.request<{ items: CatalogItem[] }>('construct:list', list === CONSTRUCT_LIST ? {} : { list });
    if (!res.ok) {
      table.toast(errorText(res));
      return null;
    }
    return res.items;
  }

  const next = table.slots.castPrelude;
  /**
   * A cast that makes a thing of a list asks for it first; the step brings it out at the aimed point (into the hand
   * without one) before the cast plays there. «Созидание» of a file without `does` keeps its own request `construct`.
   */
  const prelude: CastPrelude = (token, ability) => {
    const ab = store.ability(ability);
    const does = ab === undefined ? null : makeOf(ab);
    if (ab === undefined || does === null || !('list' in does.from)) return next?.(token, ability);
    const char = store.charOf(token)?.id;
    if (char === undefined) return undefined;
    if (picking !== null) close(null);
    const legacy = ab.id === CONSTRUCT_ABILITY && ab.does?.kind !== 'make';
    const at = seat;
    return catalog(does.from.list).then((items) => new Promise<((aim: AimData) => Promise<boolean>) | null>((resolve) => {
      if (items === null || dead || at !== seat) return resolve(null);
      const p: Picking = {
        caster: token, char, title: legacy ? t('Созидание') : ab.name, does, items, reaction: false, noCheck: false,
        done: (item) => {
          if (item === null) return resolve(null);
          const paid = does.pay !== undefined;
          const extra = {
            ...(paid && p.reaction ? { reaction: true } : {}),
            ...(does.check === true && p.noCheck ? { noCheck: true } : {}),
            ...(does.check === true ? { vis: table.rolls.vis() } : {}),
          };
          resolve(async (aim) => {
            if (legacy && aim.point === null) return false;
            return things.ask<{ price: number }>({ is: { char, name: item.name }, ...(legacy
              ? { event: 'construct', what: [token, item.id], req: { caster: token, item: item.id, at: aim.point, reaction: p.reaction, noCheck: p.noCheck, vis: table.rolls.vis() } }
              : { event: 'make', what: [token, ability, item.id], req: { caster: token, ability, item: item.id, ...(aim.point === null ? {} : { at: aim.point }), ...extra } }) }, (res) => {
              const unit = payer(p, store.countersOf({ char, token }))?.unit ?? price;
              return paid ? t`Создано: «${item.name}», −${unit(res.price)}` : aim.point === null ? t`В руке: «${item.name}»` : t`На столе: «${item.name}»`;
            });
          });
        },
      };
      picking = p;
      paint();
    }));
  };
  table.slots.castPrelude = prelude;

  // ── the player's block of the object card: control.ts ─────────────────────

  return {
    cardBlock(id) {
      const v = store.object(id);
      const made = v !== undefined && v.view === 'public' ? v.traits?.['jjk.made'] : undefined;
      const stash = made?.item !== undefined;
      return controlBlock(table, id, {
        line: made === undefined ? undefined
          : html`<span class="made-card-line">${stash ? t('Из тайника техники') : made.cost > 0 ? t`Создано Созиданием · ${price(made.cost)}` : t('Достано способностью')}</span>`,
        dismissLabel: made === undefined ? undefined : stash ? t('Спрятать') : t('Развеять'),
        dismissTitle: stash ? t('Вернуть в тайник техники; лист не меняется') : undefined,
        dismissed: () => layer.select(null),
      });
    },
    picking: () => (picking === null ? null : { caster: picking.caster, items: picking.items.length }),
    dispose() {
      if (dead) return;
      dead = true;
      if (picking !== null) close(null);
      offStore();
      offMe();
      things.dispose();
      document.removeEventListener('keydown', onKey);
      ctx.input.leave(PLAYER_HAND_MODE);
      if (table.slots.castPrelude === prelude) {
        if (next) table.slots.castPrelude = next;
        else delete table.slots.castPrelude;
      }
      render(nothing, host);
      host.remove();
    },
  };
}
