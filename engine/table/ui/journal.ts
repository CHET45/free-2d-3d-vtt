// The journal tab of the right dock, from the approved mockup's #p-chat: this
// viewer's journal (table.journal) as a chat — own lines on the right, others on the left with the name, rounds
// and the GM's service lines in the middle, the GM's colours per author, rolls with the total large — and the message
// line with «Всем / Ведущему», for the GM «Всем» and the players on the line, whom he writes to in private. It draws what
// the server sent this viewer and filters nothing. A player also picks one other player while the GM allows it
// (`Policy.playerMessages`), and reads beside the choice that the GM sees such a line too.
//
// Text selection survives new lines: lines are keyed by their id, so a line already drawn keeps its nodes, and the
// message field is never bound to a value, so a draft survives every redraw; the browser tab keeps it over a reload
// (state/draft.ts).
//
// The row over the list picks one kind of lines (journal-text.ts); the pictures and texts the GM showed alone stand as a
// shelf, small and side by side. A long journal also has a search over the words of its lines, within the kind picked.
// «Скачать» saves what the list shows now as a text.
//
// Work only for what changes: a finished line is kept by its id while the authors stay the same (createLineCache); a
// move of a figurine draws nothing, and a change of characters or figurines redraws only when it changes who signs a
// line (the authors key: the viewer, each character's owner, kind, name and colour, each figurine's character).

