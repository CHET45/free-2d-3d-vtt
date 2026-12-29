// The dock tab «Записи» (the approved mockup's #p-rec): the quick note field on top, the four
// sections «Люди и существа · Дневник · Инвентарь · Страницы», cards that open on a click on their head. The quick note
// line over the bottom panel (#quick, :272; the key N) and «Записать» on a figurine (right click) write into
// the same records. Whose records: a player's own character (the figurine they play, else their main one); for the GM
// the selected figurine's character, else the one shown last. Model, visibility and ops are shared (shared/sheet-ops.ts);
// the session being played and the ops of the quick note and of a card are engine/table/state/records.ts.
//
// Privacy: a player's quick line goes only into their own «только мне» entry; the GM writes into
// somebody's sheet, so what he writes there — N, «Записать», «+» — takes the readers he picked, «только мне» (his own,
// which the owner never reads) until he picks another, and every toast names who will read it. Ruling M10: on a sheet
// with an owner the GM's visibility switch offers only what the server allows (gmVisAllowed).
// Cost: the tab draws only on its own data (no redraw while figurines move), only the section on the screen, and looks
// up mentions for open cards only; the pieces of «@» links are cached per list of cards.

import './records.css';
import { html, nothing, render } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { keyed } from 'lit-html/directives/keyed.js';
import { ref } from 'lit-html/directives/ref.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { colorHexForName } from '../../../shared/figure.ts';
import { nameKey, newId } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Attitude, DiaryEntry, Id, Item, ItemPlace, Page, Person, Records, Vis, Visible } from '../../../shared/model.ts';
import { gmVisAllowed, invVis } from '../../../shared/sheet.ts';
import { itemActive } from '../../../shared/sheet-calc.ts';
import type { CharView } from '../../../shared/view.ts';
import type { CatalogItem } from '../../../shared/objects/traits/jjk/construct.ts';
import { STASH_PLACE } from '../../../shared/objects/traits/jjk/stash.ts';
import { icon } from '../../shell/icons.ts';
import { pointAnchor } from './at-point.ts';
import type { DockTab } from '../../shell/dock.ts';
import { keepLine, leftBehind, readLine, writer } from '../state/draft.ts';
import { finds, SEARCH_FROM } from '../state/find.ts';
import { addElement, patchElement, removeElement, setSheet } from '../state/edits.ts';
import { magicWords, statLabelsOf } from '../state/magic.ts';
import { attackRoll } from '../state/rolls.ts';
import type { CharEdit } from '../state/patch.ts';
import { parseText } from '../state/parse.ts';
import type { StoreDeps } from '../state/store.ts';
import {
  bonusText, clockTime, entryHead, mentionsOf, newEntry, nextSession, personFor, personHints, personLine, personsLeft, personOps, quickOps, readersText,
  sessionNow, splitMentions, type MentionPiece,
} from '../state/records.ts';
import type { Table } from '../table.ts';
import { errorText } from './errors.ts';
import { field } from './field.ts';
import { createGiving } from './give.ts';
import { itemGives } from './item-gives.ts';
import { rolling, sg } from './sheet-rolls.ts';
import { toPanel } from './to-panel.ts';
import { avatar, safeColor, twoStep } from './parts.ts';
import { mountView, type Tpl } from './view.ts';
import { isTouch } from '../../shell/phone.ts';
import { t } from '../../../shared/i18n.ts';

export type RecSection = 'people' | 'diary' | 'inv' | 'pages';

export interface RecordsTab {
  /** Shows the tab; `person` opens that card in «Люди и существа», `page` that page in «Страницы». */
  open(o?: { section?: RecSection; person?: Id; page?: Id }): void;
  /** The character whose records the tab, the quick note and «Записать» write into; null: none. */
  subject(): Id | null;
  /** A line of the quick note into the diary entry of the session being played. True once the server took it. */
  quick(text: string): Promise<boolean>;
  /** The line begun for the diary of the character on the screen: one for the field of the tab and for the key N. */
  line(): string;
  setLine(text: string): void;
  /** «Записать» for a figurine: a new card, or the card it made before, opened. */
  write(tokenId: Id): void;
  /** The menu of a figurine at a point of the screen (right click on it). */
  figurineMenu(tokenId: Id, clientX: number, clientY: number): void;
  /** The sheet of a figurine this page may read, as its menu opens it (a double click on it); false: it may not. */
  figurineSheet(tokenId: Id): boolean;
  /** Who reads what this page writes into the records: the GM's pick (default «только мне»); a player's own 'me'. */
  pick(): Vis;
  setPick(v: Vis): void;
  /** Told when the GM's pick changes (the quick note line shows it too). */
  onPick(fn: () => void): void;
  /** How many times the tab was drawn: tests and measurements. */
  paints(): number;
  refresh(): void;
}

export const RECORDS_TAB = 'records';
const SECTIONS: ReadonlyArray<readonly [RecSection, string]> = [['people', t('Люди и существа')], ['diary', t('Дневник')], ['inv', t('Инвентарь')], ['pages', t('Страницы')]];
const VIS_WORD: Record<Vis, string> = { me: t('только мне'), gm: t('ведущему'), party: t('партии') };
const VIS_ALL: readonly Vis[] = ['me', 'gm', 'party'];
const ATTITUDES: ReadonlyArray<readonly [Attitude, string]> = [['ally', t('союзник')], ['neutral', t('нейтрально')], ['enemy', t('враг')], ['unknown', t('неизвестно')]];
const ATTITUDE_WORD = Object.fromEntries(ATTITUDES) as Record<Attitude, string>;
const PLACES: ReadonlyArray<readonly [ItemPlace, string]> = [['body', t('на себе')], ['hands', t('в руках')], ['bag', t('в сумке')], ['home', t('дома')], ['own', t('своё')], ['stash', t('в тайнике')]];
const PLACE_WORD = Object.fromEntries(PLACES) as Record<ItemPlace, string>;
const VIS_HINT = t('«Только мне» не видит никто, кроме вас, даже на экране ведущего. Файл персонажа лежит на компьютере ведущего, и открыть его он технически может.');
const GM_VIS_HINT = t('Видимость выбирает автор: ведущий не открывает шире и не прячет от владельца запись, которую писал не он. «Только мне» ведущего не видит никто, кроме него.');
const PICK_HINT = t('Кто увидит то, что вы пишете здесь: быструю запись, «Записать» и новые карточки, записи, страницы');
const PREVIEW = 160;
/** What a long entry of the diary shows while it is closed: so many quick lines, and the text by its first lines (records.css). */
const ENTRY_LINES = 3;
const longEntry = (e: DiaryEntry): boolean => e.quick.length > ENTRY_LINES || e.text.length > 300 || e.text.split('\n').length > 5;

