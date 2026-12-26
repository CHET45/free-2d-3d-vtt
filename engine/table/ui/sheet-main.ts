// The tab «Персонаж» of the sheet (the approved mockup's #t-main): one scroll of sections, each
// folding by its heading — «Основное» (in «Правка»: name, level, class, origin, profession, the stat of cursed energy,
// speed, hit points), «Характеристики и навыки» and «Бой» (sheet-rolls.ts), «Ресурсы», «Техники», «Особенности»,
// «Достаток», the sections of one's own, and the foot «Экспорт» (in «Правка» also «Отказаться от персонажа»). Every field
// writes through the sheet's ops (shared/sheet-ops.ts) or the edits of version 1.

import { html, nothing } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { newId } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { AbilityView } from '../../../shared/view.ts';
import type {
  Bonus, BonusTarget, Counter, CounterReset, Feature, FeatureSource, FeatureWhen, Id, Section, SectionRow,
} from '../../../shared/model.ts';
import { isBonusRef, SKILLS } from '../../../shared/sheet.ts';
import { STAT_NAMES } from '../../../shared/sheet-calc.ts';
import { formatFeet } from '../../../shared/units.ts';
import {
  addElement, dropCounter, patchElement, pinCounter, removeElement, setCounter, setCounterCur, setCounterReset, setHp, setHpMax, setHpTemp, setSheet,
} from '../state/edits.ts';
import { byLink } from '../state/can.ts';
import { magicWords } from '../state/magic.ts';
import { damageFormula } from '../state/rolls.ts';
import { parseMax, parseNumber, parseText } from '../state/parse.ts';
import { drawnIcon } from './ability-icon.ts';
import { field } from './field.ts';
import { abilityMark, abilityRolls, abilityTarget } from './hotbar.ts';
import { infoTip } from './info-tip.ts';
import { openNumberPop } from './number-pop.ts';
import { counterStep, isStep, latestCounter, readVital, safeColor, twoStep, typedStep } from './parts.ts';
import { reorderHandle } from './reorder.ts';
import { restButtons } from './rest.ts';
import { combatBlock, nextRoll, onBar, rolling, statsBlock } from './sheet-rolls.ts';
import {
  bonusTargets, bonusText, download, exportFile, FEATURE_SOURCE, FEATURE_WHEN, foldHead, listHandle, ofLimit, sourceWord, statOptions, v2,
  wealthRule, whenWord, type SectionCtx,
} from './sheet-sections.ts';
import type { Tpl } from './view.ts';
import { isPhone } from '../../shell/phone.ts';
import { t } from '../../../shared/i18n.ts';

/** What «Персонаж» needs of the sheet beyond the context: the name field to focus, the counter field, the actions. */
export interface MainHooks {
  takeName(el?: Element): void;
  /** «Отказаться от персонажа» (the owner's, in «Правка»). */
  release(): void;
}

const RESET_WORD: ReadonlyArray<readonly [CounterReset, string]> = [['none', t('нет')], ['short', t('короткий')], ['long', t('длинный')]];
const resetWord = (r: CounterReset): string => RESET_WORD.find(([k]) => k === r)?.[1] ?? t('нет');
const ROW_KINDS: ReadonlyArray<readonly [SectionRow['kind'], string]> = [
  ['text', t('текст')], ['number', t('число')], ['counter', t('счётчик')], ['roll', t('бросок')], ['list', t('список')],
];
const percent = (share: number) => `${(Math.max(0, Math.min(1, share)) * 100).toFixed(1)}%`;
const counterValue = (c: Counter): string => (c.max === null ? String(c.cur) : `${c.cur} / ${c.max}`);

const textOf = (max: number, required = false) => (t: string) => parseText(t, { max, required });

/** An `.item.x` row: its head opens and closes it, `.more` holds the rest. */
function itemRow(ctx: SectionCtx, key: string, head: Tpl, more: () => Tpl, o: { cls?: string; open?: boolean; order?: { list: string; id: Id; handle: Tpl } } = {}): Tpl {
  const open = o.open ?? ctx.ui.isOpen(key);
  return html`<div class=${`item x${open ? ' open' : ''}${o.cls ? ` ${o.cls}` : ''}`} data-key=${key}
    data-reorder-item=${o.order?.list ?? nothing} data-id=${o.order?.id ?? nothing}>
    <div class="t" role="button" tabindex="0" aria-expanded=${String(open)} @click=${(e: Event) => {
      if ((e.target as Element).closest('button, input, select, textarea, a')) return;
      ctx.ui.toggleOpen(key);
    }} @keydown=${(e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      ctx.ui.toggleOpen(key);
    }}>${o.order?.handle ?? nothing}${head}</div>
    ${open ? html`<div class="more">${more()}</div>` : nothing}
  </div>`;
}