import { html, nothing, render } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { t } from '../../../shared/i18n.ts';
import { assetUrl, nameKey, newId, sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { RollEvent, SayTo } from '../../../shared/protocol.ts';
import type { DockTab } from '../../shell/dock.ts';
import { arrived, keepDraft, leftBehind, readDraft, writer, type Draft } from '../state/draft.ts';
import { finds, SEARCH_FROM } from '../state/find.ts';
import { sayCommand, type Hearer } from '../state/say-command.ts';
import { createUnread, isPrivate } from '../state/unread.ts';
import type { StoreDeps } from '../state/store.ts';
import type { Table } from '../table.ts';
import { errorText, refusalText } from './errors.ts';
import { authorsOf, createLineCache, isEmpty, lineView, type LineCtx, type LineView } from './journal-lines.ts';
import { journalFile, journalText, lineDay, lineTime, picked, said, shelfDay, pickLabel, PICKS, type JournalPick } from './journal-text.ts';
import { mountSayPops } from './say-pops.ts';
import { download } from './sheet-sections.ts';
import type { View } from './view.ts';
import './journal.css';

export const JOURNAL_TAB = 'journal';
export const JOURNAL_LABEL = t('Журнал');
const SERVICE_ON = t('показать служебное: метки, линейки, перемещения, хиты');
const SERVICE_OFF = t('скрыть служебное');
const EMPTY = t('Здесь появятся броски, приёмы и сообщения');
const FORGET = t('Убрать у всех: из журнала и с полки');
const NONE = t('Такого в журнале пока нет');
/** A timeout leaves the outcome unknown; sent again as it was, the message goes under the same request id and comes once. */
const MAYBE_SENT = t('Сервер не ответил, сообщение могло не дойти. Оно осталось в поле: Enter отправит его ещё раз, дважды оно не придёт');
const COMMANDS = t('Такой команды нет, сообщение не отправлено. Есть: /r 1d20+5 — бросок, /gr — бросок для ведущего, /sr — только для себя, /em текст — действие персонажа, /w Имя текст — лично');
const MAYBE_SENT_BEFORE = t('Сообщение могло не дойти. Оно осталось в поле журнала: Enter отправит его ещё раз, дважды оно не придёт');
/** A message under way longer than this says so, ms. */
const SLOW_MS = 1_500;
/** Within this many px of the end, the list counts as read at the bottom and follows new lines. */
const BOTTOM_PX = 24;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const atBottom = (box: HTMLElement): boolean => num(box.scrollHeight) - num(box.scrollTop) - num(box.clientHeight) <= BOTTOM_PX;

/** What tells of new messages, the label over the bottom panel and the number on the button, and what the tab keeps of a draft. Absent where nobody plays (a replay, the workshop). */
export interface JournalNews {
  above: HTMLElement;
  prefs: StoreDeps['prefs'];
  tab: StoreDeps['tab'];
  /** The number on the mark; '' for none. */
  badge(text: string): void;
}

export function mountJournal(host: HTMLElement, table: Table, tab: DockTab, news?: JournalNews): View {
  const { store, journal } = table;
  const shell = table.ctx.ui.shell;
  const gm = table.role === 'gm';
  let to: SayTo = 'all';
  let pick: JournalPick = 'all';
  /** What is looked for in the lines, when there are many. */
  let find = '';
  /** GM: the players his message goes to in private; empty: everyone. A player: the one he writes to, with `to: 'player'`. */
  let names: string[] = [];
  let sending = false;
  /** The message under way is late: the line under the list says it has not gone yet. */
  let slow = false;
  /** The message the server did not answer to, with its request id. */
  let unsure: { what: string; rid: string } | null = null;
  /** The draft of before the page loaded anew, until the field is there to take it. */
  let draft: Draft | null = null;
  let drafted = false;
  /** One more with every other player on the page: an answer to the message of the one before is not for this one's field. */
  let seat = 0;
  let queued = false;
  let dead = false;
  /** The next paint ends at the newest line whatever the reader did: one's own message went. */
  let toEnd = false;
  /** The next paint puts the list back where it was read: the tab was shown again (a hidden list forgets its place). */
  let restore = false;
  /** Where the reader left the list, as its last scroll told: the place, and whether it was the end. */
  let readTop = 0;
  let readEnd = true;
  /** The size of the list on the screen as it was last settled; '' before it is known. */
  let size = '';
  let watched: HTMLElement | null = null;
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(() => settle()) : null;
  const sizeOf = (box: HTMLElement): string => `${num(box.clientWidth)}x${num(box.clientHeight)}`;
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
      rangeOf: (name) => store.abilities().find((a) => a.name === name)?.range ?? null,
    };
  };

  const unread = news && createUnread({
    entries: () => journal.entries(),
    me: () => store.me(),
    prefs: news.prefs,
    changed(n) {
      const text = n === 0 ? '' : n > 99 ? '99+' : String(n);
      tab.setBadge(text);
      news.badge(text);
    },
  });
  /** The tab is in front of the reader's eyes: not in a browser tab behind others, not under the clean scene. */
  const open = (): boolean => tab.visible() && !shell.clean() && document.hidden !== true;
  /** New lines are read as they come only where the list follows them. */
  const look = (): void => {
    // before the first snapshot the page does not know who looks
    if (!unread || store.phase() !== 'ready') return;
    if (open() && readEnd) unread.read();
    else unread.update();
  };
  const pops = news && mountSayPops(news.above, () => {
    if (shell.clean()) shell.setClean(false);
    shell.dock.show(JOURNAL_TAB);
    toEnd = true;
    refresh();
  });

  /** «Урон» under one's own hit; a replayed evening has nobody who rolls. */
  const damageButton = (e: RollEvent | null) => (e && news && table.rolls.damageOf(e)
    ? html`<button type="button" class="jr-reply jr-damage" title=${t('Бросить урон этой атаки')} @click=${(k: MouseEvent) => void table.rolls.damage(e, { shift: k.shiftKey, ctrl: k.ctrlKey, alt: k.altKey })}>${t('Урон')}</button>` : nothing);

  function bodyOf(l: Extract<LineView, { kind: 'msg' }>, roll: RollEvent | null) {
    const b = l.body;
    if (b.type === 'roll') {
      return html`<div class=${b.critical ? 'rl rl-critical' : 'rl'}><span class="tot">${b.total}</span><div>${b.critical
        ? html`<strong class="jr-critical">${t('Критическое попадание · d20: 20')}</strong>` : nothing}<b>${b.label}</b><small>${b.how}</small>${damageButton(roll)}${table.slots.rollLine?.(l.id) ?? nothing}</div></div>`;
    }
    if (b.type === 'cast') {
      return html`<span class="txt"><span class="glyph" style=${`color:${b.glyphColor}`}>${b.glyph}</span> ${b.text}</span>${b.note ? html`<small class="mut">${b.note}</small>` : nothing}${table.slots.castLine?.(l.id) ?? nothing}`;
    }
    if (b.type === 'picture' && b.asset === undefined) {
      return html`<button type="button" class="jr-handout" title=${t('Открыть текст')} @click=${() => table.picture.open(b)}>${b.title ? html`<b>${b.title}</b>` : nothing}<span>${b.text}</span></button>
        ${b.note ? html`<small class="mut">${b.note}</small>` : nothing}`;
    }
    if (b.type === 'picture') {
      return html`<button type="button" class="jr-pic" title=${t('Открыть картинку')} @click=${() => table.picture.open(b)}><img src=${(table.assetUrl ?? assetUrl)(b.asset!)} alt=${b.title || t('Картинка')} loading="lazy" decoding="async"></button>
        ${b.title ? html`<span class="txt">${b.title}</span>` : nothing}${b.note ? html`<small class="mut">${b.note}</small>` : nothing}`;
    }
    return html`<span class="txt">${b.text}</span>${b.note ? html`<small class="mut">${b.note}</small>` : nothing}${l.reply === undefined ? nothing
      : html`<button type="button" class="jr-reply" @click=${() => answer(l.reply!)}>${t('Ответить')}</button>`}${b.gift ? table.slots.giftLine?.(l.id) ?? nothing : nothing}`;
  }

  function line(l: LineView, at: number, roll: RollEvent | null) {
    const when = `${lineDay(at)}, ${lineTime(at)}`;
    if (l.kind !== 'msg') return html`<div class=${`msg ${l.kind}`} title=${when}>${l.text}</div>`;
    const side = (l.mine ? (gm ? ' gmm' : ' me') : '') + (l.named ? ' named' : '');
    return html`<div class=${`msg${side}`} style=${`--c:${l.color}`}><span class="jr-head"><b class="who">${l.who}</b><time title=${when}>${pick === 'picture' ? shelfDay(at) : lineTime(at)}</time>${gm && pick === 'picture'
      ? html`<button type="button" class="jr-forget" title=${FORGET} aria-label=${FORGET} @click=${() => void forget(l.id)}>×</button>` : nothing}</span>${bodyOf(l, roll)}</div>`;
  }

  function answer(whom: string): void {
    if (gm) names = [whom];
    else if (whom === '') {
      to = 'gm';
      names = [];
    } else if (store.campaign().policy.playerMessages) {
      to = 'player';
      names = [whom];
    } else {
      table.toast(t('Ведущий не разрешил игрокам писать друг другу.'));
      return;
    }
    refresh();
    host.querySelector<HTMLInputElement>('.say input')?.focus();
  }

  /** Whom this page can write to: the GM those on the line and the owners of characters, a player the GM and, when allowed, the others. */
  function hearers(): Hearer[] {
    const by = new Map<string, { to: string; names: string[] }>();
    const add = (name: string, also?: string): void => {
      const h = by.get(nameKey(name)) ?? { to: name, names: [name] };
      if (also !== undefined) h.names.push(also);
      by.set(nameKey(name), h);
    };
    if (gm) for (const r of store.roster()) add(r.name);
    if (gm || store.campaign().policy.playerMessages) for (const c of store.chars()) if (c.owner && (gm || !sameName(c.owner, store.me().name))) add(c.owner, c.name);
    return [...by.values(), ...(gm ? [] : [{ to: null, names: ['gm', 'dm', 'ведущий', 'ведущему', 'мастер', 'мастеру'] }])]; // lang: as is
  }

  const who = (): string => writer(store.me());
  /** `words`: the message without its command, as the journal will show it. */
  const keep = (text: string, rid?: string, words?: string): void => {
    if (news) keepDraft(news.tab, who(), { text, to, names, ...(rid === undefined ? {} : { sent: { rid, after: journal.entries().at(-1)?.id ?? '', ...(words === undefined || words === text ? {} : { words }) } }) });
  };
  /** Another player on the same page: his own draft, and nothing of the one before, whose draft is kept already. */
  function anew(): void {
    seat++;
    sending = slow = drafted = false;
    unsure = draft = null;
    to = 'all';
    names = [];
    find = '';
    const field = host.querySelector<HTMLInputElement>('.say input');
    if (field) field.value = '';
    pops?.clear();
    recall();
    refresh();
  }
  /** The choice of whom it is for was changed: the draft goes with it. */
  const chosen = (): void => {
    keep(host.querySelector<HTMLInputElement>('.say input')?.value ?? '');
    refresh();
  };
  /** Once, with the first snapshot: only then it is known who writes here. */
  function recall(): void {
    if (drafted || !news || store.phase() !== 'ready') return;
    drafted = true;
    const was = readDraft(news.tab, who());
    if (was === null) return;
    const me = store.me();
    if (arrived(was, journal.entries(), (e) => e.kind === 'say' && e.role === me.role && (me.role === 'gm' || sameName(e.by, me.name)))) {
      keepDraft(news.tab, who(), null);
      return;
    }
    draft = was;
    ({ to } = was);
    names = [...was.names];
    if (was.sent) {
      unsure = { what: JSON.stringify([was.text.trim(), to, names]), rid: was.sent.rid };
      table.toast(MAYBE_SENT_BEFORE);
    }
    refresh();
  }

  async function send(field: HTMLInputElement): Promise<void> {
    const typed = field.value.trim();
    if (!typed || sending) return;
    const cmd = sayCommand(typed, hearers(), gm ? null : store.char(store.mainChar() ?? '')?.name ?? null);
    if (cmd.kind === 'bad') {
      table.toast(cmd.why === 'command' ? COMMANDS : cmd.why === 'formula' ? t('После /r нужна формула, например /r 1d20+5')
        : cmd.why === 'deed' ? t('После /em нужен текст, например /em открывает дверь')
        : cmd.why === 'empty' ? t('После имени нужен текст, например /w Имя привет')
        : cmd.why === 'many' ? t`Не отправлено: под этим именем за столом не один человек. Напишите, кому: ${cmd.ways.map((w) => `/w ${w}`).join(t(' или '))}`
        : cmd.why === 'other' ? t`Не отправлено: ${cmd.name} и ${cmd.tag} за столом разные люди. Напишите, кому: ${cmd.ways.map((w) => `/w ${w}`).join(t(' или '))}`
        // of the others nothing is told, also not whether one goes by that name
        : !gm && !store.campaign().policy.playerMessages ? t('Не отправлено: ведущий не разрешил игрокам писать друг другу. Можно только ему: /w Ведущий текст')
        : t`Не отправлено: такого имени за столом нет. Можно: ${hearers().map((h) => h.to ?? t('Ведущий')).join(', ')}`);
      return;
    }
    if (cmd.kind === 'roll') {
      sending = true;
      const at = seat;
      const rolled = await table.rolls.free(cmd.formula, cmd.label, cmd.vis);
      if (at !== seat) return;
      sending = false;
      if (rolled.ok && field.value.trim() === typed) field.value = '';
      keep(field.value);
      return;
    }
    // a whisper goes to the one named, and the choice under the field stays as it is
    const line: { text: string; to: SayTo; names: string[] } = cmd.kind === 'say' ? { text: cmd.text, to, names: [...names] }
      : { text: cmd.text, to: cmd.to === null ? 'gm' : gm ? 'all' : 'player', names: cmd.to === null ? [] : [cmd.to] };
    sending = true;
    const whom = line.names;
    const what = JSON.stringify([typed, to, names]);
    const rid = unsure?.what === what ? unsure.rid : newId();
    const at = seat;
    const late = setTimeout(() => {
      if (at !== seat) return;
      slow = true;
      refresh();
    }, SLOW_MS);
    // a name asked for: the line goes once it is known whose page this is, and only when its writer stayed
    if (store.renaming() !== null) {
      const former = store.me().name;
      await store.named();
      if (at !== seat) {
        clearTimeout(late);
        table.toast(leftBehind(former, store.me().name));
        return;
      }
    }
    const from = who();
    keep(typed, rid, line.text);
    const res = await journal.say(line.text, line.to, whom, rid);
    clearTimeout(late);
    if (at !== seat) {
      // the field is another's by now: only the draft of the one who wrote it learns how it ended
      const was = news ? readDraft(news.tab, from) : null;
      if (was?.sent?.rid !== rid) return;
      if (res.ok) keepDraft(news!.tab, from, null);
      else if (res.code !== 'timeout') keepDraft(news!.tab, from, { text: was.text, to: was.to, names: was.names });
      return;
    }
    sending = false;
    unsure = !res.ok && res.code === 'timeout' ? { what, rid } : null;
    if (slow) {
      slow = false;
      refresh();
    }
    if (!res.ok) {
      if (res.code !== 'timeout') keep(field.value);
      table.toast(res.code === 'timeout' ? MAYBE_SENT : t`Не отправлено: ${refusalText(res)}`);
      return;
    }
    // the field may hold a new draft by now; only the sent text goes
    if (field.value.trim() === typed) field.value = '';
    keep(field.value);
    // only the GM's page knows who is on the line
    const away = gm ? whom.filter((name) => !store.roster().some((r) => sameName(r.name, name))) : [];
    if (away.length > 0) table.toast(t`Сейчас не на связи: ${away.join(', ')}. Сообщение ждёт в журнале`);
    // what one wrote is in view, whatever was looked for
    find = '';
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
    const { policy } = store.campaign();
    const direct = !gm && policy.playerMessages;
    if (!gm && to === 'player' && !direct) {
      // a private draft stays private when the GM takes the choice away
      to = 'gm';
      names = [];
    }
    const choice = (v: SayTo, label: string) => html`<button type="button" aria-pressed=${String(to === v)} @click=${() => {
      to = v;
      names = [];
      chosen();
    }}>${label}</button>`;
    const choose = (name: string) => {
      if (gm) names = names.some((n) => sameName(n, name)) ? names.filter((n) => !sameName(n, name)) : [...names, name];
      else if (to === 'player' && names.some((n) => sameName(n, name))) {
        // as above: what was meant for one stays private until «Всем» is pressed
        to = 'gm';
        names = [];
      } else {
        to = 'player';
        names = [name];
      }
      chosen();
    };
    // the GM: those on the line; a player: the owners of the characters this page holds, himself left out
    const me = store.me().name;
    const players = gm ? store.roster().map((r) => r.name)
      : direct ? [...new Map(store.chars().flatMap((c) => (c.owner && !sameName(c.owner, me) ? [[nameKey(c.owner), c.owner] as const] : []))).values()] : [];
    // one who left stays while chosen, so that he can be taken out; whether anybody plays under it is the server's to say
    for (const n of names) if (!players.some((x) => sameName(x, n))) players.push(n);
    const named = (n: string) => html`<button type="button" aria-pressed=${String(names.some((x) => sameName(x, n)))}
      title=${authorOf(n)?.name ?? n} @click=${() => choose(n)}>${n}</button>`;
    const everyone = html`<button type="button" aria-pressed=${String(names.length === 0)} @click=${() => {
      names = [];
      chosen();
    }}>${t('Всем')}</button>`;
    const authorOf = authorsOf(store.chars());
    return html`<div class="say">
      <input class=${names.length > 0 || to === 'gm' ? 'f jr-private' : 'f'} type="text" enterkeyhint="send" maxlength=${LIMITS.sayText}
        placeholder=${names.length > 0 ? t`Лично: ${names.join(', ')}. Enter — отправить` : t('Сообщение. Enter — отправить')} aria-label=${t('Сообщение в журнал')}
        @input=${(e: Event) => keep((e.currentTarget as HTMLInputElement).value)}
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
      <span class=${players.length > 0 ? 'sh-seg jr-to' : 'sh-seg'} role="group" aria-label=${t('Кому')}>${gm
        ? html`${everyone}${repeat(players, (n) => n, named)}`
        : html`${choice('all', t('Всем'))}${choice('gm', t('Ведущему'))}${repeat(players, (n) => n, named)}`}</span>
      ${!gm && to === 'player' ? html`<small class="jr-gm-sees" role="status">${t('Ведущий тоже видит это сообщение')}</small>` : nothing}
    </div>`;
  };

  /** The lines of the picked kind with the words looked for, each with its time. */
  const shown = (): { long: boolean; list: Array<{ at: number; view: LineView; roll: RollEvent | null }> } => {
    const entries = journal.entries();
    const views = cache.lines(entries, authors, ctx);
    const list = entries.flatMap((e, i) => (picked(e, pick) && !isEmpty(views[i]!) ? [{ at: e.at, view: views[i]!, roll: e.kind === 'roll' ? e.roll : null }] : []));
    const long = list.length >= SEARCH_FROM;
    return { long, list: long && find ? list.filter((l) => finds(find, [said(l.view)])) : list };
  };
  const forget = async (id: string): Promise<void> => {
    const r = await table.store.wire.request('picture:forget', { id });
    if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
  };
  const save = (): void => {
    const at = Date.now();
    if (!download({ name: journalFile(at), text: journalText(document.title, shown().list), type: 'text/plain;charset=utf-8' })) table.toast(t('Браузер не дал сохранить файл'));
  };

  const template = () => {
    const { long, list } = shown();
    return html`<div class="jr" data-role=${gm ? 'gm' : 'player'}>
      <div class="jr-bar"><span class="sh-seg jr-pick" role="group" aria-label=${t('Что показать')}>${PICKS.map((p) => html`<button type="button" aria-pressed=${String(pick === p)}
        @click=${() => { pick = p; toEnd = true; refresh(); }}>${pickLabel(p)}</button>`)}</span>
        <button type="button" class="sh-chip jr-save" ?disabled=${list.length === 0} title=${t('Строки, которые сейчас в списке, одним текстовым файлом')} @click=${save}>${t('Скачать')}</button>
        ${gm ? html`<button type="button" class="sh-chip" @click=${() => void toggleService()}>${journal.service() ? SERVICE_OFF : SERVICE_ON}</button>` : nothing}
        ${long ? html`<input class="f jr-find" type="search" autocomplete="off" aria-label=${t('Найти в журнале')} placeholder=${t('Найти в журнале')} .value=${find}
          @input=${(e: Event) => { find = (e.currentTarget as HTMLInputElement).value; toEnd = true; refresh(); }}>` : nothing}</div>
      <div class=${pick === 'picture' ? 'msgs jr-shelf' : 'msgs'} role="log" aria-live="polite" @scroll=${(e: Event) => {
        const box = e.currentTarget as HTMLElement;
        // another size came first: the browser's own correction, not the reader, who stays at the end (`settle`)
        if (readEnd && size !== '' && sizeOf(box) !== size) return;
        readTop = num(box.scrollTop);
        const was = readEnd;
        readEnd = atBottom(box);
        if (readEnd && !was) look();
      }}>
        ${list.length === 0 ? html`<div class="msg sys jr-empty">${long && find.trim() ? t('Ничего не нашлось.') : pick === 'all' ? EMPTY : NONE}</div>` : nothing}
        ${repeat(list, (l) => l.view.id, (l) => line(l.view, l.at, l.roll))}
      </div>
      ${slow ? html`<p class="jr-slow" role="status">${t('Отправляю… сервер пока не ответил')}</p>` : nothing}
      ${sayRow()}
    </div>`;
  };

  function paint(): void {
    queued = false;
    if (dead || !tab.visible()) return;
    // read again here too: a rename or a watcher becoming a player changes the viewer without a change of characters
    authors = authorsKey();
    render(template(), host);
    const field = host.querySelector<HTMLInputElement>('.say input');
    if (draft !== null && field) {
      if (field.value === '') field.value = draft.text;
      draft = null;
    }
    const box = host.querySelector<HTMLElement>('.msgs');
    if (box) {
      // the same list every time (`observe` again would report it again)
      if (box !== watched) sizes?.observe(box);
      watched = box;
      if (toEnd || readEnd) {
        box.scrollTop = num(box.scrollHeight);
        readTop = num(box.scrollTop);
        readEnd = true;
      } else if (restore) box.scrollTop = readTop;
    }
    toEnd = false;
    restore = false;
    // one's own message went, or the opened list came to its end: what waited is in view
    if (unread && unread.count() > 0) look();
  }

  /** The page turned, or its window changed: who read at the end reads at the end; a place further up the browser keeps. */
  function settle(): void {
    const box = host.querySelector<HTMLElement>('.msgs');
    if (dead || !box || num(box.clientHeight) === 0) return;
    size = sizeOf(box);
    if (!readEnd) return;
    box.scrollTop = num(box.scrollHeight);
    readTop = num(box.scrollTop);
  }

  function refresh(): void {
    if (queued || dead) return;
    queued = true;
    requestAnimationFrame(paint);
  }

  const offJournal = journal.onChange(() => {
    look();
    refresh();
  });
  const offLine = journal.onLine((e) => {
    if (unread && e.kind === 'picture' && store.phase() === 'ready') {
      unread.seen(e);
      look();
    }
    if (!pops || store.phase() !== 'ready' || !isPrivate(e, store.me()) || (open() && readEnd)) return;
    const l = lineView(e, ctx());
    if (l.kind === 'msg' && l.body.type === 'text') pops.show({ who: l.who, color: l.color, note: l.body.note ?? '', text: l.body.text });
  });
  const offMe = store.on('me', anew);
  const offWho = store.on(['phase', 'selection'], () => {
    recall();
    look();
  });
  const offRolls = news ? table.rolls.onChange(refresh) : () => {};
  const offRoster = store.on('roster', () => gm && refresh());
  // whether players may write to each other
  const offPolicy = store.on('campaign', () => !gm && refresh());
  document.addEventListener('visibilitychange', look);
  shell.onChange(() => !dead && look());
  // names and colours of the authors come from the characters this page holds; moves are another topic
  const offStore = store.on(['chars', 'tokens', 'phase'], () => {
    const next = authorsKey();
    if (next === authors) return;
    authors = next;
    refresh();
  });
  tab.onShow(() => {
    restore = true;
    // opened is read, wherever the list was left
    if (store.phase() === 'ready' && open()) unread?.read();
    pops?.clear();
    refresh();
  });
  recall();
  paint();

  return {
    host,
    refresh,
    dispose() {
      dead = true;
      offJournal();
      offLine();
      offMe();
      offWho();
      offRoster();
      offRolls();
      offPolicy();
      document.removeEventListener('visibilitychange', look);
      pops?.clear();
      offStore();
      sizes?.disconnect();
      render(nothing, host);
    },
  };
}
