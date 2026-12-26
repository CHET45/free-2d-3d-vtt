// «Ведущий просит бросок» on a player's page: one line over the bottom panel with what is asked, the GM's words and the
// button that rolls it with the player's own numbers through `table.rolls`. The oldest request first, the others counted
// beside it, so the card never grows over the scene; «–» folds it to a chip. It stands until the player answers or the GM
// closes the request, and a page that comes back gets it again in its snapshot (server/roll-asks.ts).

import { html, nothing } from 'lit-html';
import { t } from '../../../shared/i18n.ts';
import type { Id } from '../../../shared/model.ts';
import type { AskedRoll, Snapshot } from '../../../shared/protocol.ts';
import { magicWords } from '../state/magic.ts';
import { askLabel, askRoll, visLabel, type RollSpec } from '../state/rolls.ts';
import type { Table } from '../table.ts';
import { sg } from './sheet-sections.ts';
import { mountView, type Tpl } from './view.ts';
import './roll-ask.css';

export function mountRollAsk(table: Table): void {
  const { store, rolls } = table;
  const host = document.createElement('div');
  host.className = 'roll-ask-host';
  table.ctx.ui.shell.hud.above.appendChild(host);
  let list: AskedRoll[] = [];
  let folded = false;
  /** The character picked on the card for the request shown; null: the one the player plays now. */
  let picked: Id | null = null;
  /** The request whose roll is on its way. */
  let sent: Id | null = null;

  function take(now: AskedRoll[]): void {
    if (now.some((x) => !list.some((y) => y.id === x.id))) folded = false;
    if (now[0]?.id !== list[0]?.id) picked = null;
    list = now;
    view.refresh();
  }
  async function answer(ask: AskedRoll, spec: RollSpec, e: MouseEvent): Promise<void> {
    if (sent !== null) return;
    sent = ask.id;
    view.refresh();
    await rolls.roll(spec, { shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey }, ask.id);
    if (sent === ask.id) sent = null;
    view.refresh();
  }

  function card(): Tpl {
    const [ask] = list;
    if (!ask) return nothing;
    if (folded) {
      return html`<button type="button" class="sh-btn roll-ask-chip" @click=${() => { folded = false; view.refresh(); }}>${t('Ведущий просит бросок')}${list.length > 1 ? ` · ${list.length}` : ''}</button>`;
    }
    const own = store.myChars().filter((c) => rolls.charOf(c.id) !== null);
    // asked for one character of his: no other answers
    const named = own.find((c) => c.id === ask.char);
    const id = named ? named.id : own.some((c) => c.id === picked) ? picked : rolls.mine();
    const plain = askRoll(id === null ? null : rolls.charOf(id), ask.what, magicWords(store));
    const spec = named && ask.token !== undefined ? { ...plain, token: ask.token } : plain;
    const what = askLabel(ask.what);
    const button = spec.kind === 'd20' ? `d20${spec.mod === 0 ? '' : ` ${sg(spec.mod)}`}` : spec.formula;
    const seen = visLabel(ask.vis === 'all' && rolls.vis() === 'all' ? 'all' : 'gm', 'player');
    return html`<div class="sh-glass roll-ask" role="group" aria-label=${t`Ведущий просит бросок: ${what}`}>
      <div class="roll-ask-what"><span>${t('Ведущий просит:')} <b>${what}</b>${seen ? html` <span class="roll-ask-mut">· ${seen}</span>` : nothing}</span>
        ${ask.note ? html`<span class="roll-ask-note">${ask.note}</span>` : nothing}</div>
      ${named ? (own.length > 1 ? html`<span class="roll-ask-mut">${ask.token === undefined ? named.name : store.nameOf(ask.token) || named.name}</span>` : nothing) : own.length > 1 ? html`<select class="inp" aria-label=${t('Кто бросает')} @change=${(e: Event) => { picked = (e.currentTarget as HTMLSelectElement).value; view.refresh(); }}>
        ${own.map((c) => html`<option value=${c.id} .selected=${c.id === id}>${c.name}</option>`)}</select>` : nothing}
      <button type="button" class="sh-btn pri" ?disabled=${sent !== null} title=${spec.kind === 'd20' ? t('Shift — с преимуществом, Ctrl — с помехой') : ''}
        @click=${(e: MouseEvent) => void answer(ask, spec, e)}>${t`Бросить ${button}`}</button>
      ${list.length > 1 ? html`<span class="roll-ask-mut">${t`и ещё ${list.length - 1}`}</span>` : nothing}
      <button type="button" class="sh-btn roll-ask-fold" title=${t('Свернуть, ответить позже')} aria-label=${t('Свернуть, ответить позже')} @click=${() => { folded = true; view.refresh(); }}>–</button>
    </div>`;
  }

  const view = mountView(host, store, ['chars', 'tokens', 'selection', 'campaign', 'phase'], card);
  store.on('me', () => {
    picked = sent = null;
    folded = false;
    view.refresh();
  });
  rolls.onChange(() => { if (list.length > 0) view.refresh(); });
  store.wire.on('snapshot', (s: Snapshot) => take(s.asked ?? []));
  store.wire.on('asked', take);
  // the dock that ends over the bottom panel ends over this line too (roll-ask.css), whatever its height is
  const { root } = table.ctx.ui.shell.dock;
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => root.style.setProperty('--ask-h', host.offsetHeight > 0 ? `${host.offsetHeight + 8}px` : '0px')).observe(host);
  }
  // it comes without the player having done anything: a screen reader is told
  host.setAttribute('aria-live', 'polite');
}