/** «Правка», above everything: what the head line and the bars are made of. */
function basics(ctx: SectionCtx, hooks: MainHooks): Tpl {
  const { table, t: whom, ui } = ctx;
  const c = v2(ctx.char);
  const magic = magicWords(table.store);
  const head = foldHead(ui, 'basics', t('Основное'), infoTip(magic.tips.basics));
  if (ui.folded('basics')) return head;
  const store = table.store;
  const hp = store.hpOf(whom) ?? { hp: c.vitals.hp, hpMax: c.vitals.hpMax, hpTemp: c.vitals.hpTemp };
  const text = (label: string, value: string, max: number, commit: (v: string) => void, o: { required?: boolean; placeholder?: string } = {}) =>
    html`<label class="field"><span>${label}</span><input class="inp" aria-label=${label} maxlength=${max} placeholder=${o.placeholder ?? ''}
      ${field<string>({ value, parse: textOf(max, o.required), commit })}></label>`;
  const number = (label: string, value: number, range: readonly [number, number], commit: (v: number) => void, tip: Tpl | typeof nothing = nothing) =>
    html`<label class="field"><span>${label}${tip}</span><input class="inp num" inputmode="numeric" aria-label=${label}
      ${field<number>({ value, parse: (text, current) => parseNumber(text, current, { min: range[0], max: range[1] }), commit })}></label>`;
  const id = c.id;
  return html`${head}
    <div class="sheet-names">
      <label class="field"><span>${t('Имя')}</span><input class="inp" aria-label=${t('Имя')} maxlength=${LIMITS.charName} ${ref(hooks.takeName)}
        ${field<string>({ value: c.name, parse: textOf(LIMITS.charName, true), commit: (name) => store.patchChar(id, { name }) })}></label>
      ${text(t('Подзаголовок'), c.subtitle, LIMITS.subtitle, (subtitle) => store.patchChar(id, { subtitle }), { placeholder: t('когда класса нет: 1 ур., джаггернаут') })}
      ${number(t('Уровень'), c.level, LIMITS.level, (level) => store.patchChar(id, setSheet({ level })), infoTip(magic.tips.level))}
      ${text(t('Класс'), c.class, LIMITS.shortText, (v) => store.patchChar(id, setSheet({ class: v })))}
      ${text(t('Происхождение'), c.origin, LIMITS.shortText, (origin) => store.patchChar(id, setSheet({ origin })))}
      ${text(t('Профессия'), c.profession, LIMITS.shortText, (profession) => store.patchChar(id, setSheet({ profession })))}
      <label class="field"><span>${magic.stat}${infoTip(magic.tips.stat)}</span><select class="inp" aria-label=${magic.stat}
        @change=${(e: Event) => { const v = (e.target as HTMLSelectElement).value; store.patchChar(id, setSheet({ ceAbility: v === '' ? null : Number(v) })); }}>${statOptions(c.ceAbility, t('не выбрана'))}</select></label>
      <div class="field speed">
        ${number(t('Скорость, фт'), c.speed, LIMITS.speed, (speed) => store.patchChar(id, { speed }), infoTip('sheet.speed'))}
        <span class="hint">${formatFeet(c.speed)}</span>
      </div>
      <div class="field speed">
        ${store.me().role === 'gm'
          ? number(t('Ночное зрение, фт'), c.nightSight ?? 0, LIMITS.nightSight, (nightSight) => store.patchChar(id, { nightSight }), infoTip('sheet.nightSight'))
          : html`<label class="field"><span>${t('Ночное зрение, фт')}${infoTip('sheet.nightSight')}</span><input class="inp num" readonly
              aria-label=${t('Ночное зрение, фт')} .value=${String(c.nightSight ?? 0)}></label>`}
        <span class="hint">${c.nightSight ? formatFeet(c.nightSight) : t('как все')}${store.me().role === 'gm' ? '' : html`<br>${t('Меняет ведущий')}`}</span>
      </div>
      <label class="field"><span>${t('Хиты')}${infoTip('sheet.hp')}</span><input class="inp num" inputmode="numeric" aria-label=${t('Хиты')} title=${t('Введите число, −7 или +5 и нажмите Enter')}
        ${field<number>({ value: hp.hp, parse: (text, current) => readVital(text, current, LIMITS.hp, store.hpOf(whom)?.hpMax ?? hp.hpMax), anyway: isStep, commit: (v, _shown, text) => store.patchVitals(whom, setHp(v, typedStep(text, hp.hp))) })}></label>
      ${number(t('Максимум'), hp.hpMax, LIMITS.hpMax, (v) => store.patchVitals(whom, setHpMax(v)))}
      <label class="field"><span>${t('Временные')}</span><input class="inp num" inputmode="numeric" aria-label=${t('Временные')}
        ${field<number>({ value: hp.hpTemp, parse: (text, current) => readVital(text, current, LIMITS.hpTemp, LIMITS.hpTemp[1]), anyway: isStep, commit: (v, _shown, text) => store.patchVitals(whom, setHpTemp(v, typedStep(text, hp.hpTemp))) })}></label>
    </div>`;
}


// ── «Ресурсы» ──

