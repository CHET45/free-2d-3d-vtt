// The party on both pages (the approved mockup's #party): a column of round portraits at the left centre, each with a
// hit point line under it and a glass label beside it that shows on hover; the viewer's own character first. The
// column stands in the free height between the top-left block and the bottom panel, never under either.

import { html, nothing } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { partyList, type PartyEntry } from '../state/select.ts';
import type { Table } from '../table.ts';
import { avatar, enterBlock, hpBar } from './parts.ts';
import type { Id } from '../../../shared/model.ts';
import { mountView, touchesChar, type Tpl, type View } from './view.ts';
import { t } from '../../../shared/i18n.ts';
import { panelBox } from '../../shell/ui-scale.ts';

/** Clearance between the column and the top-left block above it, the bottom panel below it. */
export const PARTY_GAP = 10;
/** Under a portrait: 3 px of space and the 4 px line (table.css). */
const LINE = 7;
/** Between two members. */
const MEMBER_GAP = 8;
/** The column's padding, top and bottom together. */
const PAD = 4;

export type PartySize = 40 | 32;

/** The column's height for `count` members with portraits of `size` px. */
export function partyHeight(count: number, size: PartySize): number {
  return count > 0 ? count * (size + LINE) + (count - 1) * MEMBER_GAP + PAD : 0;
}

/**
 * Where the column stands, in px from the stage's top: centred on the stage while it fits there, else moved inside
 * the free height between `above` (the bottom edge of the top-left block) and `below` (the top edge of the bottom
 * panel, the stage's height without one). Portraits are 40 px while all members fit, then 32 px; `max` is the height
 * the column may take, and when 32 px do not fit either it scrolls inside it.
 */
export function placeParty(o: { stage: number; above: number; below: number; count: number }): { y: number; max: number; size: PartySize } {
  const top = o.above + PARTY_GAP;
  const bottom = o.below - PARTY_GAP;
  const room = Math.max(0, bottom - top);
  const size: PartySize = partyHeight(o.count, 40) <= room ? 40 : 32;
  const h = Math.min(partyHeight(o.count, size), room);
  const y = Math.round(Math.max(top, Math.min(o.stage / 2 - h / 2, bottom - h)));
  return { y, max: Math.max(0, bottom - y), size };
}

export function mountParty(host: HTMLElement, table: Table): View {
  const { store } = table;
  const shell = table.ctx.ui.shell;
  /** The column appears with the first snapshot and afterwards keeps its last state while the server is away. */
  let seen = false;
  let count = 0;
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : null;
  /** Who stands in the row now. */
  let shown = new Set<Id>();
  host.setAttribute('role', 'group');
  host.setAttribute('aria-label', t('Отряд'));

  /** The buttons of the floors (engine/floors/switcher.ts) stand at the left too, under the top-left block. */
  let floors: Element | null = null;
  const floorsEnd = (stage: { top: number }): number => {
    if (floors === null) {
      floors = table.ctx.ui.hud.querySelector('.floors');
      if (floors !== null) sizes?.observe(floors);
    }
    const box = floors === null ? undefined : panelBox(floors);
    return box !== undefined && box.height > 0 ? box.bottom - stage.top : 0;
  };

  /** Place the column in the shell's left region from what stands above and below it now. */
  function fit(): void {
    const region = host.parentElement;
    const stage = table.ctx.ui.hud;
    if (!region) return;
    const box = panelBox(stage);
    if (!(box.height > 0)) {
      // a hidden page: the shell's centre rule stands until there is something to measure
      region.classList.remove('party-placed');
      return;
    }
    const top = panelBox(shell.top);
    const panel = shell.hud.root;
    const below = panel.offsetHeight > 0 ? panelBox(panel).top - box.top : box.height;
    const at = placeParty({ stage: box.height, above: Math.max(top.height > 0 ? top.bottom - box.top : 0, floorsEnd(box)), below, count });
    region.style.setProperty('--party-y', `${at.y}px`);
    region.style.setProperty('--party-max', `${at.max}px`);
    region.classList.add('party-placed');
    host.classList.toggle('party-small', at.size === 32);
  }

  // the panel and the dock move through the shell's relayout; the top-left block grows by itself (chips, notices)
  shell.onChange(fit);
  sizes?.observe(shell.top);

  function member(e: PartyEntry): Tpl {
    const c = store.char(e.char);
    if (!c) return nothing;
    const read = e.hp ? `${e.name} · ${e.hp.hp} / ${e.hp.hpMax}` : e.name;
    const nm = html`<span class="party-nm sh-glass">${read}</span>`;
    if (!e.here || e.token === null) {
      const why = enterBlock(table, e.char);
      return html`<button class="party-m away mine" type="button" aria-label=${read}
        title=${why ?? t`${e.name} — не на сцене. Щёлкните, чтобы выйти`} ?disabled=${why !== null || !store.canEnter(e.char)}
        @click=${() => void table.enterScene(e.char)}><span class="party-face">${avatar(c, 40, table.assetUrl)}<span class="plus" aria-hidden="true">+</span>${e.hp ? hpBar(e.hp) : nothing}</span>${nm}</button>`;
    }
    const token = e.token;
    return html`<button class=${classMap({ 'party-m': true, mine: e.mine, selected: store.selection() === token })} type="button"
      aria-label=${read}
      @click=${() => {
        store.select(token);
        table.focusToken(token);
      }}><span class="party-face">${avatar(c, 40, table.assetUrl)}${e.hp ? hpBar(e.hp) : nothing}</span>${nm}</button>`;
  }

  return mountView(host, store, ['chars', 'tokens', 'selection', 'settings', 'turn', 'phase'], () => {
    const ready = store.phase() === 'ready';
    seen ||= ready;
    const list = seen ? partyList(store) : [];
    if (list.length !== count) {
      count = list.length;
      // measured after the render, not inside it
      queueMicrotask(fit);
    }
    shown = new Set(list.map((e) => e.char));
    if (!list.length) return nothing;
    return html`<div class=${classMap({ 'party-row': true, dim: !ready })}>${repeat(list, (e) => e.char, member)}</div>`;
    // an NPC never stands in the party; one that is gone, or changed its kind, is looked at
  }, undefined, touchesChar(store, (id) => shown.has(id) || (store.char(id)?.kind ?? 'pc') === 'pc'));
}
