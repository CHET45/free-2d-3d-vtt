// The journal tab of the right dock, from the approved mockup's #p-chat: this
// viewer's journal (table.journal) as a chat — own lines on the right, others on the left with the name, rounds
// and the GM's service lines in the middle, the GM's colours per author, rolls with the total large — and the message
// line with «Всем / Ведущему». It draws what the server sent this viewer and filters nothing.
//
// Text selection survives new lines: lines are keyed by their id, so a line already drawn keeps its nodes, and the
// message field is never bound to a value, so a draft survives every redraw.
//
// Work only for what changes: a finished line is kept by its id while the authors stay the same (createLineCache); a
// move of a figurine draws nothing, and a change of characters or figurines redraws only when it changes who signs a
// line (the authors key: the viewer, each character's owner, kind, name and colour, each figurine's character).

import { html, nothing, render } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { t } from '../../../shared/i18n.ts';
import { assetUrl } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { SayTo } from '../../../shared/protocol.ts';
import type { DockTab } from '../../shell/dock.ts';
import type { Table } from '../table.ts';
import { errorText } from './errors.ts';
import { authorsOf, createLineCache, type LineCtx, type LineView } from './journal-lines.ts';
import type { View } from './view.ts';
import './journal.css';

export const JOURNAL_TAB = 'journal';
export const JOURNAL_LABEL = t('Журнал');
const SERVICE_ON = t('показать служебное: метки, линейки, перемещения, хиты');
const SERVICE_OFF = t('скрыть служебное');
const EMPTY = t('Здесь появятся броски, приёмы и сообщения');
/** A timeout leaves the outcome unknown: the message may have reached the table. */
const MAYBE_SENT = t('Сервер не ответил: сообщение могло дойти — проверьте журнал, прежде чем отправить снова');
/** Within this many px of the end, the list counts as read at the bottom and follows new lines. */
const BOTTOM_PX = 24;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const atBottom = (box: HTMLElement): boolean => num(box.scrollHeight) - num(box.scrollTop) - num(box.clientHeight) <= BOTTOM_PX;