/** The mockup's `.mini` of a counter: «−», the fill, the value (its number popover), «+». */
function counterMini(ctx: SectionCtx, c: Counter, live: boolean): Tpl {
  const { table, t: target, ui } = ctx;
  const share = c.max ? c.cur / c.max : c.cur > 0 ? 1 : 0;
  const fill = html`<i style=${`width:${percent(share)}`}></i>`;
  if (!live) return html`<span class="mini sheet-res-mini">${fill}<span class="counter-val">${counterValue(c)}</span></span>`;
  const by = (e: MouseEvent): number => (e.shiftKey ? 5 : 1);
  const openNumber = (e: Event) => {
    const at = e.currentTarget as Element;
    ui.toggle(at, () => openNumberPop(table, at, {
      label: c.name,
      value: () => latestCounter(table, target, c).cur,
      range: LIMITS.counter,
      max: () => latestCounter(table, target, c).max ?? LIMITS.counter[1],
      commit: (cur, step) => table.store.patchVitals(target, setCounterCur(c.id, cur, step)),
    }));
  };
  return html`<span class="mini sheet-res-mini">
    <button class="counter-step" type="button" aria-label=${t`Убавить: ${c.name}`} @click=${(e: MouseEvent) => counterStep(table, target, c, -by(e))}>−</button>
    ${fill}
    <button class="counter-val" type="button" title=${t('Число, +5 или −7')} aria-label=${`${c.name}: ${counterValue(c)}`} @click=${openNumber}>${counterValue(c)}</button>
    <button class="counter-step" type="button" aria-label=${t`Прибавить: ${c.name}`} @click=${(e: MouseEvent) => counterStep(table, target, c, by(e))}>+</button>
  </span>`;
}

/** «Ресурсы»: the table of counters, the rests in the heading; «Правка»: name, maximum, reset, removal, «+ счётчик». */
function resources(ctx: SectionCtx, adder: CounterAdder): Tpl {
  const { table, t: whom, access, edit, ui } = ctx;
  const c = v2(ctx.char);
  const live = access !== 'none';
  const head = foldHead(ui, 'res', t('Ресурсы'), html`${infoTip('sheet.resources')}<span class="sp"></span>${restButtons(table, c, live)}`);
  if (ui.folded('res')) return head;
  const store = table.store;
  const counters = store.countersOf(whom);
  // a template's figurine keeps its own counters: «На панели» and the reset are the template's defaults
  const own = c.unique || whom.token === null;
  const items = c.records.inventory.items;
  const atLimit = counters.length >= LIMITS.counters;
  const pin = (k: Counter) => (own && live
    ? html`<button class="sh-chip sheet-pin-toggle" type="button" aria-pressed=${String(k.pinned !== false)} title=${t('Показывать на нижней панели и в шапке листа')}
        @click=${() => store.patchChar(c.id, pinCounter(k.id, k.pinned === false))}>${k.pinned !== false ? t('да') : t('нет')}</button>`
    : html`<span class="mut">${k.pinned !== false ? t('да') : t('нет')}</span>`);
  const linked = (k: Counter) => {
    const item = items.find((i) => i.counter === k.id);
    return item ? html` <span class="sh-chip mut">${item.name}</span>` : nothing;
  };
  const row = (k: Counter) => {
    if (!edit) {
      return html`<tr class="counter-play">
        <td><span class="counter-name" title=${k.name}>${k.name}</span>${linked(k)}</td>
        <td>${counterMini(ctx, k, live)}</td>
        <td class="mut">${resetWord(k.reset ?? 'none')}</td>
        <td>${pin(k)}</td>
      </tr>`;
    }
    return html`<tr class="counter-edit">
      <td><input class="inp" aria-label=${t`Название: ${k.name}`} placeholder=${t('Название')} maxlength=${LIMITS.counterName}
        ${field<string>({ value: k.name, parse: textOf(LIMITS.counterName, true), commit: (name) => store.patchVitals(whom, setCounter(k.id, { name })) })}></td>
      <td>${counterMini(ctx, k, live)}</td>
      <td><input class="inp num" inputmode="numeric" aria-label=${t`Максимум: ${k.name}`} placeholder=${t('без предела')}
        ${field<number | null>({
          value: k.max,
          format: (v) => (v === null ? '' : String(v)),
          parse: (text) => parseMax(text, { min: 0, max: LIMITS.counter[1] }),
          commit: (max) => store.patchVitals(whom, setCounter(k.id, { max })),
        })}></td>
      <td>${own
        ? html`<select class="inp" aria-label=${t`Сброс: ${k.name}`} @change=${(e: Event) => store.patchChar(c.id, setCounterReset(k.id, (e.target as HTMLSelectElement).value as CounterReset))}>
            ${RESET_WORD.map(([v, w]) => html`<option value=${v} ?selected=${(k.reset ?? 'none') === v}>${w}</option>`)}</select>`
        : html`<span class="mut">${resetWord(k.reset ?? 'none')}</span>`}</td>
      <td>${pin(k)}</td>
      <td>${twoStep('×', '×?', () => store.patchVitals(whom, dropCounter(k.id)), { cls: 'small', title: t('Убрать счётчик') })}</td>
    </tr>`;
  };
  const cols = edit ? 6 : 4;
  return html`${head}
    ${counters.length
      ? html`<table class="sheet-res"><tr>${edit
          ? html`<th>${t('Счётчик')}</th><th>${t('Сейчас')}</th><th>${t('Макс.')}</th><th>${t('Сброс')}</th><th>${t('На панели')}</th><th></th>`
          : html`<th>${t('Счётчик')}</th><th>${t('Сейчас')}</th><th>${t('Сброс')}</th><th>${t('На панели')}</th>`}</tr>
        ${repeat(counters, (k) => k.id, row)}
        ${edit ? html`<tr class="ed"><td colspan=${cols}>${adder.render(atLimit, counters.length)}</td></tr>` : nothing}</table>`
      : html`<p class="empty">${t`Счётчиков нет. Добавьте, например, «${magicWords(table.store).counter}».`}</p>
        ${edit ? html`<div class="counter-add">${adder.render(atLimit, 0)}</div>` : nothing}`}`;
}

