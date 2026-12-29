// The card of the selected object: its name, kind, state and the text for players by its sections, with the GM's block
// at the end. It stands over the bottom panel, in the shell's region above it. «⤢» opens the same card wide in the
// dock's tab «Объект» (added at the first press), which follows the selection unless it is pinned to one object.

import './card.css';
import { html, nothing, render } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { assetUrl } from '../../../shared/ids.ts';
import type { Id } from '../../../shared/model.ts';
import type { DockTab } from '../../shell/dock.ts';
import { isPhone, onPhone } from '../../shell/phone.ts';
import { cardOf } from '../state/objects.ts';
import type { TableHost } from '../host.ts';
import type { Table } from '../table.ts';
import type { Tpl } from '../ui/view.ts';
import { HAND_MODE, PLAYER_HAND_MODE } from './hand.ts';
import { noteView } from './note-view.ts';
import { playerTraitCards, traitBlocks } from './traits/index.ts';
import type { TraitCard } from './traits/index.ts';
import { t } from '../../../shared/i18n.ts';

/** The dock's tab of the wide card: after «Лист» (0), before «Записи» (10). */
export const OBJECT_TAB = 'object';
const OBJECT_TAB_ORDER = 5;

/** The selection of objects on a page, as the card reads it (the 3D object layer, the 2D things). */
export interface CardSelection {
  selected(): Id | null;
  select(id: Id | null): void;
  onSelect(fn: (id: Id | null) => void): () => void;
}

export interface CardOptions {
  /** The GM's block at the end of the card, as the GM page sets it now; none on a player's page. */
  extra?(): ((id: Id) => Tpl) | null;
  /** The name and text of a scene piece the scene file declares (3D), for an object the table has no record of yet. */
  piece?(id: Id): { name: string; note: string } | undefined;
}

