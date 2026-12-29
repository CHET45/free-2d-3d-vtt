// «Урон целям» at a cast's line of the GM's journal: a small window with the targets of that cast, a number — the roll of
// damage that followed the cast, till the GM writes his own — and for each target the whole of it, a half or nothing. One
// press takes it from them all, or heals. Where the ability asks for a saving throw, «Попросить спасброски» gets those of the
// targets (server/cast-saves.ts), and each throw proposes the share of its target. The number and the shares stay the GM's,
// nothing is dealt before his press, and every change is the ordinary edit of a sheet or of a figurine's own hit points
// (hp-pop.ts `changeHp`).

import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { describeSave } from '../../../shared/fx/describe.ts';
import { nameKey } from '../../../shared/ids.ts';
import { isMark } from '../../../shared/journal.ts';
import type { Id } from '../../../shared/model.ts';
import { starter } from '../../../shared/starter.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { JournalCast, JournalEntry, JournalFigure, JournalSave, RollEvent } from '../../../shared/protocol.ts';
import type { Hp } from '../../../shared/view.ts';
import { magicWords, statLabelsOf } from '../../table/state/magic.ts';
import { rollName } from '../../table/state/rolls.ts';
import type { Target } from '../../table/state/store.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { changeHp, readAmount } from '../../table/ui/hp-pop.ts';
import { rollHow } from '../../table/ui/journal-lines.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { t } from '../../../shared/i18n.ts';
import { onTheWay } from '../undo.ts';
import { watchDealt } from './dealt.ts';

export type Share = 'whole' | 'half' | 'none';
const SHARES: ReadonlyArray<readonly [Share, string]> = [['whole', t('весь')], ['half', t('половина')], ['none', t('нет')]];
const WIDTH = 370;

/** What a target gets of the number: a half is rounded down, as the books do. */
export const shareOf = (n: number, share: Share): number => (share === 'whole' ? n : share === 'half' ? Math.floor(n / 2) : 0);

/** Healing of the caster himself: he is its target, though the cast names nobody. */
const healsSelf = (c: JournalCast): boolean => c.gm?.onSelf === true && c.gm.deals === 'heal';

/** The figurines a cast took, those the players do not see too, who else stands in its area out of the caster's sight and the caster himself when he does or heals himself, each once. */
export function castFigures(c: JournalCast): JournalFigure[] {
  const seen = new Set<Id>();
  return [...c.targets, ...(c.gm?.unseen ?? []), ...(c.gm?.also ?? []), ...(c.gm?.self || healsSelf(c) ? [c.caster] : [])].filter((f) => !seen.has(f.token) && seen.add(f.token));
}

/** Whether a throw met the DC of its cast; null while it is not rolled, or without a DC: then the GM alone knows. */
export const saveMet = (save: NonNullable<JournalCast['gm']>['save'], s: JournalSave): boolean | null =>
  (save?.dc === undefined || s.roll === null ? null : s.roll.total >= save.dc);

/** How a throw differs from what the sheet gives: the word for advantage and disadvantage, else its formula; '' when it does not. */
export function throwOdd({ formula, sheet }: NonNullable<JournalSave['roll']>): string {
  if (formula === sheet) return '';
  if (sheet !== undefined && formula === sheet.replace(/^1d20/, '2d20kh1')) return t('преимущество');
  if (sheet !== undefined && formula === sheet.replace(/^1d20/, '2d20kl1')) return t('помеха');
  return sheet === undefined ? formula : t`брошено ${formula}, в листе ${sheet}`;
}

/** How long after a cast dice from the tray may be its damage, ms. */
const TRAY_MS = 60_000;

/** The turn or the round went on, or a session began: what is thrown after it is no part of a cast before it. */
const nextTurn = (e: JournalEntry): boolean => e.kind === 'round' || isMark(e) || (e.kind === 'service' && e.what === 'turn' && e.text.startsWith('Ход: ')); // lang: as is, the server's words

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
  /** The fallen he gave a share: from then on they are targets like the rest. */
  raised: Set<Id>;
  /** Whom the table could not ask for a throw: too many requests are open. */
  left: Id[];
}

/** A figurine of the window; `target` null: it is not on the scene any more, or stands on another one. `key`: of the row alone. */
interface Row { key: string; token: Id; name: string; target: Target | null; hp: Hp | null }

/** Lies at zero hit points already, with no temporary ones for damage to take: those make him a target like the rest. */
const fell = (r: Row): boolean => r.hp !== null && r.hp.hpMax > 0 && r.hp.hp <= 0 && r.hp.hpTemp <= 0;

