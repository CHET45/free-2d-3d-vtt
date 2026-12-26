// The left part of the bottom panel (the approved mockup's .vit): the avatar, the name
// over a grid of bars — hit points first, then the pinned counters, column after column — and the chips «Защита» and
// speed. Its width follows the number of columns only. On a phone it is a pill of the character played: its number
// opens the same popover of damage and healing, and a button the list of the party (party-list.ts).

import { html, nothing, type TemplateResult } from 'lit-html';
import type { Counter } from '../../../shared/model.ts';
import { formatFeetChip } from '../../../shared/units.ts';
import type { CharGm, CharSheet, CharView, Hp } from '../../../shared/view.ts';
import { icon } from '../../shell/icons.ts';
import { isPhone, onPhone } from '../../shell/phone.ts';
import { woundsText } from '../tokens/plates.ts';
import { barsPerColumn, counterGrid, VIT, type GridCell } from '../state/panel.ts';
import { defenseOf, defenseTokens, hasSheet, hpPercent } from '../state/read.ts';
import { cardSubject, shownToken } from '../state/select.ts';
import type { Target } from '../state/store.ts';
import type { Table } from '../table.ts';
import { COUNTER_LIST_POP, counterBar, counterList } from './counter-list.ts';
import { openDefensePop } from './def-pop.ts';
import { deathSaveRoll } from '../state/rolls.ts';
import { dying } from './conditions.ts';
import { openHpPop } from './hp-pop.ts';
import { avatar, enterBlock, hpStep } from './parts.ts';
import { PARTY_LIST_POP, partyPop } from './party-list.ts';
import { mountView, type Tpl, type View } from './view.ts';
import { t } from '../../../shared/i18n.ts';

/** The width one more column of bars adds, in em of the panel's font: a bar and the gap before it. */
const COLUMN_EM = VIT.bar + VIT.colGap;

type PopKind = 'hp' | 'number' | 'list' | 'def' | 'party';

/** How tall the panel is and how many columns of bars it may give the left part. */
export interface PanelForm {
  /** Slot rows of the panel, 1..4. */
  rows(): number;
  /** The most columns of bars for which the panel stays inside the stage. */
  maxColumns(): number;
}

/** The panel's rows and the columns of bars it lets the left part take (shell.grid, shell.form: layout.ts panelForm). */
export function shellForm(table: Pick<Table, 'ctx'>): PanelForm {
  const shell = table.ctx.ui.shell;
  return { rows: () => shell.grid.rows(), maxColumns: () => shell.form().columns };
}

const by = (e: MouseEvent): number => (e.shiftKey ? 5 : 1);
const percent = (share: number): string => `${(Math.min(1, Math.max(0, share)) * 100).toFixed(1)}%`;
/** The hit point button's title: what it opens, and the whole reading, which a narrow bar may cut at the temporary points. */
export const hpTitle = (v: Hp): string =>
  t`Урон, лечение, временные хиты. Сейчас: ${v.hp} / ${v.hpMax}${v.hpTemp > 0 ? t`, +${v.hpTemp} врем.` : ''}`;

/** The temporary points beside the number; under a finger «−» and «+» are wide and the bare «+5» has room (table.css). */
const temp = (n: number): Tpl => html`<span class="tm">${t`+${n} врем.`}</span><span class="tm tm-short" aria-hidden="true">+${n}</span>`;