/** The field and «+ счётчик» of «Правка» (the sheet keeps the field between draws). */
export interface CounterAdder { render(atLimit: boolean, count: number): Tpl }

// ── «Техники», at a table without cursed energy «Способности» ──

/** A phone has no cells: the abilities are looked for in the sheet, and there they lie under all the numbers. */
function toAbilities(ctx: SectionCtx): Tpl {
  const { table, ui } = ctx;
  if (!isPhone() || !v2(ctx.char).abilities.some((id) => table.store.ability(id) !== undefined)) return nothing;
  const go = (e: Event): void => {
    const tab = (e.currentTarget as HTMLElement).closest('[data-tab]');
    if (ui.folded('tech')) ui.fold('tech');
    // after the draw a section unfolded now takes
    requestAnimationFrame(() => {
      const to = tab?.querySelector<HTMLElement>('[data-fold="tech"]');
      const top = tab?.closest('.sheet')?.querySelector<HTMLElement>('.sheet-head');
      if (!to) return;
      // the head of the sheet stays over what scrolls, but on a phone held sideways
      to.style.scrollMarginTop = top && getComputedStyle(top).position === 'sticky' ? `${top.offsetHeight + 8}px` : '';
      to.scrollIntoView({ block: 'start' });
    });
  };
  return html`<button class="sh-btn sheet-jump" type="button" @click=${go}>${magicWords(table.store).list} ↓</button>`;
}


function techniques(ctx: SectionCtx): Tpl {
  const { table, ui } = ctx;
  const c = v2(ctx.char);
  const magic = magicWords(table.store);
  const head = foldHead(ui, 'tech', magic.list, infoTip(magic.tips.list));
  if (ui.folded('tech')) return head;
  const gm = table.store.me().role === 'gm';
  const list = c.abilities.map((id) => ({ id, a: table.store.ability(id) })).filter((x) => gm || x.a !== undefined);
  const row = (id: Id, a: AbilityView | undefined) => {
    if (!a) {
      return html`<div class="item ability-missing"><div class="t"><b>${t('? Способность не найдена')}</b><code class="ability-id">${id}</code></div></div>`;
    }
    const mark = abilityMark(a);
    const chips = a.cost.split(/\s*,\s*/).filter(Boolean);
    const aim = abilityTarget(table, a, true);
    const rolls = abilityRolls(table, a, c);
    // castBy 'gm': on the sheet and in the export, but only the GM sees and casts it; never on a panel.
    const gmCast = 'castBy' in a && a.castBy === 'gm';
    return itemRow(ctx, `tech:${id}`, html`<b>${drawnIcon(a.icon, 20) ?? html`<span class="ability-glyph-t" style=${`color:${safeColor(a.icon.color)}`}>${a.icon.glyph}</span>`} ${a.name}</b>
      ${mark ? html`<span class="sh-chip sheet-draft">${mark}</span>` : nothing}${gmCast ? html`<span class="sh-chip">${t('применяет ведущий')}</span>` : nothing}${chips.map((x) => html`<span class="sh-chip">${x}</span>`)}`,
    () => html`${a.description ? html`<div class="sheet-text">${a.description}</div>` : nothing}
      <div class="ln">${rolls ? html`<span class="sh-chip">${rolls}</span>` : nothing}${aim ? html`<span class="sh-chip">${aim}</span>` : nothing}${gmCast ? gmCastButton(ctx, id) : onBar(ctx, { kind: 'technique', id })}</div>`);
  };
  // a phone has neither cells nor an aim (ability-control.ts `barred`): said where they are looked for, or he looks on
  const phone = !gm && list.length > 0 && table.phoneCasts !== true && isPhone();
  return html`${head}
    <div class="sheet-techs">${phone ? html`<p class="hint">${t('Способности применяют с компьютера или планшета')}</p>` : nothing}${list.length ? repeat(list, (x) => x.id, (x) => row(x.id, x.a)) : html`<p class="empty">${t('Пока ни одной.')}</p>`}
    ${gm ? nothing : html`<p class="hint">${magic.given}</p>`}
    ${ctx.edit ? table.slots.sheetExtra?.('main', ctx.t, ctx.char) ?? nothing : nothing}</div>`;
}

/**
 * A GM-cast technique on the sheet (castBy 'gm'): «Применить» starts the GM's aim from the character's figurine — the one
 * the sheet is open for, else its first on the scene. No panel cell: a player never sees it, the GM casts it from here.
 */
function gmCastButton(ctx: SectionCtx, id: Id): Tpl {
  const { table } = ctx;
  const caster = ctx.t.token ?? table.store.tokensOf(ctx.char.id)[0]?.id ?? null;
  const controller = table.slots.aim;
  const why = caster === null ? t('Фигурки персонажа нет на сцене') : controller ? '' : t('Прицеливание ещё загружается');
  return html`<button class="sh-btn" type="button" title=${why || t('Применить от имени персонажа')} ?disabled=${why !== ''}
    @click=${(e: Event) => { e.stopPropagation(); if (caster !== null) controller?.start(caster, id); }}>${t('Применить')}</button>`;
}

// ── «Особенности» ──

/** «Правка»: the bonuses of a feature — target, which one, the value: a number and/or a stat's modifier. */
/**
 * «Правка»: the bonuses of a feature. `latest()` is the list as the store holds it at the moment of a change (two changes
 * before the next draw both count; review m3).
 */
