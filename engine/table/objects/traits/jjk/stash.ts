// A take from a technique's stash on a page (shared/objects/traits/jjk/stash.ts): a cast of an ability whose `does` is `take` first
// opens the list of what the caster's sheet keeps «в тайнике техники» — each item with its note, «нет модели» for one
// that has nothing to stand for it on the table, and how many of it are out already, which is a hint and never a
// refusal — then sends `stash:take`, which puts the thing into the caster's hand before the cast plays. «Ничего» or
// Escape cancels. Public code; it runs before «Созидание»'s step of the same slot and hands every other ability on.

import './made.css';
import { html, nothing, render } from 'lit-html';
import type { Id } from '../../../../../shared/model.ts';
import type { MadeLike } from '../../../../../shared/objects/traits/jjk/construct.ts';
import { madeOf } from '../../../../../shared/objects/traits/jjk/read.ts';
import { stashEntries, stashOf, takesFromStash } from '../../../../../shared/objects/traits/jjk/stash.ts';
import type { StashEntry } from '../../../../../shared/objects/traits/jjk/stash.ts';
import type { CastPrelude, Table } from '../../../table.ts';
import type { Tpl } from '../../../ui/view.ts';
import { createThingAsks } from './ask-thing.ts';
import { t } from '../../../../../shared/i18n.ts';

const NOTHING = t('Ничего');

export interface StashLayer {
  /** The list as it stands, for scripts: null while closed. */
  picking(): { caster: Id; items: number } | null;
  dispose(): void;
}

export function attachStash(table: Table): StashLayer {
  const { store, ctx } = table;
  const things = createThingAsks(table);
  const host = document.createElement('div');
  host.className = 'made-host';
  ctx.ui.shell.hud.above.appendChild(host);

  interface Picking { caster: Id; title: string; entries: StashEntry[]; done: (entry: StashEntry | null) => void }
  let picking: Picking | null = null;
  let dead = false;

  const close = (entry: StashEntry | null) => {
    const p = picking;
    if (p === null) return;
    picking = null;
    paint();
    p.done(entry);
  };
  const onKey = (e: KeyboardEvent) => {
    if (picking !== null && e.key === 'Escape') {
      e.preventDefault();
      close(null);
    }
  };
  document.addEventListener('keydown', onKey);

  const row = (e: StashEntry): Tpl => {
    const bare = e.thing === null;
    return html`<button class="made-item" type="button" ?disabled=${bare} data-item=${e.id}
      title=${bare ? t('У предмета на листе не выбрана модель для стола') : e.note} @click=${() => close(e)}>
      <span class="made-item-head"><b class="made-item-name">${e.name}</b>${e.qty !== 1 ? html`<span class="made-item-cost">× ${e.qty}</span>` : nothing}</span>
      ${e.note ? html`<span class="made-item-note">${e.note}</span>` : nothing}
      ${bare ? html`<span class="made-item-warn">${t('нет модели для стола')}</span>` : nothing}
      ${e.out > 0 ? html`<span class="made-item-warn">${t`уже на столе: ${e.out}`}</span>` : nothing}
    </button>`;
  };
  const pickerTpl = (p: Picking): Tpl => html`<section class="panel made-picker" role="dialog" aria-label=${t`${p.title}: что достать`}>
    <div class="made-head">
      <b class="made-title">${p.title}</b>
      <button class="icon-btn small" type="button" aria-label=${t('Закрыть')} title=${t('Закрыть')} @click=${() => close(null)}>×</button>
    </div>
    <p class="made-line">${t('Что достать в руку. Лист не меняется: что убыло, отмечаете сами.')}</p>
    <div class="made-list">
      ${p.entries.length === 0
        ? html`<p class="made-line">${t('В тайнике на листе пока ничего нет: в инвентаре это предметы с местом «в тайнике».')}</p>`
        : p.entries.map(row)}
    </div>
    <button class="btn made-nothing" type="button" @click=${() => close(null)}>${NOTHING}</button>
  </section>`;

  function paint(): void {
    if (dead) return;
    render(picking === null ? nothing : pickerTpl(picking), host);
  }

  const entriesOf = (token: Id): StashEntry[] | null => {
    const c = store.charOf(token);
    if (c === undefined) return null;
    const things = store.objects().flatMap((o) => (o.view === 'absent' ? [] : [{ id: o.id, made: madeOf(o), wreck: o.wreck ?? null, since: o.since }]));
    return stashEntries(stashOf(c), things as MadeLike[], c.id);
  };
  const offStore = store.on(['objects', 'chars'], () => {
    const p = picking;
    if (p === null) return;
    p.entries = entriesOf(p.caster) ?? p.entries;
    paint();
  });

  // the list belongs to the player it was opened for
  const offMe = store.on('me', () => close(null));

  const next = table.slots.castPrelude;
  const prelude: CastPrelude = (token, ability) => {
    const ab = store.ability(ability);
    if (!takesFromStash(ab)) return next?.(token, ability);
    const entries = entriesOf(token);
    if (entries === null || ab === undefined) return undefined;
    if (picking !== null) close(null);
    return new Promise((resolve) => {
      picking = {
        caster: token, title: ab.name, entries,
        done: (entry) => {
          if (entry === null || dead) return resolve(null);
          const char = store.charOf(token)?.id;
          resolve(char === undefined ? null : () => things.ask({
            event: 'stash:take', what: [token, ability, entry.id], req: { caster: token, ability, item: entry.id }, is: { char, name: entry.name, item: entry.id },
          }, () => t`В руке: «${entry.name}»`));
        },
      };
      paint();
    });
  };
  table.slots.castPrelude = prelude;

  return {
    picking: () => (picking === null ? null : { caster: picking.caster, items: picking.entries.length }),
    dispose() {
      if (dead) return;
      dead = true;
      if (picking !== null) close(null);
      offStore();
      offMe();
      things.dispose();
      document.removeEventListener('keydown', onKey);
      if (table.slots.castPrelude === prelude) {
        if (next) table.slots.castPrelude = next;
        else delete table.slots.castPrelude;
      }
      render(nothing, host);
      host.remove();
    },
  };
}