/** `form`: the panel's rows and columns; without it the shell's, and this part tells the shell the columns it wants. */
export function mountVitals(host: HTMLElement, table: Table, form?: PanelForm): View {
  const { store } = table;
  const shell = table.ctx.ui.shell;
  const own = form === undefined;
  const panel = form ?? shellForm(table);
  /** Columns of bars the counters want and the columns drawn by this paint, for the shell (the panel gives the width
   *  it can); told once the paint is done. */
  let bars = { want: 0, shown: 0 };
  const report = (want: number, shown: number): void => {
    bars = { want, shown };
  };
  /** Nothing is shown before the first snapshot; afterwards the part keeps its last state while the server is away. */
  let seen = false;
  let dead = false;
  /** The rows and columns the last paint was laid for: a relayout that changes neither paints nothing. */
  let laidFor = '';
  const formKey = (): string => `${panel.rows()}|${panel.maxColumns()}`;
  /**
   * The popover this part opened last: its anchor, what it is and whose. The list follows the store while it is open;
   * any of them closes when the subject changes, so that a number never lands on another character.
   */
  let popAt: Element | null = null;
  let popKind: PopKind = 'hp';
  let popFor = '';
  /** The subject of the last paint, as a key; '' for none. */
  let subject = '';
  const keyOf = (t: Target): string => `${t.char}|${t.token ?? ''}`;
  const opened = (at: Element, kind: PopKind, t: Target): void => {
    popAt = at;
    popKind = kind;
    popFor = keyOf(t);
  };

  const nameOf = (t: Target, char: CharView): string => (t.token ? store.nameOf(t.token) : char.name);

  function toggle(anchor: Element, open: () => void): void {
    if (shell.pop.isOpen(anchor)) shell.pop.close();
    else open();
  }

  /** A press on the hit points: a number, then damage, healing or temporary points. */
  const openHp = (target: Target) => (e: Event): void => {
    const at = e.currentTarget as Element;
    toggle(at, () => {
      openHpPop(table, at, target);
      opened(at, 'hp', target);
    });
  };

  function hpBar(target: Target, v: Hp): Tpl {
    return html`<div class="bar hp">
      <i style=${`width:${percent(hpPercent(v))}`}></i>
      <button class="pm" type="button" aria-label=${t('Убавить хиты')} @click=${(e: MouseEvent) => hpStep(table, target, -by(e))}>−</button>
      <button class="mid" type="button" title=${hpTitle(v)} @click=${openHp(target)}><span class="bv">${v.hp} / ${v.hpMax}</span>${v.hpTemp > 0
        ? temp(v.hpTemp)
        : nothing}</button>
      <button class="pm" type="button" aria-label=${t('Прибавить хиты')} @click=${(e: MouseEvent) => hpStep(table, target, by(e))}>+</button>
    </div>`;
  }

  /** A counter's bar of the grid; its number opens the number popover. */
  const counterBarOf = (t: Target, c: Counter): Tpl => counterBar(table, t, c, { onNumber: (at) => opened(at, 'number', t) });

  /** Every counter of the subject, pinned or not (counter-list.ts); a row's number opens its popover at the bar «ещё». */
  const list = (t: Target): TemplateResult => counterList(table, t, { numberAt: () => popAt, onNumber: (at) => opened(at, 'number', t) });

  function moreBar(target: Target, n: number): Tpl {
    const open = (e: Event) => {
      const at = e.currentTarget as Element;
      // a second click closes the list; when the number popover of a row stands here, it brings the list back
      if (shell.pop.isOpen(at) && popKind === 'list') {
        shell.pop.close();
        return;
      }
      shell.pop.open(at, () => list(target), COUNTER_LIST_POP);
      opened(at, 'list', target);
    };
    return html`<button class="bar more" type="button" aria-haspopup="dialog" title=${t('Все счётчики')} @click=${open}><span class="mid">${t`ещё ${n}`}</span></button>`;
  }

  function cell(t: Target, hp: Hp | null, c: GridCell): Tpl {
    if (c.kind === 'hp') return hp ? hpBar(t, hp) : nothing;
    if (c.kind === 'counter') return counterBarOf(t, c.c);
    return moreBar(t, c.n);
  }

  /** «Защита»: the server's number; a press shows what it is made of (#defpop). */
  function defenseChip(target: Target, sheet: CharSheet | CharGm): Tpl {
    const d = defenseOf(sheet, defenseTokens(sheet, table.store.tokensOf(sheet.id), target.token));
    const open = (e: Event) => {
      const at = e.currentTarget as Element;
      toggle(at, () => {
        openDefensePop(table, at, target.char, target.token);
        opened(at, 'def', target);
      });
    };
    return html`<button class="sh-chip vch-def" type="button" aria-haspopup="dialog" title=${t`Защита ${d.value}: из чего сложена`}
      @click=${open}><span class="vch-t">${t('Защита')} <b>${d.value}</b></span></button>`;
  }

  /** The first thing a player's character at 0 hit points does on its turn, until three marks end it. */
  const deathChip = (target: Target): Tpl => html`<button class="sh-chip vch-death" type="button" title=${t('Спасбросок от смерти: d20, 10 и больше — успех. Отметку ставите в листе')}
    ?disabled=${store.phase() !== 'ready'} @click=${() => void table.rolls.roll(deathSaveRoll(target.char, target.token ?? undefined))}><span class="vch-t">${t('Спасбросок от смерти')}</span></button>`;

  /** The chip beside the name: «Не на сцене» for a character without a figurine, else what the GM layer puts there. */
  const chip = (target: Target, char: CharView): Tpl => (target.token === null
    ? html`<span class="sh-chip">${t('Не на сцене')}</span>`
    : table.slots.vitalsChip?.(target, char) ?? nothing);

  /** The own character, and every one of the GM's. Until the character file v2 every counter counts as pinned. */
  function editable(target: Target, char: CharView, hp: Hp | null): Tpl {
    const pinned = store.countersOf(target);
    const per = barsPerColumn(panel.rows());
    const grid = counterGrid(pinned, per, panel.maxColumns());
    const cols = grid.columns.length;
    report(Math.ceil((1 + pinned.length) / per), cols);
    const sheet = hasSheet(char) ? char : null;
    const name = nameOf(target, char);
    return html`<div class=${`vit vit-c${cols}`} style=${`--vit-cols:${cols}`} role="group" aria-label=${name}>
      ${avatar(char, 40, table.assetUrl)}
      <div class="vit-main">
        <div class="vit-nm"><span class="vit-name" title=${name}>${name}</span>${chip(target, char)}</div>
        <div class="vit-grid">${grid.columns.map((col) => html`<div class="vit-col">${col.map((c) => cell(target, hp, c))}</div>`)}</div>
      </div>
      ${sheet
        ? html`<div class="vch sh-chips">${dying(table, target) ? html`${deathChip(target)}${defenseChip(target, sheet)}` : html`${defenseChip(target, sheet)}<span class="sh-chip"
            title=${t`Скорость ${formatFeetChip(sheet.speed)}`}><span class="vch-t">${formatFeetChip(sheet.speed)}</span></span>`}</div>`
        : nothing}
    </div>`;
  }

  /** Somebody else's character: who it is, and its hit points when the view carries them; nothing to press. */
  function readOnly(target: Target, char: CharView, hp: Hp | null): Tpl {
    const name = nameOf(target, char);
    const { wounds, down } = (target.token === null ? undefined : store.token(target.token)) ?? {};
    report(1, 1);
    return html`<div class="vit vit-ro vit-c1" style="--vit-cols:1" role="group" aria-label=${name}>
      ${avatar(char, 40, table.assetUrl)}
      <div class="vit-main">
        <div class="vit-nm"><span class="vit-name" title=${name}>${name}</span></div>
        ${hp
          ? html`<div class="vit-grid"><div class="vit-col"><div class="bar hp ro" role="img" aria-label=${t`Хиты ${hp.hp} из ${hp.hpMax}`}>
              <i style=${`width:${percent(hpPercent(hp))}`}></i><span class="mid"><span class="bv">${hp.hp} / ${hp.hpMax}</span>${hp.hpTemp > 0
                ? temp(hp.hpTemp)
                : nothing}</span>
            </div></div></div>`
          : wounds === undefined ? nothing : html`<div class="vit-wounds">${woundsText(wounds, down)}</div>`}
      </div>
    </div>`;
  }

  function pill(): Tpl {
    const main = store.mainChar();
    const char = main === null ? undefined : store.char(main);
    if (main === null || !char) return nothing;
    const token = shownToken(store, main);
    const target: Target = { char: main, token };
    // the popovers of the pill close with a change of whose it is
    subject = keyOf(target);
    const hp = store.hpOf(target);
    const mayHp = hp !== null && store.access(main) !== 'none';
    const read = !hp ? nothing : !mayHp ? html`<span class="hp-read">${hp.hp} / ${hp.hpMax}</span>`
      : html`<button class="sh-btn hp-read pill-hp" type="button" aria-haspopup="dialog" title=${hpTitle(hp)} @click=${openHp(target)}>${hp.hp} / ${hp.hpMax}${hp.hpTemp > 0
        ? html`<span class="tm">+${hp.hpTemp}</span>`
        : nothing}</button>`;
    const openParty = (e: Event): void => {
      const at = e.currentTarget as Element;
      toggle(at, () => {
        shell.pop.open(at, () => partyPop(table), PARTY_LIST_POP);
        opened(at, 'party', target);
      });
    };
    const party = html`<button class="icon-btn step pill-party" type="button" aria-haspopup="dialog" aria-label=${t('Отряд')} title=${t('Отряд')} @click=${openParty}>${icon('party')}</button>`;
    if (token === null) {
      const why = enterBlock(table, main);
      const enters = why === null && store.canEnter(main);
      return html`<div class="panel pill away">
        <button class="pill-avatar" type="button" aria-label=${why ?? t`${char.name} — не на сцене. Щёлкните, чтобы выйти`}
          ?disabled=${!enters} @click=${() => void table.enterScene(main)}>${avatar(char, 36, table.assetUrl)}<span class="plus" aria-hidden="true">+</span></button>
        ${enters ? html`<button class="sh-btn pri pill-enter" type="button" @click=${() => void table.enterScene(main)}>${t('Выйти на сцену')}</button>` : nothing}
        ${read}
        ${party}
      </div>`;
    }
    return html`<div class="panel pill">
      <button class="pill-avatar" type="button" aria-label=${t('Открыть лист персонажа')} @click=${() => table.openSheet(target)}>${avatar(char, 36, table.assetUrl)}</button>
      <button class="icon-btn step" type="button" aria-label=${t('К фигурке')} title=${t('К фигурке')} @click=${() => { store.select(token); table.focusToken(token); }}>⌖</button>
      ${read}
      ${dying(table, target)
        ? html`<button class="sh-btn pill-death" type="button" aria-label=${t('Спасбросок от смерти')} title=${t('Спасбросок от смерти: d20, 10 и больше — успех. Отметку ставите в листе')}
            ?disabled=${store.phase() !== 'ready'} @click=${() => void table.rolls.roll(deathSaveRoll(target.char, target.token ?? undefined))}>d20</button>`
        : nothing}
      ${mayHp
        ? html`<button class="icon-btn step" type="button" aria-label=${t('Убавить')} @click=${(e: MouseEvent) => hpStep(table, target, -by(e))}>−</button><button
            class="icon-btn step" type="button" aria-label=${t('Прибавить')} @click=${(e: MouseEvent) => hpStep(table, target, by(e))}>+</button>`
        : nothing}
      ${party}
    </div>`;
  }

  function template(): Tpl {
    laidFor = formKey();
    subject = '';
    seen ||= store.phase() === 'ready';
    // no grid of bars until one is drawn below
    report(0, 0);
    if (!seen) return nothing;
    // the GM plays no character: the selected figurine stays his subject on a phone too
    if (isPhone() && table.role === 'player') return pill();
    const t = cardSubject(store);
    const char = t ? store.char(t.char) : undefined;
    if (!t || !char) return nothing;
    subject = keyOf(t);
    const hp = store.hpOf(t);
    return store.access(t.char) === 'none' ? readOnly(t, char, hp) : editable(t, char, hp);
  }

  const view = mountView(host, store, ['chars', 'tokens', 'selection', 'settings', 'turn', 'pending', 'phase'], () => {
    const out = template();
    if (own) shell.bars({ ...bars, column: COLUMN_EM });
    // after this paint, so that the anchor is the one on the page: the open list shows the values just painted
    if (popAt) queueMicrotask(() => {
      if (!popAt || !shell.pop.isOpen(popAt)) popAt = null;
      else if (popFor !== subject) shell.pop.close();
      // the lists and «Защита» show the values just painted
      else if (popKind === 'list' || popKind === 'def' || popKind === 'party') shell.pop.refresh();
    });
    return out;
  });

  const redraw = () => view.refresh();
  const offPhone = onPhone(redraw);
  // the stage or the cell size changed: the grid may take more or fewer columns now
  shell.onChange(() => {
    if (!dead && formKey() !== laidFor) view.refresh();
  });

  return {
    host,
    refresh: view.refresh,
    dispose() {
      dead = true;
      view.dispose();
      offPhone();
    },
  };
}