function bonusEditor(ctx: SectionCtx, list: readonly Bonus[], latest: () => readonly Bonus[], commit: (next: Bonus[]) => void): Tpl {
  const c = v2(ctx.char);
  const magic = magicWords(ctx.table.store);
  const set = (i: number, b: Partial<Bonus>) => commit(latest().map((x, k) => (k === i ? { ...x, ...b } : x)));
  const refs = (to: BonusTarget): ReadonlyArray<readonly [string, string]> => {
    if (to === 'save') return STAT_NAMES.map((s, i) => [String(i), s] as const);
    if (to === 'skill') return [...SKILLS.map((s) => [s.id, s.label] as const), ...c.customSkills.map((s) => [`custom.${s.id}`, s.name] as const)];
    if (to === 'hit') return c.attacks.map((a) => [a.id, a.name] as const);
    return [];
  };
  const one = (b: Bonus, i: number) => {
    const options = refs(b.to);
    return html`<div class="ln sheet-bonus">
      <select class="inp" aria-label=${t('Цель бонуса')} @change=${(e: Event) => {
        const to = (e.target as HTMLSelectElement).value as BonusTarget;
        set(i, { to, ref: isBonusRef(to, b.ref) ? b.ref : null });
      }}>${bonusTargets(magic).map(([v, w]) => html`<option value=${v} ?selected=${b.to === v}>${w}</option>`)}</select>
      ${options.length
        ? html`<select class="inp" aria-label=${t('Какой')} @change=${(e: Event) => { const v = (e.target as HTMLSelectElement).value; set(i, { ref: v === '' ? null : v }); }}>
            <option value="" ?selected=${b.ref === null}>${t('все')}</option>${options.map(([v, w]) => html`<option value=${v} ?selected=${b.ref === v}>${w}</option>`)}</select>`
        : nothing}
      <input class="inp num" inputmode="numeric" aria-label=${t('Значение бонуса')} .value=${String(b.n)} @change=${(e: Event) => {
        const el = e.target as HTMLInputElement;
        const n = Number(el.value.trim().replace('−', '-'));
        if (Number.isInteger(n) && n >= LIMITS.bonus[0] && n <= LIMITS.bonus[1]) set(i, { n });
        else el.setAttribute('aria-invalid', 'true');
      }}>
      <select class="inp" aria-label=${t('Модификатор')} @change=${(e: Event) => { const v = (e.target as HTMLSelectElement).value; set(i, { stat: v === '' ? null : Number(v) }); }}>
        ${statOptions(b.stat, t('без модификатора'))}</select>
      <button class="sh-btn small" type="button" aria-label=${t('Убрать бонус')} @click=${() => commit(latest().filter((_x, k) => k !== i))}>×</button>
    </div>`;
  };
  const full = list.length >= LIMITS.bonuses;
  return html`<div class="sheet-bonuses">${list.map(one)}
    <button class="sh-chip sheet-add" type="button" ?disabled=${full} title=${ofLimit(list.length, LIMITS.bonuses)}
      @click=${() => commit([...latest(), { to: 'defense', ref: null, n: 1, stat: null }])}>${t('+ бонус')}</button></div>`;
}