export function mountJournal(host: HTMLElement, table: Table, tab: DockTab): View {
  const { store, journal } = table;
  const gm = table.role === 'gm';
  let to: SayTo = 'all';
  let sending = false;
  let queued = false;
  let dead = false;
  /** The next paint ends at the newest line whatever the reader did: one's own message went. */
  let toEnd = false;
  /** The next paint puts the list back where it was read: the tab was shown again (a hidden list forgets its place). */
  let restore = false;
  /** Where the reader left the list, as its last scroll told: the place, and whether it was the end. */
  let readTop = 0;
  let readEnd = true;
  const cache = createLineCache();

  /** Everything a line's author depends on, as one string: equal keys draw equal lines. */
  const authorsKey = (): string => {
    const me = store.me();
    return JSON.stringify([
      me.role,
      me.name,
      store.chars().map((c) => [c.id, c.owner, c.kind, c.name, c.look.color]),
      store.tokens().map((t) => [t.id, t.char]),
    ]);
  };
  let authors = authorsKey();

  const ctx = (): LineCtx => {
    const me = store.me();
    return {
      role: me.role,
      name: me.name,
      authorOf: authorsOf(store.chars()),
      colorOfToken: (t) => store.charOf(t)?.look.color ?? null,
      colorOfChar: (id) => store.char(id)?.look.color ?? null,
    };
  };

  function bodyOf(l: Extract<LineView, { kind: 'msg' }>) {
    const b = l.body;
    if (b.type === 'roll') {
      return html`<div class=${b.critical ? 'rl rl-critical' : 'rl'}><span class="tot">${b.total}</span><div>${b.critical
        ? html`<strong class="jr-critical">${t('Критическое попадание · d20: 20')}</strong>` : nothing}<b>${b.label}</b><small>${b.how}</small></div></div>`;
    }
    if (b.type === 'cast') {
      return html`<span class="txt"><span class="glyph" style=${`color:${b.glyphColor}`}>${b.glyph}</span> ${b.text}</span>${b.note ? html`<small class="mut">${b.note}</small>` : nothing}`;
    }
    if (b.type === 'picture') {
      return html`<button type="button" class="jr-pic" title=${t('Открыть картинку')} @click=${() => table.picture.open(b)}><img src=${(table.assetUrl ?? assetUrl)(b.asset)} alt=${b.title || t('Картинка')} loading="lazy" decoding="async"></button>
        ${b.title ? html`<span class="txt">${b.title}</span>` : nothing}${b.note ? html`<small class="mut">${b.note}</small>` : nothing}`;
    }
    return html`<span class="txt">${b.text}</span>${b.note ? html`<small class="mut">${b.note}</small>` : nothing}`;
  }

  function line(l: LineView) {
    if (l.kind !== 'msg') return html`<div class=${`msg ${l.kind}`}>${l.text}</div>`;
    const side = (l.mine ? (gm ? ' gmm' : ' me') : '') + (l.named ? ' named' : '');
    return html`<div class=${`msg${side}`} style=${`--c:${l.color}`}><b class="who">${l.who}</b>${bodyOf(l)}</div>`;
  }

  async function send(field: HTMLInputElement): Promise<void> {
    const text = field.value.trim();
    if (!text || sending) return;
    sending = true;
    const res = await journal.say(text, to);
    sending = false;
    if (!res.ok) {
      table.toast(res.code === 'timeout' ? MAYBE_SENT : t`Не отправлено: ${errorText(res)}`);
      return;
    }
    // the field may hold a new draft by now; only the sent text goes
    if (field.value.trim() === text) field.value = '';
    toEnd = true;
    refresh();
  }

  async function toggleService(): Promise<void> {
    const res = await journal.setService(!journal.service());
    if (!res.ok) table.toast(t`Не получилось: ${errorText(res)}`);
    refresh();
  }

  const sayRow = () => {
    if (store.me().role === 'spectator') return nothing;
    const choice = (v: SayTo, label: string) => html`<button type="button" aria-pressed=${String(to === v)} @click=${() => {
      to = v;
      refresh();
    }}>${label}</button>`;
    return html`<div class="say">
      <input class="f" type="text" maxlength=${LIMITS.sayText} placeholder=${t('Сообщение. Enter — отправить')} aria-label=${t('Сообщение в журнал')}
        @keydown=${(e: KeyboardEvent) => {
          if (e.key === 'Escape') {
            // leaves the field with the draft kept; the next Escape reaches the table (the dock closes)
            e.stopPropagation();
            (e.currentTarget as HTMLInputElement).blur();
            return;
          }
          if (e.key !== 'Enter' || e.isComposing) return;
          e.preventDefault();
          void send(e.currentTarget as HTMLInputElement);
        }}>
      <span class="sh-seg" role="group" aria-label=${t('Кому')}>${choice('all', t('Всем'))}${gm ? nothing : choice('gm', t('Ведущему'))}</span>
    </div>`;
  };

  const template = () => {
    const list = cache.lines(journal.entries(), authors, ctx);
    return html`<div class="jr" data-role=${gm ? 'gm' : 'player'}>
      ${gm ? html`<div class="jr-bar"><button type="button" class="sh-chip" @click=${() => void toggleService()}>${journal.service() ? SERVICE_OFF : SERVICE_ON}</button></div>` : nothing}
      <div class="msgs" role="log" aria-live="polite" @scroll=${(e: Event) => {
        const box = e.currentTarget as HTMLElement;
        readTop = num(box.scrollTop);
        readEnd = atBottom(box);
      }}>
        ${list.length === 0 ? html`<div class="msg sys jr-empty">${EMPTY}</div>` : nothing}
        ${repeat(list, (l) => l.id, line)}
      </div>
      ${sayRow()}
    </div>`;
  };

  function paint(): void {
    queued = false;
    if (dead || !tab.visible()) return;
    // read again here too: a rename or a watcher becoming a player changes the viewer without a change of characters
    authors = authorsKey();
    render(template(), host);
    const box = host.querySelector<HTMLElement>('.msgs');
    if (box) {
      if (toEnd || readEnd) {
        box.scrollTop = num(box.scrollHeight);
        readTop = num(box.scrollTop);
        readEnd = true;
      } else if (restore) box.scrollTop = readTop;
    }
    toEnd = false;
    restore = false;
  }

  function refresh(): void {
    if (queued || dead) return;
    queued = true;
    requestAnimationFrame(paint);
  }

  const offJournal = journal.onChange(refresh);
  // names and colours of the authors come from the characters this page holds; moves are another topic
  const offStore = store.on(['chars', 'tokens', 'phase'], () => {
    const next = authorsKey();
    if (next === authors) return;
    authors = next;
    refresh();
  });
  tab.onShow(() => {
    restore = true;
    refresh();
  });
  paint();

  return {
    host,
    refresh,
    dispose() {
      dead = true;
      offJournal();
      offStore();
      render(nothing, host);
    },
  };
}