/** `cards`: the player's blocks of the behaviours (traits/), before the GM's; the stash alone by default. */
export function mountObjectCard<C extends TableHost>(
  table: Table<C>, layer: CardSelection, cards: readonly TraitCard[] = playerTraitCards({}), o: CardOptions = {},
): { refresh(): void; dispose(): void } {
  const { store, ctx } = table;
  const host = document.createElement('div');
  host.className = 'obj-card-host';
  ctx.ui.shell.hud.above.appendChild(host);

  /** The object the card was last drawn for: another one starts folded again. */
  let shown: Id | null = null;
  let unfolded = false;
  /** The clipped line for players runs past its four lines (measured, so a short line gets no «Ещё»). */
  let long = false;
  let queued = false;
  let dead = false;
  let watched: Element | null = null;
  /** The dock's tab «Объект», once «⤢» was pressed; `pinned` keeps it on one object while the selection moves. */
  let tab: DockTab | null = null;
  let tabHost: HTMLElement | null = null;
  let pinned: Id | null = null;

  const subjectFor = (id: Id | null) => {
    if (id === null) return null;
    const card = cardOf(store, id, o.piece?.(id));
    return card ? { id, card } : null;
  };
  type Subject = NonNullable<ReturnType<typeof subjectFor>>;

  const selected = (): Id | null => {
    const id = layer.selected();
    return id === null || store.selection() !== null ? null : id;
  };
  /** The object of the wide card: the pinned one while it exists, else the selection. */
  const wideId = (): Id | null => {
    if (pinned !== null && subjectFor(pinned) === null) pinned = null;
    return pinned ?? selected();
  };
  const wideOpen = (): boolean => tab !== null && tab.visible();

  const unfold = () => {
    unfolded = true;
    refresh();
  };

  const widen = (id: Id) => {
    if (tab === null) {
      const one = ctx.ui.shell.dock.addTab({ id: OBJECT_TAB, label: t('Объект'), order: OBJECT_TAB_ORDER });
      tabHost = document.createElement('div');
      tabHost.className = 'obj-wide-host';
      one.body.appendChild(tabHost);
      one.onShow(refresh);
      one.onHide(refresh);
      tab = one;
    }
    if (pinned !== null && pinned !== id) pinned = null;
    ctx.ui.shell.dock.show(OBJECT_TAB);
    refresh();
  };

  /** The page waits for a figurine or a place for a thing: the card may lie over the very one to press, so only its head is left. */
  const aim = (): string | null => {
    const mode = ctx.input.mode();
    return mode === HAND_MODE || mode === PLAYER_HAND_MODE ? mode : null;
  };
  /** As Escape, which a phone does not have. */
  const stopButton = (mode: string) => html`<button class="btn obj-card-stop" type="button" @click=${() => ctx.input.leave(mode)}>${t('Отмена')}</button>`;

  const kindOf = (s: Subject) => (s.card.kind === 'zone' ? t('Зона') : t('Объект'));

  /** What both cards show under the head: state lines, the text, the blocks of the behaviours and the GM's block. */
  const body = (s: Subject, clip: boolean): Tpl => {
    const { id, card: c } = s;
    const extra = o.extra?.() ?? null;
    return html`
      ${c.state ? html`<p class="obj-card-line obj-card-state">${c.state}</p>` : nothing}
      ${c.by ? html`<p class="obj-card-line obj-card-by">${c.by}</p>` : nothing}
      ${c.rounds ? html`<p class="obj-card-line obj-card-rounds">${c.rounds}</p>` : nothing}
      ${c.picture ? html`<img class="obj-card-pic" src=${(table.assetUrl ?? assetUrl)(c.picture)} alt="" draggable="false">` : nothing}
      ${c.note ? noteView(c.note, clip ? 'obj-card-note obj-card-clip' : 'obj-card-note') : nothing}
      ${c.note && clip && long ? html`<button class="btn obj-card-more" type="button" @click=${unfold}>${t('Ещё')}</button>` : nothing}
      ${traitBlocks(cards, s)}
      ${extra ? html`<div class="obj-card-extra">${extra(id)}</div>` : nothing}`;
  };

  const template = (): Tpl => {
    const s = subjectFor(selected());
    // the wide card shows this object already: the small one would draw the GM's controls a second time
    if (s === null || (wideOpen() && wideId() === s.id)) {
      shown = null;
      return nothing;
    }
    if (s.id !== shown) {
      shown = s.id;
      unfolded = false;
      long = false;
    }
    const kind = kindOf(s);
    const aiming = aim();
    if (aiming !== null) {
      return html`<section class="panel obj-card obj-card-aim" aria-label=${`${kind}: ${s.card.title}`}>
        <div class="obj-card-head"><b class="obj-card-name">${s.card.title}</b>${stopButton(aiming)}</div>
      </section>`;
    }
    const clip = isPhone() && !unfolded;
    return html`<section class="panel obj-card" aria-label=${`${kind}: ${s.card.title}`}>
      <div class="obj-card-head">
        <b class="obj-card-name">${s.card.title}</b>
        <button class="icon-btn small obj-card-wide" type="button" aria-label=${t('Развернуть')} title=${t('Развернуть в доке')} @click=${() => widen(s.id)}>⤢</button>
        <button class="icon-btn small obj-card-close" type="button" aria-label=${t('Закрыть')} title=${t('Закрыть')} @click=${() => layer.select(null)}>×</button>
      </div>
      <span class="obj-card-kind">${kind}</span>
      ${body(s, clip)}
    </section>`;
  };

  const wideTemplate = (): Tpl => {
    const s = subjectFor(wideId());
    if (s === null) return html`<p class="obj-wide-empty">${t('Выберите объект на сцене.')}</p>`;
    const isPinned = pinned === s.id;
    const aiming = aim();
    return html`<section class="obj-wide" aria-label=${`${kindOf(s)}: ${s.card.title}`}>
      <div class="obj-card-head">
        <b class="obj-card-name">${s.card.title}</b>
        ${aiming === null ? nothing : stopButton(aiming)}
        <button class=${classMap({ btn: true, 'obj-wide-pin': true, on: isPinned })} type="button" aria-pressed=${isPinned ? 'true' : 'false'}
          title=${isPinned ? t('Окно снова следует за выбором') : t('Держать окно на этом объекте')} @click=${() => {
            pinned = isPinned ? null : s.id;
            refresh();
          }}>${isPinned ? t('Открепить') : t('Закрепить')}</button>
      </div>
      <span class="obj-card-kind">${kindOf(s)}</span>
      ${body(s, false)}
    </section>`;
  };

  /** Without layout the sizes are absent and nothing counts as long. */
  const overflows = (): boolean => {
    const note = host.querySelector('.obj-card-clip');
    return note !== null && note.scrollHeight > note.clientHeight + 1;
  };

  const watch = () => {
    const note = host.querySelector('.obj-card-note');
    if (note === watched) return;
    if (watched) observer?.unobserve(watched);
    watched = note;
    if (note) observer?.observe(note);
  };

  const paint = () => {
    queued = false;
    if (dead) return;
    render(template(), host);
    if (tabHost !== null) render(wideOpen() ? wideTemplate() : nothing, tabHost);
    watch();
    if (shown === null || unfolded || !isPhone()) return;
    const over = overflows();
    if (over === long) return;
    long = over;
    render(template(), host);
  };

  function refresh(): void {
    if (queued || dead) return;
    queued = true;
    requestAnimationFrame(paint);
  }

  // a new width can push the line past four lines, or bring it back
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refresh) : null;
  // a player's buttons follow his rights: the GM's switch (env), a figurine of his own shown (tokens), his characters (roster)
  // another player on the same page: what the one before chose and aimed is not his
  const anew = (): void => {
    ctx.input.leave(PLAYER_HAND_MODE);
    pinned = null;
    layer.select(null);
    refresh();
  };
  const offs = [layer.onSelect(refresh), store.on('me', anew), store.on(['objects', 'selection', 'phase', 'env', 'tokens', 'roster'], refresh), ctx.input.onMode(refresh)];
  const offPhone = onPhone(refresh);
  paint();

  return {
    refresh,
    dispose() {
      if (dead) return;
      dead = true;
      for (const off of offs) off();
      offPhone();
      observer?.disconnect();
      render(nothing, host);
      host.remove();
      if (tabHost !== null) {
        render(nothing, tabHost);
        tabHost.remove();
      }
    },
  };
}