function features(ctx: SectionCtx): Tpl {
  const { table, ui, edit, t: whom } = ctx;
  const c = v2(ctx.char);
  const head = foldHead(ui, 'feat', t('Особенности'), infoTip('sheet.features'));
  if (ui.folded('feat')) return head;
  const store = table.store;
  const magic = magicWords(store);
  const patch = (fid: Id, set: Partial<Omit<Feature, 'id'>>) => store.patchChar(c.id, patchElement('features', fid, set));
  const counters = store.countersOf(whom);
  const latestFeature = (fid: Id): Feature | undefined => {
    const now = store.char(c.id);
    return (now && now.view !== 'card' ? v2(now) : c).features.find((x) => x.id === fid);
  };
  const counterName = (id: Id | null) => (id === null ? null : counters.find((k) => k.id === id)?.name ?? null);
  const full = c.features.length >= LIMITS.features;

  const view = (f: Feature) => {
    const linked = counterName(f.counter);
    return html`${f.text ? html`<div class="sheet-text">${f.text}</div>` : nothing}
      ${f.bonuses.length ? html`<div class="ln">${t('Даёт бонус:')} ${f.bonuses.map((b) => html`<span class="sh-chip">${bonusText(b, c, magic)}</span>`)}<span class="mut">${t('Бонус уже учтён в числах листа.')}</span></div>` : nothing}
      ${linked || table.bar.canEdit(c.id) ? html`<div class="ln">${linked ? html`<span class="sh-chip">${t`связан со счётчиком: ${linked}`}</span>` : nothing}${onBar(ctx, { kind: 'feature', id: f.id })}</div>` : nothing}`;
  };
  const editor = (f: Feature) => html`<div class="sheet-feat-edit">
    <label class="field"><span>${t('Название')}</span><input class="inp" aria-label=${t`Название особенности: ${f.name}`} maxlength=${LIMITS.shortText}
      ${field<string>({ value: f.name, parse: textOf(LIMITS.shortText, true), commit: (name) => patch(f.id, { name }) })}></label>
    <div class="ln">
      <label class="field"><span>${t('Источник')}</span><select class="inp" aria-label=${t('Источник')} @change=${(e: Event) => patch(f.id, { source: (e.target as HTMLSelectElement).value as FeatureSource })}>
        ${FEATURE_SOURCE.map(([v, w]) => html`<option value=${v} ?selected=${f.source === v}>${w}</option>`)}</select></label>
      <label class="field"><span>${t('Когда')}</span><select class="inp" aria-label=${t('Когда')} @change=${(e: Event) => patch(f.id, { when: (e.target as HTMLSelectElement).value as FeatureWhen })}>
        ${FEATURE_WHEN.map(([v, w]) => html`<option value=${v} ?selected=${f.when === v}>${w}</option>`)}</select></label>
      <label class="field"><span>${t('Счётчик')}</span><select class="inp" aria-label=${t('Связанный счётчик')} @change=${(e: Event) => { const v = (e.target as HTMLSelectElement).value; patch(f.id, { counter: v === '' ? null : v }); }}>
        <option value="" ?selected=${f.counter === null}>${t('нет')}</option>${counters.map((k) => html`<option value=${k.id} ?selected=${f.counter === k.id}>${k.name}</option>`)}</select></label>
    </div>
    <label class="field"><span>${t('Текст')}</span><textarea class="inp" rows="3" aria-label=${t`Текст особенности: ${f.name}`} maxlength=${LIMITS.featureText}
      ${field<string>({ value: f.text, parse: textOf(LIMITS.featureText), commit: (text) => patch(f.id, { text }), debounce: 600 })}></textarea></label>
    <div class="field"><span>${t('Бонусы')}</span>${bonusEditor(ctx, f.bonuses, () => latestFeature(f.id)?.bonuses ?? f.bonuses, (bonuses) => patch(f.id, { bonuses }))}</div>
    <div class="ln"><span class="sp"></span>${twoStep(t('Убрать особенность'), t('Убрать?'), () => store.patchChar(c.id, removeElement('features', f.id)), { cls: 'small' })}</div>
  </div>`;
  const add = () => {
    const id = newId();
    store.patchChar(c.id, addElement('features', { id, name: t('Новая особенность'), source: 'other', when: 'passive', text: '', counter: null, bonuses: [] }));
    if (!ui.isOpen(`feat:${id}`)) ui.toggleOpen(`feat:${id}`);
  };
  return html`${head}
    ${c.features.length === 0 && !edit ? html`<p class="empty">${t('Особенностей нет.')}</p>` : nothing}
    ${repeat(c.features, (f) => f.id, (f) => itemRow(ctx, `feat:${f.id}`,
      html`<b>${f.name}</b>${f.source === 'other' && !edit ? nothing : html`<span class="sh-chip">${sourceWord(f.source)}</span>`}<span class="sh-chip">${whenWord(f.when)}</span>`,
      () => (edit ? editor(f) : view(f)), edit ? { order: { list: 'features', id: f.id, handle: listHandle(ctx, 'features', f.id, f.name) } } : {}))}
    ${edit ? html`<div class="ed-row"><button class="sh-chip sheet-add" type="button" ?disabled=${full} title=${ofLimit(c.features.length, LIMITS.features)} @click=${add}>${t('+ особенность')}</button>
      <span class="mut sm">${ofLimit(c.features.length, LIMITS.features)}</span></div>` : nothing}`;
}

// ── «Достаток» ──

function wealth(ctx: SectionCtx): Tpl {
  const { table, ui, edit } = ctx;
  const c = v2(ctx.char);
  // an opponent has none to speak of till the GM gives it one
  if (c.wealth === null && c.kind === 'npc' && !edit) return nothing;
  const head = foldHead(ui, 'wealth', t('Достаток'), infoTip('sheet.wealth'));
  if (ui.folded('wealth')) return head;
  const w = c.wealth;
  const pick = html`<select class="inp" aria-label=${t('Уровень достатка')} @change=${(e: Event) => {
    const v = (e.target as HTMLSelectElement).value;
    table.store.patchChar(c.id, setSheet({ wealth: v === '' ? null : Number(v) }));
  }}><option value="" ?selected=${w === null}>${t('не задан')}</option>${Array.from({ length: LIMITS.wealth[1] + 1 }, (_, i) => html`<option value=${String(i)} ?selected=${w === i}>${i}</option>`)}</select>`;
  if (edit) return html`${head}<div class="item sheet-wealth"><div class="t"><b>${t('Уровень достатка')}</b>${pick}<span class="mut sm">0–6</span></div></div>`;
  if (w === null) return html`${head}<div class="item sheet-wealth"><div class="t"><b>${t('Уровень достатка не задан')}</b></div></div>`;
  const key = 'wealth';
  const means = table.store.campaign().wealth?.[w];
  const open = ui.isOpen(key);
  return html`${head}<div class=${`item x sheet-wealth${open ? ' open' : ''}`}>
    <div class="t"><b>${t`Уровень достатка ${w} из 6`}</b><button class="sh-chip" type="button" aria-expanded=${String(open)} @click=${() => ui.toggleOpen(key)}>${t('что это значит?')}</button></div>
    ${open ? html`<div class="more mut">${means ? html`<div>${means}</div>` : nothing}<div>${wealthRule(w)}</div></div>` : nothing}
  </div>`;
}

// ── the sections of one's own ──