const visChip = (v: Vis): Tpl => html`<span class=${`sh-chip rec-vis-${v}`}>${VIS_WORD[v]}</span>`;

/** A session number as typed: empty is none; a whole number within LIMITS.session. */
export function parseSession(text: string): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isInteger(n) && n >= LIMITS.session[0] && n <= LIMITS.session[1] ? n : undefined;
}

export function mountRecords(host: HTMLElement, table: Table, dockTab: DockTab, tab: StoreDeps['tab']): RecordsTab {
  const { store, ctx } = table;
  const shell = ctx.ui.shell;
  const gm = table.role === 'gm';
  let section: RecSection = 'people';
  /** What is looked for in the section on the screen, when it is long. */
  let find = '';
  /** What the words found since they were typed: a thing renamed meanwhile does not leave from under the hand. */
  const found = new Set<Id>();
  const seek = (words: string): void => {
    find = words;
    found.clear();
  };
  /** Ids of the cards, entries, items and pages shown open. */
  const opened = new Set<Id>();
  /** Ids of the long entries of the diary read whole without being opened. */
  const whole = new Set<Id>();
  /** The GM's character shown last. */
  let last: Id | null = null;
  /** An element to bring into view and focus after the next paint. */
  let reveal: { id: Id; focus: string | null } | null = null;
  /** The GM's readers for what he writes; a player's page never changes it. */
  let gmPick: Vis = 'me';
  const pickListeners: Array<() => void> = [];
  let painted = 0;
  /** One more with every other player on the page. */
  let seat = 0;
  /** The pieces of a text with «@» links, per list of cards (a new list comes with every change of the character). */
  const pieces = new WeakMap<readonly Person[], Map<string, MentionPiece[]>>();
  const { el: anchor, put: putAnchor } = pointAnchor(ctx.ui.hud);

  const alive = (id: Id | null): Id | null => (id !== null && store.char(id) ? id : null);

  function own(): Id | null {
    const caster = store.activeCaster();
    const tok = caster === null ? undefined : store.token(caster);
    const mine = (id: Id | undefined) => (id !== undefined && store.char(id)?.view === 'sheet' ? id : null);
    return mine(tok?.char) ?? mine(store.mainChar() ?? undefined) ?? mine(store.myChars()[0]?.id);
  }

  function subject(): Id | null {
    if (!gm) return own();
    const sel = store.selection();
    const tok = sel === null ? undefined : store.token(sel);
    if (tok) last = tok.char;
    return alive(last);
  }

  const recordsOf = (id: Id): Records | null => {
    const c = store.char(id);
    return c && 'records' in c && c.records ? c.records : null;
  };
  const canWrite = (id: Id): boolean => store.char(id)?.view !== 'card' && store.access(id) !== 'none';
  const send = (id: Id, edit: CharEdit) => store.patchChar(id, edit);
  const ownerOf = (id: Id): string | null => store.char(id)?.owner ?? null;
  /**
   * Whether this page writes a character's records as the GM: on the GM's page, a character it gets at the GM's level. One
   * it gets as its owner's sheet (the workshop's own character in the GM's view) is written as its owner, by their rules.
   */
  const gmOf = (id: Id): boolean => gm && store.char(id)?.view === 'gm';
  /** The author of this page's items in a character's inventory: the GM, else the owner of a sheet the page edits as theirs. */
  const me = (id: Id): string => (gmOf(id) ? '' : nameKey(gm ? ownerOf(id) ?? '' : store.me().name));
  /** The visibility what this page writes takes: the GM's pick; a player's own default ('me'). null: the page's own. */
  const writeVis = (id: Id | null): Vis => ((id === null ? gm : gmOf(id)) ? gmPick : 'me');
  const readers = (id: Id): string => readersText(writeVis(id), gmOf(id), ownerOf(id));

  function setPick(v: Vis): void {
    if (!gm || v === gmPick) return;
    gmPick = v;
    for (const fn of pickListeners) fn();
    view.refresh();
  }

  function toggle(id: Id): void {
    if (opened.has(id)) opened.delete(id);
    else opened.add(id);
    view.refresh();
  }

  function show(o: { section?: RecSection; person?: Id; page?: Id; focus?: string } = {}): void {
    seek('');
    if (o.section) section = o.section;
    if (o.person) {
      section = 'people';
      opened.add(o.person);
      reveal = { id: o.person, focus: o.focus ?? null };
    }
    if (o.page) {
      section = 'pages';
      opened.add(o.page);
      reveal = { id: o.page, focus: o.focus ?? null };
    }
    if (!dockTab.visible()) shell.dock.show(dockTab.id);
    view.refresh();
  }

  function line(): string {
    const id = subject();
    const rec = id === null ? null : recordsOf(id);
    return id === null || !rec ? '' : readLine(tab, writer(store.me()), id, rec.diary);
  }
  function setLineOf(id: Id, text: string): void {
    keepLine(tab, writer(store.me()), id, text);
    const input = id === subject() ? host.querySelector<HTMLInputElement>('.rec-qin') : null;
    if (input && input.value !== text) input.value = text;
  }
  const setLine = (text: string): void => {
    const id = subject();
    if (id !== null) setLineOf(id, text);
  };

  async function quick(text: string): Promise<boolean> {
    // a name asked for: the line goes once it is known whose page this is, and only when its writer stayed
    if (store.renaming() !== null) {
      const here = seat;
      const former = store.me().name;
      await store.named();
      if (here !== seat) {
        table.toast(leftBehind(former, store.me().name));
        return false;
      }
    }
    const id = subject();
    const rec = id === null ? null : recordsOf(id);
    if (id === null || !rec || !canWrite(id)) {
      table.toast(t('Быстрая запись: нет персонажа, в чей дневник писать'));
      return false;
    }
    // a player's line goes only into an entry of their own «только мне»; the GM's only into one of the readers he picked
    const only = writeVis(id);
    const r = quickOps(rec.diary, text, table.now(), newId, only, store.campaign().session);
    if (!r) return false;
    const from = writer(store.me());
    const at = seat;
    keepLine(tab, from, id, text, rec.diary);
    // not optimistic: the line is said to be written once the server took it, and stays in the field when it did not
    const res = await store.wire.request('char:patch', { id, set: { ops: r.ops } });
    if (!res.ok) {
      table.toast(t`Не записано: ${errorText(res)}`);
      return false;
    }
    // it is another player's page by now: the line of the one who wrote it alone goes
    if (at !== seat) {
      keepLine(tab, from, id, '');
      return true;
    }
    setLineOf(id, '');
    const where = gm ? t`в дневник «${store.char(id)?.name ?? ''}», сессия ${r.session}` : t`в дневник сессии ${r.session}`;
    table.toast(t`Записано ${where} — ${readersText(only, gmOf(id), ownerOf(id))}`);
    return true;
  }

  function write(tokenId: Id): void {
    const tok = store.token(tokenId);
    const ch = tok ? store.char(tok.char) : undefined;
    const id = subject();
    const rec = id === null ? null : recordsOf(id);
    if (!tok || !ch) return;
    if (id === null || !rec || !canWrite(id)) {
      table.toast(gm ? t('Выберите фигурку, в чьи записи писать') : t('Записать: нет персонажа, в чьи записи писать'));
      return;
    }
    const name = store.nameOf(tokenId) || ch.name;
    const figure = { char: ch.id, name, labelled: tok.label !== null, of: ch.name, others: store.tokensOf(ch.id).flatMap((x) => (x.id === tokenId ? [] : store.nameOf(x.id))) };
    const found = personFor(rec.people, figure);
    if (found) {
      show({ person: found.id });
      return;
    }
    const left = personsLeft(rec.people, figure);
    if (left.length > 0) askWhich(id, name, left, personHints(left, rec.people), () => writeNew(id, rec, ch, name));
    else writeNew(id, rec, ch, name);
  }

  /** The figurine may be one written down under another name: its card takes the new one, or it gets a card of its own. */
  function askWhich(id: Id, name: string, left: readonly Person[], hints: readonly string[], fresh: () => void): void {
    const pick = (run: () => void) => (): void => {
      shell.pop.close();
      if (canWrite(id)) run();
    };
    shell.pop.open(anchor, () => html`<h6>${name.toLocaleUpperCase('ru')}</h6>
      <p class="sh-pop-hint">${t('В записях уже есть карточка такого существа. Это оно под новым именем?')}</p>
      <div class="rec-which">${left.map((p, i) => html`<button type="button" class="sh-row" role="menuitem" @click=${pick(() => {
        const now = name.trim().slice(0, LIMITS.shortText);
        send(id, patchElement('people', p.id, { name: now }));
        table.toast(t`Карточка «${p.name}» теперь «${now}»`);
        show({ person: p.id });
      })}>${icon('book')}<span>${t`Да, это «${p.name}»`}${hints[i] ? html` <small>${hints[i]}</small>` : nothing}</span></button>`)}</div>
      <button type="button" class="sh-row" role="menuitem" @click=${pick(fresh)}>${icon('pencil')}${t('Нет, новая карточка')}</button>`, { label: t('Записать') });
  }

  function writeNew(id: Id, rec: Records, ch: CharView, name: string): void {
    const pid = newId();
    send(id, { ops: personOps({ char: ch.id, name, portrait: ch.portrait }, sessionNow(rec.diary, table.now(), store.campaign().session), pid, gmOf(id) ? gmPick : undefined) });
    table.toast(t`Карточка «${name}» записана — ${readers(id)}`);
    show({ person: pid });
  }

  const reads = (charId: Id): boolean => gm || store.myChars().some((c) => c.id === charId);
  function figurineSheet(tokenId: Id): boolean {
    const charId = store.token(tokenId)?.char;
    if (charId === undefined || shell.clean() || !reads(charId)) return false;
    store.select(tokenId);
    table.openSheet({ char: charId, token: tokenId });
    return true;
  }

  function figurineMenu(tokenId: Id, x: number, y: number): void {
    // the clean scene shows nothing over the scene
    if (!store.token(tokenId) || shell.clean()) return;
    putAnchor(x, y);
    const menu = { at: anchor, close: () => shell.pop.close(), redraw: () => shell.pop.refresh() };
    const charId = store.token(tokenId)!.char;
    shell.pop.open(anchor, () => {
      const many = table.slots.figurineMany?.(tokenId) ?? null;
      const rows = table.slots.figurineRows?.(tokenId, menu) ?? nothing;
      return html`${many === null ? nothing : html`<h6>${many.toLocaleUpperCase('ru')}</h6>${rows}`}
      <h6>${store.nameOf(tokenId).toLocaleUpperCase('ru')}</h6>
      ${reads(charId) ? html`<button type="button" class="sh-row" role="menuitem" @click=${() => {
        shell.pop.close();
        figurineSheet(tokenId);
      }}>${icon('sheet')}${t('Открыть лист')}</button>` : nothing}
      ${table.slots.figurineOwn?.(tokenId, menu) ?? nothing}
      ${many === null ? rows : nothing}
      <button type="button" class="sh-row" role="menuitem" title=${t('Карточка в «Люди и существа»: новая или уже записанная')} @click=${() => {
        shell.pop.close();
        write(tokenId);
      }}>${icon('book')}${t('Записать')}</button>`;
    }, { label: t('Фигурка') });
  }

  // ── pieces ──

  /** The visibility of an element: a player picks any; the GM on a sheet with an owner only what M10 leaves him. */
  function visSeg(id: Id, e: Visible, pick: (v: Vis) => void): Tpl {
    const owned = ownerOf(id) !== null;
    const allowed = (v: Vis) => !gmOf(id) || gmVisAllowed(e, v, owned);
    const limited = gmOf(id) && VIS_ALL.some((v) => !allowed(v));
    return html`<span class="sh-seg rec-vis" role="group" aria-label=${t('Кто видит')} title=${limited ? GM_VIS_HINT : VIS_HINT}>${VIS_ALL.map((v) => html`<button type="button"
      aria-pressed=${String(e.vis === v)} ?disabled=${!allowed(v)} @click=${() => e.vis !== v && pick(v)}>${VIS_WORD[v]}</button>`)}</span>`;
  }

  /** Who sees the author's own items: the GM's are never «только мне» (his items are for him and the owner). */
  function invSeg(id: Id, cur: Vis): Tpl {
    const options: readonly Vis[] = gmOf(id) ? ['gm', 'party'] : VIS_ALL;
    return html`<span class="sh-seg rec-invvis" role="group" aria-label=${t('Кто видит мои предметы')} title=${VIS_HINT}>${options.map((v) => html`<button type="button"
      aria-pressed=${String(cur === v)} @click=${() => cur !== v && send(id, setSheet({ inventoryVis: v }))}>${VIS_WORD[v]}</button>`)}</span>`;
  }

  /** The GM's pick of readers (the tab's line and the quick note line show the same). */
  const pickSeg = (): Tpl => html`<span class="sh-seg rec-pick" role="group" aria-label=${t('Кто увидит мои записи')} title=${PICK_HINT}>${VIS_ALL.map((v) => html`<button
    type="button" aria-pressed=${String(gmPick === v)} @click=${() => setPick(v)}>${VIS_WORD[v]}</button>`)}</span>`;

  const textField = (label: string, value: string, max: number, commit: (v: string) => void, o: { area?: boolean; required?: boolean; placeholder?: string; disabled?: boolean; cls?: string } = {}) => {
    const f = field<string>({
      value,
      // a text keeps its lines and spaces as typed; a one-line field is trimmed
      parse: (t) => (o.area ? t.slice(0, max) : parseText(t, { max, required: o.required === true })),
      commit,
      debounce: o.area ? 600 : undefined,
    });
    return o.area
      ? html`<textarea class=${`rec-f ${o.cls ?? ''}`} aria-label=${label} placeholder=${o.placeholder ?? nothing} maxlength=${max} ?disabled=${o.disabled ?? false} ${f}></textarea>`
      : html`<input class=${`rec-f ${o.cls ?? ''}`} aria-label=${label} placeholder=${o.placeholder ?? label} maxlength=${max} ?disabled=${o.disabled ?? false} ${f}>`;
  };

  const sessionField = (value: number | null, commit: (v: number | null) => void) => html`<label class="rec-num"><span class="mut">${t('Сессия')}</span><input class="rec-f"
    inputmode="numeric" aria-label=${t('Сессия')} placeholder="—" ${field<number | null>({ value, format: (v) => (v === null ? '' : String(v)), parse: parseSession, commit })}></label>`;

  function piecesOf(text: string, people: readonly Person[]): MentionPiece[] {
    let byText = pieces.get(people);
    if (!byText) pieces.set(people, (byText = new Map()));
    let p = byText.get(text);
    if (!p) byText.set(text, (p = splitMentions(text, people.map((x) => x.name))));
    return p;
  }

  /** A text with «@Имя» links to the cards. */
  function withMentions(text: string, people: readonly Person[]): Tpl {
    return html`${piecesOf(text, people).map((p) => (typeof p === 'string' ? p : html`<button type="button" class="rec-at" @click=${(e: Event) => {
      e.stopPropagation();
      const card = people.find((x) => x.name === p.name);
      if (card) show({ person: card.id });
    }}>${p.at}</button>`))}`;
  }

  function face(p: Person): Tpl {
    const ch = p.char === null ? undefined : store.char(p.char);
    const color = ch ? safeColor(ch.look.color) : colorHexForName(p.name);
    return avatar({ name: p.name, portrait: p.portrait, look: { color } } as Pick<CharView, 'name' | 'portrait' | 'look'>, 30, table.assetUrl);
  }

  /** «показать на сцене»: the figurine is looked up at the press, so a figurine moving draws nothing here. */
  function showOnScene(char: Id): void {
    const tok = store.tokensOf(char)[0];
    if (tok) table.focusToken(tok.id);
    else table.toast(t('Этой фигурки сейчас нет на сцене'));
  }

  function personItem(id: Id, rec: Records, p: Person, live: boolean): Tpl {
    const open = opened.has(p.id);
    const patch = (set: Partial<Person>) => send(id, patchElement('people', p.id, set));
    const line = personLine(p);
    return html`<div class=${classMap({ 'rec-item': true, x: true, open })} data-id=${p.id}>
      <button type="button" class="rec-t" aria-expanded=${String(open)} @click=${() => toggle(p.id)}>${face(p)}<b class="rec-n">${p.name}</b>${html`<span class="sh-chip">${ATTITUDE_WORD[p.attitude]}</span>`}${visChip(p.vis)}</button>
      ${line ? html`<div class="rec-line">${line}</div>` : nothing}
      ${open
        ? html`<div class="rec-more">
            ${live ? html`<div class="rec-ln">${textField(t('Имя'), p.name, LIMITS.shortText, (name) => patch({ name }), { required: true, cls: 'rec-name' })}</div>` : nothing}
            ${textField(t('Заметки'), p.notes, LIMITS.personNotes, (notes) => patch({ notes }), { area: true, disabled: !live, placeholder: t('Что о нём известно') })}
            ${live
              ? html`<div class="rec-ln rec-pair">${textField(t('Кто это'), p.who, LIMITS.who, (who) => patch({ who }))}${textField(t('Где и когда встретил'), p.met, LIMITS.met, (met) => patch({ met }))}</div>
                  <div class="rec-ln">${sessionField(p.session, (session) => patch({ session }))}<span class="sh-seg rec-att" role="group" aria-label=${t('Отношение')}>${ATTITUDES.map(([a, w]) => html`<button type="button" aria-pressed=${String(p.attitude === a)}
                    @click=${() => p.attitude !== a && patch({ attitude: a })}>${w}</button>`)}</span></div>
                  <div class="rec-ln">${visSeg(id, p, (vis) => patch({ vis }))}</div>`
              : nothing}
            <div class="rec-ln">
              ${mentionsOf(rec.diary, p.name).map((e) => html`<span class="sh-chip">${t`упоминается: Дневник${e.session === null ? '' : t`, сессия ${e.session}`}`}</span>`)}
              ${p.char !== null ? html`<button type="button" class="sh-chip" @click=${() => showOnScene(p.char as Id)}>${t('показать на сцене')}</button>` : nothing}
              ${live ? html`<span class="sp"></span>${twoStep(t('Убрать'), t('Убрать карточку?'), () => send(id, removeElement('people', p.id)), { cls: 'small' })}` : nothing}
            </div>
          </div>`
        : nothing}
    </div>`;
  }

  function entryItem(id: Id, rec: Records, e: DiaryEntry, live: boolean): Tpl {
    const open = opened.has(e.id);
    const patch = (set: Partial<DiaryEntry>) => send(id, patchElement('diary', e.id, set));
    // a diary of a year is a list to look through: a long entry shows its beginning; what was looked for is seen whole
    const long = !open && !(find.trim() && rec.diary.length >= SEARCH_FROM) && longEntry(e);
    const cut = long && !whole.has(e.id);
    const quick = cut ? e.quick.slice(0, ENTRY_LINES) : e.quick;
    const turn = () => {
      if (!cut) reveal = { id: e.id, focus: null };
      if (cut) whole.add(e.id);
      else whole.delete(e.id);
      view.refresh();
    };
    return html`<div class=${classMap({ 'rec-item': true, x: true, open })} data-id=${e.id}>
      <button type="button" class="rec-t" aria-expanded=${String(open)} @click=${() => toggle(e.id)}><b class="rec-n">${entryHead(e)}</b>${visChip(e.vis)}</button>
      ${e.quick.length || (e.text && !open)
        ? html`<div class="rec-body">${repeat(quick, (q, i) => `${q.at}:${i}`, (q) => html`<div class="rec-q"><span class="mut">${clockTime(q.at)}</span> ${withMentions(q.text, rec.people)}</div>`)}
            ${e.text && !open ? html`<div class=${cut ? 'rec-text rec-start' : 'rec-text'}>${withMentions(e.text, rec.people)}</div>` : nothing}
            ${long ? html`<button type="button" class="rec-whole" aria-expanded=${String(!cut)} @click=${turn}>${cut ? t('Показать целиком') : t('Свернуть')}</button>` : nothing}</div>`
        : nothing}
      ${open
        ? html`<div class="rec-more">
            ${live
              ? html`<div class="rec-ln">${sessionField(e.session, (session) => patch({ session }))}
                  <label class="rec-date"><span class="mut">${t('Дата')}</span>${textField(t('Дата'), e.date, LIMITS.date, (date) => patch({ date }), { placeholder: t('ГГГГ-ММ-ДД') })}</label></div>
                  <div class="rec-ln">${textField(t('Заголовок'), e.title, LIMITS.title, (title) => patch({ title }), { placeholder: t('Заголовок') })}</div>`
              : nothing}
            ${textField(t('Текст записи'), e.text, LIMITS.pageText, (text) => patch({ text }), { area: true, disabled: !live, placeholder: t('Что было. «@Имя» ставит ссылку на карточку') })}
            ${live
              ? html`<div class="rec-ln">${visSeg(id, e, (vis) => patch({ vis }))}<span class="sp"></span>${twoStep(t('Убрать'), t('Убрать запись?'), () => send(id, removeElement('diary', e.id)), { cls: 'small' })}</div>`
              : nothing}
          </div>`
        : nothing}
    </div>`;
  }

  /** The things a stored item may stand for on the table (the catalog of «Созидание»), asked once when first needed. */
  let models: CatalogItem[] | null = null;
  let askingModels = false;
  const modelList = (): CatalogItem[] => {
    if (models === null && !askingModels) {
      askingModels = true;
      void store.wire.request<{ items: CatalogItem[] }>('construct:list', {}).then((res) => {
        models = res.ok ? res.items : [];
        view.refresh();
      });
    }
    return models ?? [];
  };
  /** «Модель на столе» of an item kept in a technique's stash: what an ability that takes it out puts into the hand. */
  const modelRow = (it: Item, live: boolean, patch: (set: Partial<Item>) => void): Tpl => {
    const list = modelList();
    const now = it.thing ?? '';
    const known = now === '' || list.some((m) => m.id === now);
    return html`<label class="rec-ln" title=${t('Что появится в руке, когда способность достанет предмет из тайника')}><span class="mut">${t('Модель на столе')}</span>
      <select class="rec-f" aria-label=${t('Модель на столе')} ?disabled=${!live} @change=${(e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        patch({ thing: v === '' ? null : v });
      }}>
        <option value="" ?selected=${now === ''}>${t('— нет —')}</option>
        ${known ? nothing : html`<option value=${now} selected>${now}</option>`}
        ${list.map((m) => html`<option value=${m.id} ?selected=${m.id === now}>${m.group} · ${m.name}</option>`)}
      </select></label>`;
  };

  const giving = createGiving(table, () => view.refresh());

  /** The hit and the damage of an item's attack: they roll here, a phone has no cells to roll them from. */
  function attackLine(id: Id, it: Item, at: NonNullable<Item['attack']>): Tpl {
    const c = table.bar.canEdit(id) ? table.rolls.charOf(id) : null;
    const chip = (part: 'hit' | 'damage', shown: string, title: string): Tpl => {
      const spec = c && attackRoll(c, it.id, part);
      if (!spec) return html`<span class="sh-chip">${shown}</span>`;
      const h = rolling(table, spec);
      return html`<button type="button" class="sh-chip rec-roll" title=${title} @click=${h.click} @mousedown=${h.down}>${shown}${spec.kind === 'd20' ? html` <b>${sg(spec.mod)}</b>` : nothing}</button>`;
    };
    return html`<div class="rec-ln"><span class="mut">${t('Атака:')}</span>${chip('hit', at.name || it.name, t('Бросить на попадание'))}${at.damage
      ? chip('damage', t`урон ${at.damage}`, t('Бросить урон')) : nothing}${toPanel(table, { id }, { kind: 'attack', id: it.id })}</div>`;
  }

  function itemItem(id: Id, it: Item, live: boolean): Tpl {
    const open = opened.has(it.id);
    const patch = (set: Partial<Item>) => send(id, patchElement('items', it.id, set));
    const labels = statLabelsOf(store);
    const magic = magicWords(store);
    const counter = it.counter === null ? undefined : store.countersOf({ char: id, token: null }).find((c) => c.id === it.counter);
    // «надето» stays with an item put away (sheet-calc.ts): it is worn again once it comes back, and gives nothing till then
    const on = it.worn && itemActive(it);
    const placeChip = on ? html`<span class="sh-chip rec-on">${t('надет')}</span>`
      : it.where === 'hands' ? html`<span class="sh-chip rec-on">${t('в руках')}</span>`
      : html`<span class="sh-chip mut">${PLACE_WORD[it.where]}</span>`;
    return html`<div class=${classMap({ 'rec-item': true, x: true, open })} data-id=${it.id}>
      <button type="button" class="rec-t" aria-expanded=${String(open)} @click=${() => toggle(it.id)}><b class="rec-n">${it.name}</b>${placeChip}
        ${it.qty !== 1 ? html`<span class="sh-chip">× ${it.qty}</span>` : nothing}
        ${it.attack ? html`<span class="sh-chip">${t('атака')}</span>` : nothing}${it.ability ? html`<span class="sh-chip">${t('способность')}</span>` : nothing}
        ${counter ? html`<span class="sh-chip">${counter.cur}${counter.max === null ? '' : ` / ${counter.max}`}</span>` : nothing}
        ${it.bonuses.slice(0, 2).map((bn) => html`<span class="sh-chip">${bonusText(bn, labels, magic)}</span>`)}</button>
      ${open
        ? html`<div class="rec-more">
            ${live
              ? html`<div class="rec-ln rec-pair">${textField(t('Название'), it.name, LIMITS.shortText, (name) => patch({ name }), { required: true, cls: 'rec-name' })}
                  <label class="rec-num"><span class="mut">${t('Кол-во')}</span><input class="rec-f" inputmode="numeric" aria-label=${t('Количество')}
                    ${field<number>({ value: it.qty, parse: (t) => { const n = Number(t.trim()); return Number.isInteger(n) && n >= LIMITS.qty[0] && n <= LIMITS.qty[1] ? n : undefined; }, commit: (qty) => patch({ qty }) })}></label></div>
                  <div class="rec-ln"><span class="sh-seg rec-where" role="group" aria-label=${t('Где')}>${PLACES.map(([w, word]) => html`<button type="button" aria-pressed=${String(it.where === w)}
                    @click=${() => it.where !== w && patch({ where: w })}>${word}</button>`)}</span>
                    <button type="button" class="sh-chip" @click=${() => patch(on ? { worn: false } : itemActive({ worn: true, where: it.where }) ? { worn: true } : { worn: true, where: 'body' })}>${on ? t('снять') : t('надеть')}</button></div>`
              : nothing}
            ${it.where === STASH_PLACE || it.thing ? modelRow(it, live, patch) : nothing}
            ${it.bonuses.length ? html`<div class="rec-ln"><span class="mut">${t('Даёт, пока надет или в руках:')}</span>${it.bonuses.map((bn) => html`<span class="sh-chip">${bonusText(bn, labels, magic)}</span>`)}</div>` : nothing}
            ${it.attack ? attackLine(id, it, it.attack) : nothing}
            ${it.ability ? html`<div class="rec-ln"><span class="mut">${t('Способность:')}</span><b>${store.ability(it.ability)?.name ?? t('способность')}</b>${itemActive(it) ? nothing : html`<span class="mut sm">${t('сейчас не применить: возьмите предмет в руки или наденьте')}</span>`}${toPanel(table, { id }, { kind: 'item', id: it.id })}</div>` : nothing}
            ${counter ? html`<div class="rec-ln"><span class="mut">${t('Счётчик:')}</span><span class="sh-chip">${counter.name} ${counter.cur}${counter.max === null ? '' : ` / ${counter.max}`}</span></div>` : nothing}
            ${live && store.access(id) === 'full' ? itemGives(table, id, it, { gm: gmOf(id), patch }) : nothing}
            ${textField(t('Заметка'), it.note, LIMITS.itemNote, (note) => patch({ note }), { area: true, disabled: !live, placeholder: t('Заметка') })}
            ${it.gmReads && it.by === me(id) && !gmOf(id) && invVis(store.char(id)!.records!.inventory, it.by) === 'me' ? html`<div class="mut sm rec-hint">${t('Эту вещь видит и ведущий: он видел её до передачи.')}</div>` : nothing}
            ${live ? giving.box(id, it) : nothing}
            ${live ? html`<div class="rec-ln">${giving.button(id, it)}<span class="sp"></span>${twoStep(t('Убрать'), t('Убрать предмет?'), () => send(id, removeElement('items', it.id)), { cls: 'small' })}</div>` : nothing}
          </div>`
        : nothing}
    </div>`;
  }

  function pageItem(id: Id, p: Page, live: boolean): Tpl {
    const open = opened.has(p.id);
    const patch = (set: Partial<Page>) => send(id, patchElement('pages', p.id, set));
    const preview = p.text.length > PREVIEW ? `${p.text.slice(0, PREVIEW).trimEnd()}…` : p.text;
    return html`<div class=${classMap({ 'rec-item': true, x: true, open })} data-id=${p.id}>
      <button type="button" class="rec-t" aria-expanded=${String(open)} @click=${() => toggle(p.id)}><b class="rec-n">${p.title}</b>${visChip(p.vis)}</button>
      ${!open && preview ? html`<div class="mut rec-preview">${preview}</div>` : nothing}
      ${open
        ? html`<div class="rec-more">
            ${live ? html`<div class="rec-ln">${textField(t('Заголовок страницы'), p.title, LIMITS.title, (title) => patch({ title }), { required: true, cls: 'rec-name' })}</div>` : nothing}
            ${textField(t('Текст страницы'), p.text, LIMITS.pageText, (text) => patch({ text }), { area: true, disabled: !live, cls: 'rec-page' })}
            ${live ? html`<div class="rec-ln">${visSeg(id, p, (vis) => patch({ vis }))}<span class="sp"></span>${twoStep(t('Убрать'), t('Убрать страницу?'), () => send(id, removeElement('pages', p.id)), { cls: 'small' })}</div>` : nothing}
          </div>`
        : nothing}
    </div>`;
  }

  // ── adding ──

  function add(id: Id, rec: Records, what: RecSection): void {
    const eid = newId();
    // what the GM adds takes his pick; a player's takes the server's default («только мне»)
    const vis = gmOf(id) ? { vis: gmPick } : {};
    if (what === 'people') send(id, addElement('people', { id: eid, name: t('Новая карточка'), portrait: null, char: null, who: '', attitude: 'unknown', met: '', session: sessionNow(rec.diary, table.now(), store.campaign().session), notes: '', tags: [], ...vis }));
    else if (what === 'diary') send(id, addElement('diary', newEntry(eid, nextSession(rec.diary, store.campaign().session), table.now(), gmOf(id) ? gmPick : undefined)));
    else if (what === 'inv') send(id, addElement('items', { id: eid, name: t('Новый предмет'), qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null }));
    else send(id, addElement('pages', { id: eid, title: t('Новая страница'), text: '', ...vis }));
    opened.add(eid);
    seek('');
    reveal = { id: eid, focus: what === 'diary' ? 'textarea' : '.rec-name' };
    view.refresh();
  }

  const addButton = (id: Id, rec: Records, what: RecSection, label: string, full: boolean) =>
    html`<button type="button" class="sh-chip rec-add" ?disabled=${full} @click=${() => add(id, rec, what)}>${label}</button>`;

  // ── the tab ──

  /**
   * The list of a section. A long one has a search and its «+» above: under sixty things nobody finds it. `words`: what of an
   * element is looked through.
   */
  function listOf<T extends { id: Id }>(id: Id, rec: Records, all: readonly T[], live: boolean, o: {
    what: RecSection; add: string; max: number; count: number; words(x: T): Array<string | null>; item(x: T): Tpl; empty?: Tpl;
  }): Tpl {
    const plus = live ? addButton(id, rec, o.what, o.add, o.count >= o.max) : nothing;
    if (all.length < SEARCH_FROM) return html`${repeat(all, (x) => x.id, o.item)}${all.length ? nothing : o.empty ?? nothing}${plus}`;
    const list = all.filter((x) => found.has(x.id) || finds(find, o.words(x)));
    for (const x of list) found.add(x.id);
    return html`<div class="rec-find"><input class="rec-f" type="search" autocomplete="off" aria-label=${t('Найти в записях')} placeholder=${t('Найти в этом разделе')} .value=${find}
        @input=${(e: Event) => { seek((e.currentTarget as HTMLInputElement).value); view.refresh(); }}>${plus}</div>
      ${repeat(list, (x) => x.id, o.item)}
      ${list.length ? nothing : html`<div class="mut sm rec-hint">${t('Ничего не нашлось.')}</div>`}`;
  }

  /** The line begun before the page was loaded anew stands in the field again. */
  const takeLine = (el?: Element): void => {
    if (el instanceof HTMLInputElement) el.value ||= line();
  };

  /** Only the section on the screen is drawn; what is open in the others stays in `opened`. */
  function sectionBody(id: Id, rec: Records, live: boolean): Tpl {
    switch (section) {
      case 'people':
        return html`<div class="mut sm rec-hint">${isTouch()
          ? t('Долгое касание фигурки на сцене, «Записать»: создаёт карточку или открывает уже созданную.')
          : t('Правый клик по фигурке на сцене, «Записать»: создаёт карточку или открывает уже созданную.')}</div>
          ${listOf(id, rec, rec.people, live, { what: 'people', add: t('+ карточка'), max: LIMITS.people, count: rec.people.length,
            words: (p) => [p.name, p.who, p.met, p.notes, ...p.tags], item: (p) => personItem(id, rec, p, live) })}`;
      case 'diary':
        return listOf(id, rec, [...rec.diary].reverse(), live, { what: 'diary', add: t('+ запись'), max: LIMITS.diary, count: rec.diary.length,
          words: (e) => [entryHead(e), e.text, ...e.quick.map((q) => q.text)], item: (e) => entryItem(id, rec, e, live),
          empty: html`<div class="mut sm rec-hint">${t('Записей пока нет. Клавиша N из любого места добавит строку в запись этой сессии.')}</div>` });
      case 'inv':
        return html`${live ? html`<div class="rec-ln rec-invline"><span class="mut sm">${t('Мои предметы видят:')}</span>${invSeg(id, invVis(rec.inventory, me(id)))}</div>` : nothing}
          ${listOf(id, rec, rec.inventory.items, live, { what: 'inv', add: t('+ предмет'), max: LIMITS.items, count: rec.inventory.items.length,
            words: (it) => [it.name, it.note, PLACE_WORD[it.where]], item: (it) => itemItem(id, it, live) })}`;
      case 'pages':
        return listOf(id, rec, rec.pages, live, { what: 'pages', add: t('+ страница'), max: LIMITS.pages, count: rec.pages.length,
          words: (p) => [p.title, p.text], item: (p) => pageItem(id, p, live) });
    }
  }

  function body(id: Id, char: CharView, rec: Records): Tpl {
    const live = canWrite(id);
    return html`${gm ? html`<div class="rec-who"><span class="mut">${t`Записи: ${char.name}`}</span>${live && gmOf(id) ? pickSeg() : nothing}</div>` : nothing}
      <input class="rec-f rec-qin" aria-label=${t('Быстрая запись')} placeholder=${isTouch() ? t('Быстрая запись в дневник сессии') : t('Быстрая запись в дневник сессии (клавиша N)')} maxlength=${LIMITS.quickLine}
        ${ref(takeLine)} @input=${(e: Event) => setLine((e.currentTarget as HTMLInputElement).value)}
        ?disabled=${!live} @keydown=${(e: KeyboardEvent) => {
          const input = e.currentTarget as HTMLInputElement;
          if (e.key !== 'Enter' || !input.value.trim()) return;
          void quick(input.value);
        }}>
      <div class="rec-sub" role="group" aria-label=${t('Разделы записей')}>${SECTIONS.map(([s, label]) => html`<button type="button" class="sh-btn" aria-pressed=${String(section === s)}
        @click=${() => { section = s; seek(''); view.refresh(); }}>${label}</button>`)}</div>
      ${keyed(section, html`<div class="rec-section" data-section=${section}>${sectionBody(id, rec, live)}</div>`)}`;
  }

  function template(): Tpl {
    painted++;
    const id = subject();
    const char = id === null ? undefined : store.char(id);
    const rec = id === null ? null : recordsOf(id);
    if (id === null || !char || !rec) {
      return html`<div class="rec"><p class="rec-none mut">${gm ? t('Выберите фигурку, чтобы открыть записи её персонажа.') : t('Записи появятся, когда у вас будет свой персонаж.')}</p></div>`;
    }
    if (reveal) {
      const want = reveal;
      reveal = null;
      queueMicrotask(() => {
        const el = host.querySelector(`.rec-item[data-id="${want.id}"]`);
        if (!(el instanceof HTMLElement)) return;
        el.scrollIntoView?.({ block: 'nearest' });
        if (want.focus) {
          const f = el.querySelector(want.focus);
          if (f instanceof HTMLElement) {
            f.focus();
            if (f instanceof HTMLInputElement) f.select();
          }
        }
      });
    }
    // one tree per character: what is open and typed stays with its character
    return html`${keyed(id, html`<div class="rec">${body(id, char, rec)}</div>`)}`;
  }

  // no 'tokens': a figurine moving changes nothing here (the GM's subject follows 'selection')
  const view = mountView(host, store, ['chars', 'selection', 'settings', 'campaign', 'phase'], template, () => dockTab.visible());
  dockTab.onShow(() => view.refresh());
  // another player on the same page: his own line, and his own search
  store.on('me', () => {
    seat++;
    seek('');
    const input = host.querySelector<HTMLInputElement>('.rec-qin');
    if (input) input.value = line();
    view.refresh();
  });

  return {
    open: (o) => show(o),
    subject,
    quick,
    line,
    setLine,
    write,
    figurineMenu,
    figurineSheet,
    pick: () => writeVis(null),
    setPick,
    onPick: (fn) => void pickListeners.push(fn),
    paints: () => painted,
    refresh: () => view.refresh(),
  };
}

