// The damage of an attack in the GM's hands: its label over the bottom panel waits with the number and says whom it goes
// to, the figurine chosen on the scene by the ordinary click, tap or press in the strip of turns. Nothing is taken over for
// it: figurines are chosen and dragged as ever, and two labels never fight for a target, each offers the one chosen now.
// One press takes the hit points and the label is gone; the line of the roll in the journal then wears a mark, which every
// page of the GM has and Ctrl+Z takes off (shared/step.ts). The same row opens from that line, when the label is gone.

import { html, nothing, render, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { Id } from '../../../shared/model.ts';
import { rollLineId } from '../../../shared/journal.ts';
import type { RollEvent } from '../../../shared/protocol.ts';
import type { Target } from '../../table/state/store.ts';
import type { Table } from '../../table/table.ts';
import { changeHp, readAmount } from '../../table/ui/hp-pop.ts';
import { t } from '../../../shared/i18n.ts';
import { onTheWay } from '../undo.ts';
import { watchDealt } from './dealt.ts';

const WIDTH = 330;
/** A label that is gone lets the one over it down under the pointer: the second click of a double one is not for that one, ms. */
const AGAIN_MS = 450;

/** The damage of an attack: that of an ability goes to its targets by the line of its cast (cast-damage.ts). */
export const isHitDamage = (e: RollEvent): boolean => e.from?.kind === 'damage' && e.said?.kind === 'damage' && e.total > 0;

/** Fills `slots.rollAct` and `slots.rollLine`. */
export function mountHitDamage(table: Table): void {
  const { store, journal } = table;
  const { pop } = table.ctx.ui.shell;
  /** The number as the GM wrote it over the roll's. */
  const typed = new Map<Id, string>();
  let pressed = -AGAIN_MS;
  const dealt = watchDealt(journal, 'roll', onTheWay(table));
  const rollAt = (line: string): RollEvent | null => {
    const e = journal.entries().find((x) => x.id === line);
    return e?.kind === 'roll' ? e.roll : null;
  };
  const isDealt = (line: string): boolean => {
    const e = journal.entries().find((x) => x.id === line);
    return e?.kind === 'roll' && e.dealt !== undefined;
  };

  /** Whom it goes to: the chosen figurine, unless it is the one that struck. */
  function targetOf(e: RollEvent): { target: Target; name: string } | null {
    const id = store.selection();
    const tok = id === null ? undefined : store.token(id);
    if (!tok || (e.figure ? e.figure.token === tok.id : e.char?.id === tok.char)) return null;
    const target = { char: tok.char, token: tok.id };
    return store.hpOf(target) ? { target, name: store.nameOf(tok.id) || t('Без имени') } : null;
  }

  function row(e: RollEvent, after: () => void): TemplateResult {
    const to = targetOf(e);
    if (!to) return html`<span class="hit-whom">${t('Выберите, кому')}</span>`;
    const text = typed.get(e.id) ?? String(e.total);
    const n = readAmount(text);
    return html`<input class="inp num hpop-in" type="number" min="0" inputmode="numeric" aria-label=${t('Сколько хитов')} .value=${live(text)}
        @input=${(k: Event) => {
          typed.set(e.id, (k.currentTarget as HTMLInputElement).value);
          told();
        }}>
      <button class="sh-btn hit-deal" type="button" title=${t`Нанести урон: ${to.name}`} ?disabled=${store.phase() !== 'ready' || !n} @click=${() => {
        if (!n || performance.now() - pressed < AGAIN_MS) return;
        pressed = performance.now();
        // one press, one step of Ctrl+Z; the server marks the line with it
        store.asStep(() => changeHp(store, to.target, 'dmg', n), rollLineId(e.id), dealt.knew(rollLineId(e.id)));
        typed.delete(e.id);
        after();
      }}>${t`Нанести урон: ${to.name}`}</button>`;
  }

  const shown = new Set<() => void>();
  let open: Element | null = null;
  const told = (): void => {
    for (const fn of [...shown]) fn();
    if (open && pop.isOpen(open)) pop.refresh();
    else open = null;
  };
  store.on(['selection', 'tokens', 'chars', 'phase'], told);
  journal.onChange(told);

  table.slots.rollAct = (e, close) => {
    if (!isHitDamage(e)) return null;
    const el = document.createElement('span');
    el.className = 'hit-row';
    // Escape leaves the number and the button; the figurine chosen for the damage stays chosen
    el.addEventListener('keydown', (k) => {
      if (k.key !== 'Escape') return;
      k.preventDefault();
      k.stopPropagation();
      (k.target as HTMLElement).blur();
    });
    const draw = (): void => {
      // dealt from another page of the GM, or from the journal
      if (isDealt(rollLineId(e.id))) close();
      else render(row(e, close), el);
    };
    shown.add(draw);
    draw();
    return { el, dispose: () => shown.delete(draw) };
  };

  table.slots.rollLine = (line) => {
    const e = rollAt(line);
    if (!e || !isHitDamage(e)) return nothing;
    return html`<button type="button" class="jr-reply" title=${t('Урон фигурке, выбранной на сцене')} @click=${(k: Event) => {
      const at = k.currentTarget as Element;
      if (pop.isOpen(at)) return pop.close();
      open = at;
      pop.open(at, () => {
        const now = rollAt(line);
        return html`<div class="hpop"><div class="hpop-row">${now ? row(now, () => pop.close()) : nothing}</div>
          <div class="hpop-note">${isDealt(line) ? html`<b>${t('По этой строке хиты уже менялись.')}</b>` : t('Урон получит фигурка, выбранная на сцене.')}</div></div>`;
      }, { label: t('Нанести урон'), width: WIDTH });
    }}>${isDealt(line) ? t('Нанести урон ✓') : t('Нанести урон')}</button>`;
  };
}