function sectionRowView(ctx: SectionCtx, r: SectionRow): Tpl {
  const { table, t: target } = ctx;
  const label = r.label ? html`<span class="mut">${r.label}</span>` : nothing;
  switch (r.kind) {
    case 'text': return html`<div class="ln">${label}<span class="sheet-text">${r.text}</span></div>`;
    case 'number': return html`<div class="ln">${label}<b>${r.n}</b></div>`;
    case 'counter': {
      const k = table.store.countersOf(target).find((x) => x.id === r.counter);
      return html`<div class="ln">${label}${k ? counterMini(ctx, k, ctx.access !== 'none') : html`<span class="mut">${t('счётчик убран')}</span>`}</div>`;
    }
    case 'roll': {
      const formula = damageFormula(r.formula);
      if (!formula) return html`<div class="ln">${label}<span>${r.formula}</span></div>`;
      const h = rolling(table, { kind: 'formula', formula, label: r.label || formula, from: { kind: 'free', ref: '' }, char: ctx.char.id, ...(ctx.t.token === null ? {} : { token: ctx.t.token }) });
      return html`<div class="ln">${label}<span class="fld" role="button" tabindex="0" title=${t`Бросить ${formula}`} @click=${h.click} @mousedown=${h.down} @keydown=${h.key}>${r.formula}</span></div>`;
    }
    case 'list': return html`<div class="ln">${label}${r.items.map((x) => html`<span class="sh-chip">${x}</span>`)}</div>`;
  }
}

function sectionRowEdit(ctx: SectionCtx, s: Section, r: SectionRow): Tpl {
  const { table, t: whom } = ctx;
  const c = ctx.char;
  const rows = (next: SectionRow[]) => table.store.patchChar(c.id, patchElement('sections', s.id, { rows: next }));
  const latest = (): Section => {
    const now = table.store.char(c.id);
    return (now && now.view !== 'card' ? v2(now).sections.find((x) => x.id === s.id) : undefined) ?? s;
  };
  const put = (set: Partial<SectionRow>) => rows(latest().rows.map((x) => (x.id === r.id ? ({ ...x, ...set } as SectionRow) : x)));
  const kind = ROW_KINDS.find(([k]) => k === r.kind)?.[1] ?? r.kind;
  let value: Tpl;
  switch (r.kind) {
    case 'text':
      value = html`<input class="inp" aria-label=${t`Текст: ${r.label || kind}`} maxlength=${LIMITS.featureText} ${field<string>({ value: r.text, parse: textOf(LIMITS.featureText), commit: (text) => put({ text }) })}>`;
      break;
    case 'number':
      value = html`<input class="inp num" inputmode="numeric" aria-label=${t`Число: ${r.label || kind}`} ${field<number>({ value: r.n, parse: (x, cur) => parseNumber(x, cur, { min: LIMITS.counter[0], max: LIMITS.counter[1] }), commit: (n) => put({ n }) })}>`;
      break;
    case 'counter': {
      const counters = table.store.countersOf(whom);
      value = html`<select class="inp" aria-label=${t`Счётчик: ${r.label || kind}`} @change=${(e: Event) => put({ counter: (e.target as HTMLSelectElement).value })}>
        ${counters.some((k) => k.id === r.counter) ? nothing : html`<option value=${r.counter} selected>${t('счётчик убран')}</option>`}
        ${counters.map((k) => html`<option value=${k.id} ?selected=${k.id === r.counter}>${k.name}</option>`)}</select>`;
      break;
    }
    case 'roll':
      value = html`<input class="inp" aria-label=${t`Формула: ${r.label || kind}`} placeholder="2d6+3" maxlength=${LIMITS.formula} ${field<string>({ value: r.formula, parse: textOf(LIMITS.formula), commit: (formula) => put({ formula }) })}>`;
      break;
    case 'list':
      value = html`<input class="inp" aria-label=${t`Список: ${r.label || kind}`} placeholder=${t('через запятую')} ${field<string[]>({
        value: r.items,
        format: (v) => v.join(', '),
        parse: (x) => {
          const items = x.split(',').map((y) => y.trim()).filter(Boolean);
          return items.length <= LIMITS.listItems && items.every((y) => y.length <= LIMITS.shortText) ? items : undefined;
        },
        commit: (items) => put({ items }),
      })}>`;
      break;
  }
  const handle = reorderHandle({
    list: `rows:${s.id}`, id: r.id, label: r.label || kind,
    ids: () => latest().rows.map((x) => x.id),
    commit: (ids) => {
      const now = latest().rows;
      rows(ids.map((id) => now.find((x) => x.id === id)).filter((x): x is SectionRow => x !== undefined));
    },
  });
  return html`<div class="ln sheet-row-edit" data-reorder-item=${`rows:${s.id}`} data-id=${r.id}>${handle}<span class="sh-chip mut">${kind}</span>
    <input class="inp sheet-row-label" aria-label=${t('Подпись строки')} placeholder=${t('подпись')} maxlength=${LIMITS.shortText} ${field<string>({ value: r.label, parse: textOf(LIMITS.shortText), commit: (label) => put({ label }) })}>
    ${value}
    <button class="sh-btn small" type="button" aria-label=${t('Убрать строку')} @click=${() => rows(latest().rows.filter((x) => x.id !== r.id))}>×</button></div>`;
}

