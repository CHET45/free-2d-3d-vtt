// «Урон целям» at a cast's line of the GM's journal: a small window with the targets of that cast, a number — the roll of
// damage that followed the cast, till the GM writes his own — and for each target the whole of it, a half or nothing. One
// press takes it from them all, or heals. The table works nothing out: the number and the shares are the GM's, and every
// change is the ordinary edit of a sheet or of a figurine's own hit points (hp-pop.ts `changeHp`).

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { describeSave } from '../../../shared/fx/describe.ts';
import { nameKey } from '../../../shared/ids.ts';
import type { Id } from '../../../shared/model.ts';
import type { JournalCast, JournalEntry, JournalFigure, RollEvent } from '../../../shared/protocol.ts';
import type { Hp } from '../../../shared/view.ts';
import { statLabelsOf } from '../../table/state/magic.ts';
import { rollName } from '../../table/state/rolls.ts';
import type { Target } from '../../table/state/store.ts';
import type { Table } from '../../table/table.ts';
import { changeHp, readAmount } from '../../table/ui/hp-pop.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { t } from '../../../shared/i18n.ts';

export type Share = 'whole' | 'half' | 'none';
const SHARES: ReadonlyArray<readonly [Share, string]> = [['whole', t('весь')], ['half', t('половина')], ['none', t('нет')]];
const WIDTH = 370;

/** What a target gets of the number: a half is rounded down, as the books do. */
export const shareOf = (n: number, share: Share): number => (share === 'whole' ? n : share === 'half' ? Math.floor(n / 2) : 0);

/** The figurines a cast took, those the players do not see too, and who else stands in its area out of the caster's sight, each once. */
export function castFigures(c: JournalCast): JournalFigure[] {
  const seen = new Set<Id>();
  return [...c.targets, ...(c.gm?.unseen ?? []), ...(c.gm?.also ?? [])].filter((f) => !seen.has(f.token) && seen.add(f.token));
}

/** How long after a cast dice from the tray may be its damage, ms. */
const TRAY_MS = 60_000;

/** The turn or the round went on: what is thrown after it is no part of a cast before it. */
const nextTurn = (e: JournalEntry): boolean => e.kind === 'round' || (e.kind === 'service' && e.what === 'turn' && e.text.startsWith('Ход: ')); // lang: as is, the server's words

/** Dice thrown from the tray that may be damage: no check (d20) and no table (d100) among them. */
function fromTray(r: RollEvent): boolean {
  if (r.from !== null && (r.from.kind !== 'free' || r.from.ref !== '')) return false;
  const dice = r.parts.flatMap((p) => (p.kind === 'dice' ? [p.sides] : []));
  return dice.length > 0 && dice.every((sides) => sides !== 20 && sides !== 100);
}

/**
 * The roll of damage that belongs to the cast of line `id`: the first one after it for the caster's character `char`, or
 * by the same hand when either is not known, before that hand casts again; while there is no other, dice from the tray
 * thrown within a minute and before the next turn. Null while there is none.
 */
export function damageAfter(entries: readonly JournalEntry[], id: string, char: Id | null): RollEvent | null {
  const at = entries.findIndex((e) => e.id === id);
  const cast = entries[at];
  if (cast?.kind !== 'cast') return null;
  let tray: RollEvent | null = null;
  let turn = true;
  for (const e of entries.slice(at + 1)) {
    if (e.kind === 'cast' && nameKey(e.cast.by) === nameKey(cast.cast.by)) break;
    if (nextTurn(e)) turn = false;
    if (e.kind !== 'roll' || !(e.roll.char && char !== null ? e.roll.char.id === char : nameKey(e.roll.by) === nameKey(cast.cast.by))) continue;
    if (e.roll.from?.kind === 'damage') return e.roll;
    if (tray === null && turn && e.at - cast.at <= TRAY_MS && fromTray(e.roll)) tray = e.roll;
  }
  return tray;
}

/** What the GM has set for one line, kept while the page lives: a press outside closes the window and loses nothing. */
interface Draft {
  /** The number as he wrote it; null: the roll's. */
  typed: string | null;
  shares: Map<Id, Share>;
  /** Figurines he added himself. */
  added: Id[];
  done: boolean;
}

