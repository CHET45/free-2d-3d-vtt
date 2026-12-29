// Pieces several panels share: the avatar, the HP bar, quick HP, a counter row and the two-step button.

import { html, nothing } from 'lit-html';
import { DEFAULT_COLOR, isHexColor } from '../../../shared/figure.ts';
import { assetUrl } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import { t } from '../../../shared/i18n.ts';
import { keepWithin, stepped } from '../../../shared/vitals.ts';
import type { Counter, Id } from '../../../shared/model.ts';
import type { CharView, Hp } from '../../../shared/view.ts';
import { canAct } from '../state/can.ts';
import { setCounterCur, setHp } from '../state/edits.ts';
import type { Step } from '../state/edits.ts';
import { parseNumber } from '../state/parse.ts';
import { hpPercent } from '../state/read.ts';
import type { Target } from '../state/store.ts';
import { bringBack } from '../picture-back.ts';
import type { Table } from '../table.ts';
import { whyNot } from './errors.ts';
import { field } from './field.ts';
import type { Tpl } from './view.ts';

/** How long a two-step button waits for its second click. */
const ARM_MS = 3000;
/** The same leading signs that parseNumber reads as a change rather than a value. */
const SIGNED = /^\s*[+\-\u{2212}\u{2013}]/u;

/** Colours reach a style attribute; only a checked hex colour may. */
export const safeColor = (color: string): string => (isHexColor(color) ? color : DEFAULT_COLOR);

/** Why the character played cannot be brought onto the scene right now; null when it can. Putting one's figurine down is acting. */
export function enterBlock(table: Table, charId: Id): string | null {
  const { store } = table;
  if (store.phase() !== 'ready') return t('Нет связи с сервером');
  const c = store.char(charId);
  return c !== undefined && !canAct(store.me(), c, store.settings()) ? whyNot(store.settings()) : null;
}

function firstLetter(name: string): string {
  const first = [...name.trim()][0];
  return first ? first.toLocaleUpperCase('ru') : '?';
}

const shown = (e: Event) => ((e.currentTarget as HTMLElement).hidden = false);
const broken = (e: Event) => {
  const face = e.currentTarget as HTMLImageElement;
  face.hidden = true;
  bringBack(face);
};