/** What the button at a line of a cast says: what the ability does to its targets, as far as that is known. */
const wordOf = (c: JournalCast | null): string => (c?.gm?.deals === 'dmg' ? t('Урон целям') : c?.gm?.deals === 'heal' ? t('Лечение целям') : t('Урон или лечение'));

const titleOf = (c: JournalCast | null): string => (c?.gm?.save ? t('Спасброски, урон или лечение целям этого приёма') : t('Урон или лечение целям этого приёма'));

/** Fills `slots.castLine`, `slots.castAct` and `slots.castOfRoll`. */
export function mountCastDamage(table: Table): void {
  const { store, journal } = table;
  const { pop } = table.ctx.ui.shell;
  const drafts = new Map<string, Draft>();
  const dealt = watchDealt(journal, 'cast', onTheWay(table));
  let open: { id: string; at: Element } | null = null;
  const draftOf = (id: string): Draft => {
    let d = drafts.get(id);
    if (!d) drafts.set(id, (d = { typed: null, shares: new Map(), added: [], raised: new Set(), left: [] }));
    return d;
  };
  const castOf = (id: string): JournalCast | null => {
    const e = journal.entries().find((x) => x.id === id);
    return e?.kind === 'cast' ? e.cast : null;
  };

  /** Cast on another scene: its figurines are there, and one here with the id of one of them is somebody else. */
  const isAway = (c: JournalCast): boolean => c.gm?.scene !== undefined && c.gm.scene !== store.scene();

  /** Figurines that share the hit points of one sheet are one row, or it would be hurt twice. */
  function rowsOf(c: JournalCast, d: Draft): Row[] {
    const seen = new Set<string>();
    const out: Row[] = [];
    const took = isAway(c) ? [] : castFigures(c);
    if (isAway(c)) for (const f of castFigures(c)) out.push({ key: `away ${f.token}`, token: f.token, name: f.name || t('Без имени'), target: null, hp: null });
    for (const f of [...took, ...d.added.map((token) => ({ token, name: store.nameOf(token) }))]) {
      const tok = store.token(f.token);
      const key = tok && !tok.vitals ? `char ${tok.char}` : f.token;
      if (seen.has(key)) continue;
      seen.add(key);
      const target = tok ? { char: tok.char, token: tok.id } : null;
      out.push({ key, token: f.token, name: f.name || t('Без имени'), target, hp: target && store.hpOf(target) });
    }
    return out;
  }
  /** One the GM added to a cast of another scene has thrown nothing for it, whatever its id. */
  const throwOf = (c: JournalCast, r: Row): JournalSave | undefined => (isAway(c) && r.target ? undefined : c.gm?.saves?.find((s) => s.token === r.token));
  /**
   * Till the GM says: a target takes the whole, and what the ability leaves it when its saving throw met the DC; who only
   * stood in the area out of the caster's sight, often behind a wall, nothing, nor the caster in his own area, unless the GM asked him for a throw. One who
   * lies already gets no damage; healing is what may raise him.
   */
  function shareNow(c: JournalCast, d: Draft, r: Row, act: 'dmg' | 'heal' = 'dmg'): Share {
    const { token } = r;
    const mine = d.shares.get(token);
    if (mine !== undefined) return mine;
    if (act === 'dmg' && fell(r) && !d.raised.has(token)) return 'none';
    const thrown = throwOf(c, r);
    // nobody saves against being healed
    if (thrown && act === 'heal') return 'whole';
    if (thrown) return saveMet(c.gm?.save, thrown) ? (c.gm?.save?.half ? 'half' : 'none') : 'whole';
    if (isAway(c)) return 'whole';
    return c.gm?.also?.some((f) => f.token === token) || (c.gm?.self && c.caster.token === token) ? 'none' : 'whole';
  }
  /** Who may still be asked for a throw: on the scene, and not left out by the GM. */
  const unasked = (c: JournalCast, d: Draft, rows: readonly Row[]): Id[] =>
    (c.gm?.save && !isAway(c) ? rows.filter((r) => r.hp !== null && !throwOf(c, r) && shareNow(c, d, r) !== 'none').map((r) => r.token).slice(0, LIMITS.removeIds) : []);
  let asking = false;
  async function askSaves(id: string, tokens: Id[], own?: true): Promise<void> {
    if (asking || tokens.length === 0) return;
    asking = true;
    pop.refresh();
    const r = await store.wire.request<{ left: Id[] }>('cast:saves', { id, tokens, ...(own ? { own } : {}) });
    asking = false;
    // what he set before the throw was a guess; what he sets after it stands
    if (r.ok) {
      const d = draftOf(id);
      d.left = [...d.left.filter((x) => !tokens.includes(x)), ...r.left];
      for (const token of own ? [] : tokens) if (!r.left.includes(token)) d.shares.delete(token);
    } else table.toast(t`Не получилось: ${errorText(r)}`);
    follow();
  }
  function rollOf(id: string, c: JournalCast): RollEvent | null {
    return damageAfter(journal.entries(), id, isAway(c) ? null : store.token(c.caster.token)?.char ?? null);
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
    // one press, one step of Ctrl+Z; the server marks the line with it, and takes the mark off when the step is undone
    store.asStep(() => {
      for (const r of rowsOf(c, d)) {
        const take = shareOf(n, shareNow(c, d, r, act));
        if (r.target && take > 0) changeHp(store, r.target, act, take);
      }
    }, id, dealt.knew(id));
    pop.close();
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
    // what the ability itself does is what the window offers first and shows the shares of; healing passes nobody by
    const heals = c.gm?.deals === 'heal';
    const main = heals ? 'heal' : 'dmg';
    const lies = (r: Row): boolean => !heals && fell(r);
    const lying = rows.filter(lies);
    const standing = rows.filter((r) => !lies(r));
    const all = here.filter((r) => !lies(r)).map((r) => r.token);
    const off = (act: 'dmg' | 'heal') => store.phase() !== 'ready' || n === undefined || !here.some((r) => shareNow(c, d, r, act) !== 'none');
    const put = (tokens: readonly Id[], share: Share): void => {
      for (const token of tokens) {
        d.shares.set(token, share);
        if (share !== 'none' && rows.some((r) => r.token === token && fell(r))) d.raised.add(token);
      }
      pop.refresh();
    };
    const seg = (tokens: readonly Id[], label: string, now: Share | null): Tpl => html`<span class="sh-seg" role="group" aria-label=${label}>${SHARES.map(([share, word]) =>
      html`<button type="button" aria-pressed=${String(now === share)} @click=${() => put(tokens, share)}>${word}</button>`)}</span>`;
    const still = store.phase() === 'ready' && !asking;
    const away = isAway(c);
    const thrown = (r: Row): Tpl => {
      const { token, target } = r;
      const s = throwOf(c, r);
      if (!s) return d.left.includes(token) ? html`<span class="gm-hit-save">${t('Не спрошен: открыто слишком много просьб о броске. Закройте лишние в «Партии»')}</span>` : nothing;
      if (s.roll === null) {
        return html`<span class="gm-hit-save">${t`Ждём спасбросок: ${s.by}`} ${away ? nothing : html`<button type="button" class="sh-chip" ?disabled=${!still}
          title=${t('Стол бросит со значением из листа, игроки этого не увидят')} @click=${() => void askSaves(id, [token], true)}>${t('Бросить за него')}</button>`}</span>`;
      }
      const met = saveMet(c.gm?.save, s);
      // whose dice: the player's, or the table's for a character that has a player; an opponent has nobody else
      const by = s.by || (target && store.char(target.char)?.owner ? t('бросил стол') : '');
      const odd = throwOdd(s.roll);
      return html`<span class="gm-hit-save" title=${rollHow(s.roll.parts)}>${met === null ? t`Спасбросок: ${s.roll.total}` : met ? t`Спасбросок: ${s.roll.total}, успех` : t`Спасбросок: ${s.roll.total}, провал`}${by ? ` · ${by}` : nothing}${odd ? html` · <b>${odd}</b>` : nothing}</span>`;
    };
    const ask = unasked(c, d, rows);
    const row = (r: Row): Tpl => html`<div class=${r.hp ? 'gm-hit' : 'gm-hit gone'}><span class="gm-hit-name" title=${r.name}>${r.name}</span>${r.hp
      ? html`<span class="gm-hit-hp">${r.hp.hp}/${r.hp.hpMax}${r.hp.hpTemp > 0 ? ` +${r.hp.hpTemp}` : ''}</span>${seg([r.token], r.name, shareNow(c, d, r, main))}`
      : html`<span class="gm-hit-hp">${away && !r.target ? t('на другой сцене') : t('уже не на сцене')}</span>`}${thrown(r)}</div>`;
    const taken = new Set(rows.filter((r) => !away || r.target).map((r) => r.token));
    const more = store.tokens().filter((x) => !taken.has(x.id)).map((x) => ({ id: x.id, name: store.nameOf(x.id) })).sort((a, b) => a.name.localeCompare(b.name));
    const hurt = html`<button class="sh-btn" type="button" data-act="dmg" ?disabled=${off('dmg')} @click=${() => deal(id, 'dmg', n)}>${t('Нанести урон')}</button>`;
    const cure = html`<button class="sh-btn" type="button" data-act="heal" ?disabled=${off('heal')} @click=${() => deal(id, 'heal', n)}>${t('Вылечить')}</button>`;
    return html`<div class="hpop gm-hits">
      <div class="hpop-row">
        <input class="inp num hpop-in" type="number" min="0" inputmode="numeric" aria-label=${t('Сколько хитов')} placeholder=${t('Число')} .value=${live(typed)}
          @input=${(e: Event) => {
            d.typed = (e.currentTarget as HTMLInputElement).value;
            pop.refresh();
          }}>
        ${heals ? [cure, hurt] : [hurt, cure]}
      </div>
      <div class="hpop-note">${roll && d.typed === null ? t`Из броска «${rollName(roll) || roll.formula}».` : nothing}
        ${n === undefined ? t('Впишите число: стол сам ничего не считает.') : t`Половина — ${shareOf(n, 'half')}.`}
        ${save ? html`<div class="gm-hits-save">${save}</div>` : nothing}${c.gm?.save && c.gm.save.dc === undefined ? html`<div>${t`В листе не выбрана «${magicWords(store).stat}», поэтому кто спасся, решаете вы. Выберите её, и стол скажет сам.`}</div>` : nothing}${c.gm?.saves ? html`<div>${t('Доли по спасброскам — для урона. Лечение получат все целиком, кроме тех, кому долю выбрали вы.')}</div>` : nothing}${c.gm?.dealt ? html`<b>${t('По этой строке хиты уже менялись.')}</b>` : nothing}</div>
      ${ask.length > 0 ? html`<div class="hpop-row"><button class="sh-btn" type="button" data-act="saves" ?disabled=${!still} title=${t('Игроков на связи стол попросит бросить, за остальных бросит сам и скрыто. Хиты не изменятся, пока вы не нажмёте «Нанести урон»')}
        @click=${() => void askSaves(id, ask)}>${t('Попросить спасброски')}</button></div>` : nothing}
      ${all.length > 2 ? html`<div class="gm-hit"><span class="gm-hit-name">${t`Всем сразу: ${all.length}`}</span>${seg(all, t('Всем сразу'), null)}</div>` : nothing}
      ${c.gm?.also ? html`<div class="hpop-note">${t`Игрок не видел, но в области: ${c.gm.also.map((f) => f.name).join(', ')}. Решите, задело ли их.`}</div>` : nothing}
      ${c.gm?.self ? html`<div class="hpop-note">${t`${c.caster.name} тоже в области своего приёма. Решите, задело ли.`}</div>` : nothing}
      ${rows.length > 0 ? html`<div class="gm-hit-list">${repeat(standing, (r) => r.key, row)}</div>
        ${lying.length > 0 ? html`<div class="hpop-note">${t('Уже лежат. Урон и просьба о спасброске их обходят, пока вы не выберете долю; лечение получат.')}</div>
          <div class="gm-hit-list fell">${repeat(lying, (r) => r.key, row)}</div>` : nothing}`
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
    pop.open(at, () => body(id), { label: wordOf(castOf(id)), width: WIDTH });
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
  const labels = new Set<() => void>();
  journal.onChange(() => {
    follow();
    for (const fn of [...labels]) fn();
  });

  /** The same button on a label over the bottom panel, until the hit points were changed at this line. */
  table.slots.castAct = (id, close) => {
    const c = castOf(id);
    if (!c?.gm?.deals || c.gm.alone || c.gm.dealt) return null;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'sh-btn';
    el.textContent = wordOf(c);
    el.title = titleOf(c);
    el.addEventListener('click', () => toggle(id, el));
    const watch = (): void => {
      if (castOf(id)?.gm?.dealt) close();
    };
    labels.add(watch);
    return { el, dispose: () => labels.delete(watch) };
  };
  /** The roll of its damage or healing takes the place of the label of the cast, with the button. */
  table.slots.castOfRoll = (e) => {
    const said = e.said;
    if (said?.kind !== 'cast' || (said.part !== 'damage' && said.part !== 'heal')) return null;
    // the names come in the language of the page here and as the file has them there
    const sameAbility = (c: JournalCast): boolean => (c.gm?.ability !== undefined && e.from ? c.gm.ability === e.from.ref : starter.original(c.ability) === starter.original(said.of));
    return journal.entries().filter((x) => x.kind === 'cast' && sameAbility(x.cast) && nameKey(x.cast.by) === nameKey(e.by)).at(-1)?.id ?? null;
  };

  // an ability that takes nobody (a dash, a summons) has no damage to give out
  table.slots.castLine = (id) => (castOf(id)?.gm?.alone ? html`` : html`<button type="button" class="jr-reply gm-hits-open" title=${titleOf(castOf(id))}
    @click=${(e: Event) => toggle(id, e.currentTarget as Element)}>${wordOf(castOf(id))}${castOf(id)?.gm?.dealt ? ' ✓' : ''}</button>`);
}
