// «Попросить бросок» in «Партия»: the GM picks players, a roll of the sheet or a formula, a few words and who sees the
// answers; every request stays as a list of who rolled what and who has not yet, until «Закрыть». The server keeps the
// requests and tells a player only of his own (server/roll-asks.ts).

import { html, nothing } from 'lit-html';
import { parseFormula } from '../../../shared/dice.ts';
import { t } from '../../../shared/i18n.ts';
import { sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { AskWhat, RollAsk, Snapshot } from '../../../shared/protocol.ts';
import { SKILLS } from '../../../shared/sheet.ts';
import { askLabel, rowLabel } from '../../table/state/rolls.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { rollHow } from '../../table/ui/journal-lines.ts';
import type { Tpl } from '../../table/ui/view.ts';

export interface AskPlayer { name: string; online: boolean; chars: readonly unknown[] }

/** Whom «Всех на связи» asks: every player here who has a character, or all who are here while nobody has one: who only watches has nothing to roll with, and the request would wait for him. */
export function askedAtOnce(all: readonly AskPlayer[]): string[] {
  const here = all.filter((p) => p.online);
  const play = here.filter((p) => p.chars.length > 0);
  return (play.length > 0 ? play : here).map((p) => p.name);
}

const STATS = [0, 1, 2, 3, 4, 5];
const GROUPS: ReadonlyArray<readonly [string, readonly string[]]> = [
  [t('Навыки'), SKILLS.map((s) => `skill.${s.id}`)],
  [t('Спасброски'), STATS.map((i) => `save.${i}`)],
  [t('Характеристики'), [...STATS.map((i) => `stat.${i}`), 'init']],
];
const FORMULA = 'formula';
const minus = (n: number): string => (n < 0 ? `−${-n}` : String(n));

/** The block of «Партия»; `redraw` draws the tab anew, `players`: everyone a request can go to, on the line or not. */
export function createRollAsks(table: Table, players: () => AskPlayer[], redraw: () => void): { block(): Tpl } {
  const { wire } = table.store;
  let list: RollAsk[] = [];
  let open = false;
  /** Nobody chosen: everyone on the line. */
  let to: string[] = [];
  let row = 'skill.perception';
  let formula = '';
  let problem: string | null = null;
  let note = '';
  let vis: 'all' | 'gm' = 'all';
  let busy = false;

  const take = (now: RollAsk[]): void => {
    list = now;
    redraw();
  };
  wire.on('snapshot', (s: Snapshot) => take(s.asks ?? []));
  wire.on('asks', take);

  async function send(): Promise<void> {
    if (busy) return;
    const names = to.length > 0 ? to : askedAtOnce(players());
    let what: AskWhat = { kind: 'row', row };
    if (row === FORMULA) {
      const parsed = parseFormula(formula);
      problem = parsed.ok ? null : parsed.msg;
      if (!parsed.ok) return redraw();
      what = { kind: 'formula', formula: formula.trim() };
    }
    if (names.length === 0) return;
    busy = true;
    redraw();
    const r = await wire.request('roll:ask', { to: names, what, note: note.trim(), vis });
    busy = false;
    if (r.ok) {
      open = false;
      note = '';
    } else table.toast(t`Не получилось: ${errorText(r)}`);
    redraw();
  }
  async function close(x: RollAsk): Promise<void> {
    const r = await wire.request('roll:unask', { id: x.id });
    if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
  }

  const answers = (x: RollAsk): Tpl => {
    const online = (name: string) => players().some((p) => p.online && sameName(p.name, name));
    const done = x.answers.filter((a) => a.roll).length;
    return html`<div class="pt-ask" data-ask=${x.id}>
      <div class="pt-ask-head"><b>${askLabel(x.what)}</b><span class="mut">${t`${done} из ${x.answers.length}`}${x.vis === 'gm' ? t(' · скрытый') : ''}</span>
        <button type="button" class="sh-chip" title=${t('Убрать просьбу у тех, кто не бросил, и этот список')} @click=${() => void close(x)}>${t('Закрыть')}</button></div>
      ${x.note ? html`<div class="mut sm">${x.note}</div>` : nothing}
      ${x.answers.map((a) => html`<div class="pt-ask-row"><span>${a.name}${a.roll?.char ? html` <span class="mut">· ${a.roll.figure?.name ?? a.roll.char.name}</span>` : nothing}</span>${a.roll
        ? html`<span class="mut sm">${rollHow(a.roll.parts)}</span><b title=${a.roll.formula}>${minus(a.roll.total)}</b>`
        : html`<span class="mut sm">${a.roll === null ? t('бросает…') : online(a.name) ? t('ещё не бросил') : t('не в сети')}</span>`}</div>`)}
    </div>`;
  };

  const form = (): Tpl => {
    const all = players();
    const pick = (name: string) => {
      to = to.some((n) => sameName(n, name)) ? to.filter((n) => !sameName(n, name)) : [...to, name];
      redraw();
    };
    const nobody = to.length === 0 && !all.some((p) => p.online);
    return html`<div class="pt-ask-form">
      <span class="sh-seg" role="group" aria-label=${t('Кого просим')}>
        <button type="button" aria-pressed=${String(to.length === 0)} title=${t('Всех, у кого есть персонаж. Кто смотрит без персонажа, того выберите по имени')} @click=${() => { to = []; redraw(); }}>${t('Всех на связи')}</button>
        ${all.map((p) => html`<button type="button" class=${p.online ? '' : 'pt-ask-off'} title=${p.online ? '' : t('Не в сети: увидит просьбу, когда вернётся')}
          aria-pressed=${String(to.some((n) => sameName(n, p.name)))} @click=${() => pick(p.name)}>${p.name}</button>`)}</span>
      <select class="inp" aria-label=${t('Что бросить')} @change=${(e: Event) => { row = (e.currentTarget as HTMLSelectElement).value; problem = null; redraw(); }}>
        ${GROUPS.map(([label, rows]) => html`<optgroup label=${label}>${rows.map((r) => html`<option value=${r} .selected=${r === row}>${rowLabel(r)}</option>`)}</optgroup>`)}
        <option value=${FORMULA} .selected=${row === FORMULA}>${t('Своя формула…')}</option></select>
      ${row === FORMULA ? html`<input class="inp" type="text" maxlength=${LIMITS.rollFormula} placeholder=${t('Формула: 2d6+3')} aria-label=${t('Формула броска')} aria-invalid=${String(problem !== null)}
        .value=${formula} @input=${(e: Event) => { formula = (e.currentTarget as HTMLInputElement).value; if (problem !== null) { problem = null; redraw(); } }}>
        ${problem === null ? nothing : html`<p class="gm-note" role="alert">${problem}</p>`}` : nothing}
      <input class="inp" type="text" maxlength=${LIMITS.rollAskNote} placeholder=${t('Пара слов, их прочтут эти игроки')} aria-label=${t('Слова к просьбе')}
        .value=${note} @input=${(e: Event) => { note = (e.currentTarget as HTMLInputElement).value; }}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter' && !e.isComposing) void send(); }}>
      <div class="pt-ask-foot"><span class="sh-seg" role="group" aria-label=${t('Кто увидит ответы')}>
          <button type="button" aria-pressed=${String(vis === 'all')} title=${t('Как обычный бросок: итог и название проверки видят все')} @click=${() => { vis = 'all'; redraw(); }}>${t('Видят все')}</button>
          <button type="button" aria-pressed=${String(vis === 'gm')} title=${t('Итог видите вы и сам бросивший, остальные не узнают и о просьбе')} @click=${() => { vis = 'gm'; redraw(); }}>${t('Скрытый')}</button></span>
        <button type="button" class="sh-btn pri" ?disabled=${busy || nobody} title=${nobody ? t('На связи никого: выберите игроков по именам') : ''} @click=${() => void send()}>${t('Попросить')}</button></div>
    </div>`;
  };

  return {
    block: () => html`<div class="pt-asks">
      <button type="button" class="sh-btn" aria-expanded=${String(open)} @click=${() => { open = !open; redraw(); }}>${t('Попросить бросок')}</button>
      ${open ? form() : nothing}
      ${list.map(answers)}
    </div>`,
  };
}