/** The portrait; without one, or when it does not load: the first letter of the name, or `letters`, on the look's colour. */
export function avatar(c: Pick<CharView, 'name' | 'portrait' | 'look'>, size: number, url = assetUrl, letters = firstLetter(c.name)): Tpl {
  const picture = c.portrait ? url(c.portrait) : null;
  return html`<span class="avatar" style=${`--av-size:${size}px;--av-color:${safeColor(c.look.color)}`} aria-hidden="true"
    ><b>${letters}</b>${picture
      ? html`<img src=${picture} alt="" loading="lazy" draggable="false" @load=${shown} @error=${broken}>`
      : nothing}</span>`;
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

export function hpBar(v: Hp): Tpl {
  const share = hpPercent(v);
  const band = share > 0.5 ? 'hp-high' : share > 0.25 ? 'hp-mid' : 'hp-low';
  // temporary HP sits on top of the fill; when the bar is full it takes the end of it
  const temp = v.hpTemp > 0 && v.hpMax > 0 ? Math.min(1, Math.max(0.06, v.hpTemp / v.hpMax)) : 0;
  return html`<span class="hpbar" role="img" aria-label=${t`Хиты ${v.hp} из ${v.hpMax}`}
    ><i class=${band} style=${`width:${percent(share)}`}></i>${temp > 0
      ? html`<i class="hp-temp" style=${`left:${percent(Math.min(share, 1 - temp))};width:${percent(temp)}`}></i>`
      : nothing}</span>`;
}

/** HP of a target changed by `by`, within zero and the maximum; the store's value of this moment, not of the last render. */
export function hpStep(table: Table, who: Target, by: number): void {
  const now = table.store.hpOf(who);
  if (!now) return;
  table.store.patchVitals(who, setHp(stepped(now.hp, by, now.hpMax, LIMITS.hp), { was: now.hp, by }));
}

/** A typed value of HP or a counter: "23" sets it within `range`, "+5" and "-7" change it within zero and `max`. */
export function readVital(text: string, current: number, range: readonly [number, number], max: number): number | undefined {
  const value = parseNumber(text, current, { min: range[0], max: range[1], relative: true });
  return value === undefined || !SIGNED.test(text) ? value : keepWithin(value, current, max);
}

/** The step a typed "+5" or "-7" is; undefined for a plain number, which is set as it is. */
export function typedStep(text: string, current: number): Step | undefined {
  const by = SIGNED.test(text) ? parseNumber(text, 0, { min: -LIMITS.counter[1], max: LIMITS.counter[1], relative: true }) : undefined;
  return by === undefined ? undefined : { was: current, by };
}
/** A step is sent also when the number shown would not change (`anyway` of a field), as a press of a button is. */
export const isStep = (text: string): boolean => !!typedStep(text, 0)?.by;

const step = (e: MouseEvent): number => (e.shiftKey ? 5 : 1);

/** Bar, "23 / 31", minus, a field that takes "+5" and "-7", plus. Minus and plus change by 1, by 5 with Shift. */
export function quickHp(table: Table, who: Target, v: Hp, disabled: boolean): Tpl {
  return html`<div class="quick-hp">
    ${hpBar(v)}
    <span class="hp-read">${v.hp} / ${v.hpMax}${v.hpTemp > 0 ? html` <span class="chip temp">${t`+${v.hpTemp} врем.`}</span>` : nothing}</span>
    <span class="stepper">
      <button class="icon-btn step" type="button" aria-label=${t('Убавить')} ?disabled=${disabled} @click=${(e: MouseEvent) => hpStep(table, who, -step(e))}>−</button>
      <input class="inp num" inputmode="numeric" aria-label=${t('Хиты')} title=${t('Введите число, −7 или +5 и нажмите Enter')} ?disabled=${disabled}
        ${field<number>({
          value: v.hp,
          parse: (text, current) => readVital(text, current, LIMITS.hp, table.store.hpOf(who)?.hpMax ?? v.hpMax),
          anyway: isStep, commit: (hp, _shown, text) => table.store.patchVitals(who, setHp(hp, typedStep(text, v.hp))),
          reset: true,
        })}>
      <button class="icon-btn step" type="button" aria-label=${t('Прибавить')} ?disabled=${disabled} @click=${(e: MouseEvent) => hpStep(table, who, step(e))}>+</button>
    </span>
  </div>`;
}

/** A counter as the store holds it this moment; `c` when the store has it no more. */
export const latestCounter = (table: Table, who: Target, c: Counter): Counter => table.store.countersOf(who).find((x) => x.id === c.id) ?? c;

/** A counter's value changed by `by`, within zero and its maximum (or the limit when it has none) and never beyond. */
export function counterStep(table: Table, who: Target, c: Counter, by: number): void {
  const now = latestCounter(table, who, c);
  table.store.patchVitals(who, setCounterCur(c.id, stepped(now.cur, by, now.max ?? LIMITS.counter[1], LIMITS.counter), { was: now.cur, by }));
}

/** Name, minus, the value (it takes "+1" and "-3"), "/ max", plus. Only the value changes here, which a sheet lock leaves open. */
export function counterRow(table: Table, who: Target, c: Counter, access: 'full' | 'vitals' | 'none'): Tpl {
  const editable = access !== 'none';
  const latest = (): Counter => latestCounter(table, who, c);
  const change = (by: number) => counterStep(table, who, c, by);
  return html`<div class="counter-row">
    <span class="counter-name" title=${c.name}>${c.name}</span>
    ${editable ? html`<button class="icon-btn step" type="button" aria-label=${t('Убавить')} @click=${(e: MouseEvent) => change(-step(e))}>−</button>` : nothing}
    <input class="inp num" inputmode="numeric" aria-label=${c.name} ?disabled=${!editable}
      ${field<number>({
        value: c.cur,
        parse: (text, current) => readVital(text, current, LIMITS.counter, latest().max ?? LIMITS.counter[1]),
        anyway: isStep, commit: (cur, _shown, text) => table.store.patchVitals(who, setCounterCur(c.id, cur, typedStep(text, c.cur))),
        reset: true,
      })}>
    <span class="counter-max">${c.max === null ? '' : `/ ${c.max}`}</span>
    ${editable ? html`<button class="icon-btn step" type="button" aria-label=${t('Прибавить')} @click=${(e: MouseEvent) => change(step(e))}>+</button>` : nothing}
  </div>`;
}

const armed = new WeakMap<HTMLElement, number>();

function disarm(button: HTMLElement): void {
  window.clearTimeout(armed.get(button));
  armed.delete(button);
  button.removeAttribute('data-armed');
}

/**
 * A button that asks once more before it acts: the first click shows the confirmation for three seconds. The state
 * lives on the element, outside what lit-html renders, so a re-render while it waits keeps it.
 */
export function twoStep(label: string, confirm: string, run: () => void, o: { cls?: string; title?: string; disabled?: boolean } = {}): Tpl {
  const click = (e: Event) => {
    const button = e.currentTarget as HTMLElement;
    if (!button.hasAttribute('data-armed')) {
      button.setAttribute('data-armed', '');
      armed.set(button, window.setTimeout(() => disarm(button), ARM_MS));
      return;
    }
    disarm(button);
    run();
  };
  return html`<button class=${`btn two-step ${o.cls ?? ''}`} type="button" title=${o.title ?? nothing} ?disabled=${o.disabled ?? false} @click=${click}
    ><span class="ts-label">${label}</span><span class="ts-confirm">${confirm}</span></button>`;
}