function newRow(kind: SectionRow['kind'], counter: Id | undefined): SectionRow | null {
  const id = newId();
  switch (kind) {
    case 'text': return { id, kind, label: '', text: '' };
    case 'number': return { id, kind, label: '', n: 0 };
    case 'counter': return counter === undefined ? null : { id, kind, label: '', counter };
    case 'roll': return { id, kind, label: '', formula: '1d20' };
    case 'list': return { id, kind, label: '', items: [] };
  }
}

function ownSections(ctx: SectionCtx): Tpl {
  const { table, ui, edit, t: target } = ctx;
  const c = v2(ctx.char);
  const store = table.store;
  const one = (s: Section) => {
    const key = `sec:${s.id}`;
    const head = edit
      ? html`<h4 data-fold=${key} class="sheet-sec-edit" data-reorder-item="sections" data-id=${s.id}>${listHandle(ctx, 'sections', s.id, s.title)}<input class="inp sheet-sec-title" aria-label=${t('Заголовок раздела')} maxlength=${LIMITS.shortText}
          ${field<string>({ value: s.title, parse: textOf(LIMITS.shortText, true), commit: (title) => store.patchChar(c.id, patchElement('sections', s.id, { title })) })}>
          <span class="sp"></span>${twoStep(t('Убрать раздел'), t('Убрать?'), () => store.patchChar(c.id, removeElement('sections', s.id)), { cls: 'small' })}</h4>`
      : foldHead(ui, key, s.title);
    if (!edit && ui.folded(key)) return head;
    const full = s.rows.length >= LIMITS.sectionRows;
    const counters = store.countersOf(target);
    const addRow = (e: Event) => {
      const sel = (e.currentTarget as Element).parentElement?.querySelector('select.sheet-row-kind') as HTMLSelectElement | null;
      const row = newRow((sel?.value || 'text') as SectionRow['kind'], counters[0]?.id);
      if (!row) {
        table.toast(t('Сначала добавьте счётчик в «Ресурсах»'));
        return;
      }
      // the rows as the store holds them now: two presses before the next draw add two (review m3)
      const now = store.char(c.id);
      const rowsNow = (now && now.view !== 'card' ? v2(now) : c).sections.find((x) => x.id === s.id)?.rows ?? s.rows;
      store.patchChar(c.id, patchElement('sections', s.id, { rows: [...rowsNow, row] }));
    };
    return html`${head}
      <div class="sheet-sec">
        ${s.rows.length === 0 && !edit ? html`<p class="empty">${t('Пусто.')}</p>` : nothing}
        ${repeat(s.rows, (r) => r.id, (r) => (edit ? sectionRowEdit(ctx, s, r) : sectionRowView(ctx, r)))}
        ${edit
          ? html`<div class="ln"><select class="inp sheet-row-kind" aria-label=${t('Вид строки')}>${ROW_KINDS.map(([k, w]) => html`<option value=${k}>${w}</option>`)}</select>
              <button class="sh-chip sheet-add" type="button" ?disabled=${full} title=${ofLimit(s.rows.length, LIMITS.sectionRows)} @click=${addRow}>${t('+ строка')}</button>
              <span class="mut sm">${ofLimit(s.rows.length, LIMITS.sectionRows)}</span></div>`
          : nothing}
      </div>`;
  };
  const full = c.sections.length >= LIMITS.sections;
  return html`${repeat(c.sections, (s) => s.id, one)}
    ${edit
      ? html`<div class="sheet-own"><h4>${t('Свой раздел')}</h4>
          <div class="item mut">${t('Добавьте свой блок: заголовок и строки любого вида (текст, число, счётчик, бросок, список).')}
            <button class="sh-chip sheet-add" type="button" ?disabled=${full} title=${ofLimit(c.sections.length, LIMITS.sections)}
              @click=${() => store.patchChar(c.id, addElement('sections', { id: newId(), title: t('Свой раздел'), rows: [] }))}>${t('+ раздел')}</button>
            <span class="sm">${ofLimit(c.sections.length, LIMITS.sections)}</span></div></div>`
      : nothing}`;
}

// ── the foot ──

function foot(ctx: SectionCtx, hooks: MainHooks): Tpl {
  const { table, edit, char } = ctx;
  const doExport = () => {
    const now = table.store.char(char.id);
    if (!now || now.view === 'card') return;
    const file = exportFile(now);
    if (download(file)) table.toast(t`Файл персонажа сохранён: ${file.name}`);
  };
  return html`<div class="sheet-actions">
    <button class="sh-btn" type="button" title=${t('Скачать файл персонажа (JSON)')} @click=${doExport}>${t('Экспорт')}</button>
    ${edit && char.view === 'sheet' && !byLink(table.store.me())
      ? html`<span class="sp"></span>${twoStep(t('Отказаться от персонажа'), t('Точно отказаться? Персонаж останется в игре'), hooks.release, { cls: 'danger' })}`
      : nothing}
  </div>`;
}

/** «Персонаж»: every section in the mockup's order. */
export function mainTab(ctx: SectionCtx, hooks: MainHooks, adder: CounterAdder): Tpl {
  return html`${ctx.edit ? basics(ctx, hooks) : toAbilities(ctx)}
    ${statsBlock(ctx)}
    ${combatBlock(ctx)}
    ${resources(ctx, adder)}
    ${techniques(ctx)}
    ${features(ctx)}
    ${wealth(ctx)}
    ${ownSections(ctx)}
    ${foot(ctx, hooks)}
    ${nextRoll(ctx)}`;
}