/** A figurine of the window; `target` null: it is not on the scene any more. */
interface Row { token: Id; name: string; target: Target | null; hp: Hp | null }

/** Fills `slots.castLine`. */
export function mountCastDamage(table: Table): void {
  const { store, journal } = table;
  const { pop } = table.ctx.ui.shell;
  const drafts = new Map<string, Draft>();
  let open: { id: string; at: Element } | null = null;
  const draftOf = (id: string): Draft => {
    let d = drafts.get(id);
    if (!d) drafts.set(id, (d = { typed: null, shares: new Map(), added: [], done: false }));
    return d;
  };
  const castOf = (id: string): JournalCast | null => {
    const e = journal.entries().find((x) => x.id === id);
    return e?.kind === 'cast' ? e.cast : null;
  };

  /** Figurines that share the hit points of one sheet are one row, or it would be hurt twice. */
  function rowsOf(c: JournalCast, d: Draft): Row[] {
    const seen = new Set<string>();
    const out: Row[] = [];
    for (const f of [...castFigures(c), ...d.added.map((token) => ({ token, name: store.nameOf(token) }))]) {
      const tok = store.token(f.token);
      const key = tok && !tok.vitals ? `char ${tok.char}` : f.token;
      if (seen.has(key)) continue;
      seen.add(key);
      const target = tok ? { char: tok.char, token: tok.id } : null;
      out.push({ token: f.token, name: f.name || t('Без имени'), target, hp: target && store.hpOf(target) });
    }
    return out;
  }
  /** Till the GM says: a target takes the whole; who only stood in the area out of the caster's sight, often behind a wall, nothing. */
  const shareNow = (c: JournalCast, d: Draft, token: Id): Share => d.shares.get(token) ?? (c.gm?.also?.some((f) => f.token === token) ? 'none' : 'whole');
  function rollOf(id: string, c: JournalCast): RollEvent | null {
    return damageAfter(journal.entries(), id, store.token(c.caster.token)?.char ?? null);
  }

  /** The saving throw it asked of the targets, as the line keeps it: the sheet may change after, the caster may leave. */
  function saveOf(c: JournalCast): string {
    const save = c.gm?.save;
    return describeSave(save, statLabelsOf(store), save?.dc ?? null);
  }

  function deal(id: string, act: 'dmg' | 'heal', n: number | undefined): void {
    const c = castOf(id);
    if (!c || n === undefined) return;
    const d = draftOf(id);
    // one press, one step of Ctrl+Z
    store.asStep(() => {
      for (const r of rowsOf(c, d)) {
        const take = shareOf(n, shareNow(c, d, r.token));
        if (r.target && take > 0) changeHp(store, r.target, act, take);
      }
    });
    d.done = true;
    pop.close();
    // the line of the journal wears the mark
    table.refresh();
  }

  function body(id: string): TemplateResult {
    const c = castOf(id);
    if (!c) return html`<div class="hpop gm-hits"><p class="hpop-note">${t('Этой строки в журнале больше нет.')}</p></div>`;
    const d = draftOf(id);
    const rows = rowsOf(c, d);
    const roll = rollOf(id, c);
    const save = saveOf(c);
    const typed = d.typed ?? (roll ? String(roll.total) : '');
    const n = readAmount(typed);
    const here = rows.filter((r) => r.hp !== null);
    const off = store.phase() !== 'ready' || n === undefined || !here.some((r) => shareNow(c, d, r.token) !== 'none');
    const put = (tokens: readonly Id[], share: Share): void => {
      for (const token of tokens) d.shares.set(token, share);
      pop.refresh();
    };
    const seg = (tokens: readonly Id[], label: string, now: Share | null): Tpl => html`<span class="sh-seg" role="group" aria-label=${label}>${SHARES.map(([share, word]) =>
      html`<button type="button" aria-pressed=${String(now === share)} @click=${() => put(tokens, share)}>${word}</button>`)}</span>`;
    const row = (r: Row): Tpl => html`<div class=${r.hp ? 'gm-hit' : 'gm-hit gone'}><span class="gm-hit-name" title=${r.name}>${r.name}</span>${r.hp
      ? html`<span class="gm-hit-hp">${r.hp.hp}/${r.hp.hpMax}${r.hp.hpTemp > 0 ? ` +${r.hp.hpTemp}` : ''}</span>${seg([r.token], r.name, shareNow(c, d, r.token))}`
      : html`<span class="gm-hit-hp">${t('уже не на сцене')}</span>`}</div>`;
    const taken = new Set(rows.map((r) => r.token));
    const more = store.tokens().filter((x) => !taken.has(x.id)).map((x) => ({ id: x.id, name: store.nameOf(x.id) })).sort((a, b) => a.name.localeCompare(b.name));
    return html`<div class="hpop gm-hits">
      <div class="hpop-row">
        <input class="inp num hpop-in" type="number" min="0" inputmode="numeric" aria-label=${t('Сколько хитов')} placeholder=${t('Число')} .value=${live(typed)}
          @input=${(e: Event) => {
            d.typed = (e.currentTarget as HTMLInputElement).value;
            pop.refresh();
          }}>
        <button class="sh-btn" type="button" data-act="dmg" ?disabled=${off} @click=${() => deal(id, 'dmg', n)}>${t('Нанести урон')}</button>
        <button class="sh-btn" type="button" data-act="heal" ?disabled=${off} @click=${() => deal(id, 'heal', n)}>${t('Вылечить')}</button>
      </div>
      <div class="hpop-note">${roll && d.typed === null ? t`Из броска «${rollName(roll) || roll.formula}».` : nothing}
        ${n === undefined ? t('Впишите число: стол сам ничего не считает.') : t`Половина — ${shareOf(n, 'half')}.`}
        ${save ? html`<div class="gm-hits-save">${save}</div>` : nothing}${d.done ? html`<b>${t('По этой строке хиты уже менялись.')}</b>` : nothing}</div>
      ${here.length > 2 ? html`<div class="gm-hit"><span class="gm-hit-name">${t`Всем сразу: ${here.length}`}</span>${seg(here.map((r) => r.token), t('Всем сразу'), null)}</div>` : nothing}
      ${c.gm?.also ? html`<div class="hpop-note">${t`Игрок не видел, но в области: ${c.gm.also.map((f) => f.name).join(', ')}. Решите, задело ли их.`}</div>` : nothing}
      ${rows.length > 0 ? html`<div class="gm-hit-list">${repeat(rows, (r) => r.token, row)}</div>`
        : html`<div class="hpop-note">${t('Приём никого не назвал. Добавьте, кого он задел.')}</div>`}
      ${more.length > 0 ? html`<select class="inp gm-hit-add" aria-label=${t('Добавить цель')} .value=${live('')} @change=${(e: Event) => {
        const token = (e.currentTarget as HTMLSelectElement).value;
        if (token !== '') d.added.push(token);
        pop.refresh();
      }}><option value="">${t('Добавить цель…')}</option>${more.map((x) => html`<option value=${x.id}>${x.name}</option>`)}</select>` : nothing}
    </div>`;
  }

  function toggle(id: string, at: Element): void {
    if (pop.isOpen(at)) return pop.close();
    open = { id, at };
    pop.open(at, () => body(id), { label: t('Урон целям приёма'), width: WIDTH });
    const field = document.querySelector<HTMLInputElement>('.gm-hits input');
    // a number that is there already needs no keyboard over the targets
    if (field?.value === '') field.focus();
  }
  // a target hurt, gone or taken off meanwhile, a roll that has just landed
  const follow = (): void => {
    if (open && pop.isOpen(open.at)) pop.refresh();
    else open = null;
  };
  store.on(['tokens', 'chars', 'phase'], follow);
  journal.onChange(follow);

  // an ability that takes nobody (a dash, a summons) has no damage to give out
  table.slots.castLine = (id) => (castOf(id)?.gm?.alone ? html`` : html`<button type="button" class="jr-reply gm-hits-open" title=${t('Урон или лечение целям этого приёма')}
    @click=${(e: Event) => toggle(id, e.currentTarget as Element)}>${drafts.get(id)?.done ? t('Урон целям ✓') : t('Урон целям')}</button>`);
}