/**
 * The quick note line over the bottom panel (#quick, :272; :636): N opens it from anywhere outside a field, Enter
 * writes the line and closes it once the server took it (a refused line stays with its text), Escape closes it before
 * anything else Escape does. The sheet does not open. In the clean scene N does nothing and takes the key. The GM's line
 * carries his pick of readers.
 */
export function mountQuickNote(table: Table, records: RecordsTab): { open(): void; close(): void; isOpen(): boolean } {
  const { ctx } = table;
  const gm = table.role === 'gm';
  const box = document.createElement('div');
  box.className = 'sh-glass rec-quick';
  box.hidden = true;
  const input = document.createElement('input');
  input.className = 'rec-f';
  input.setAttribute('aria-label', t('Быстрая запись в дневник сессии'));
  input.setAttribute('placeholder', t('Быстрая запись в дневник сессии. Enter — сохранить'));
  input.maxLength = LIMITS.quickLine;
  box.appendChild(input);
  const pickHost = document.createElement('span');
  pickHost.className = 'rec-quick-pick';
  if (gm) box.appendChild(pickHost);
  ctx.ui.hud.appendChild(box);
  /** The line on its way; another player's page waits for no answer to the one before. */
  let sending: object | null = null;
  /** The line as it was when the box opened: Escape leaves that one in the field of the tab. */
  let before = '';

  const drawPick = () => {
    if (!gm) return;
    render(html`<span class="sh-seg rec-pick" role="group" aria-label=${t('Кто увидит запись')} title=${PICK_HINT}>${VIS_ALL.map((v) => html`<button type="button"
      aria-pressed=${String(records.pick() === v)} @click=${() => {
        records.setPick(v);
        input.focus();
      }}>${VIS_WORD[v]}</button>`)}</span>`, pickHost);
  };
  records.onPick(drawPick);

  const close = () => {
    if (box.hidden) return;
    box.hidden = true;
    input.value = '';
    if (document.activeElement === input) input.blur();
  };
  const cancel = () => {
    records.setLine(before);
    close();
  };
  const canQuick = () => {
    const id = records.subject();
    return id !== null && table.store.char(id)?.view !== 'card' && table.store.access(id) !== 'none';
  };
  const open = () => {
    if (!canQuick()) {
      table.toast(t('Быстрая запись: нет персонажа, в чей дневник писать'));
      return;
    }
    drawPick();
    if (box.hidden) input.value = before = records.line();
    box.hidden = false;
    input.focus();
  };
  input.addEventListener('input', () => records.setLine(input.value));
  input.addEventListener('keydown', (e) => {
    const k = (e as KeyboardEvent).key;
    if (k === 'Enter') {
      if (!input.value.trim() || sending) return;
      const mine = (sending = {});
      void records.quick(input.value).then((ok) => {
        if (sending !== mine) return;
        sending = null;
        if (ok) close();
      });
    } else if (k === 'Escape') {
      e.stopPropagation();
      cancel();
    }
  });
  ctx.input.bindKey('KeyN', (k) => {
    if (k.repeat) return false;
    // the clean scene hides the line: nothing opens, and the key goes nowhere else
    if (ctx.ui.shell.clean()) return true;
    open();
    return true;
  });
  // over everything Escape closes: the line is the topmost thing (spec «Клавиши»: «строку записи, окошко, …»)
  ctx.input.bindKey('Escape', () => {
    if (box.hidden) return false;
    cancel();
    return true;
  }, 60);
  table.store.on('me', () => {
    sending = null;
    close();
  });
  return { open, close, isOpen: () => !box.hidden };
}
