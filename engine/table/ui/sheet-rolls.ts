// The rolling sections of the sheet's «Персонаж» (the approved mockup's #abil and «Бой»): a card
// per stat with its check, its save and its skills (the player's own skills under their stat), the switch «только мои»,
// the hint of the keys, the tiles of «Бой» and the attack table, whose hit and damage are two fields that roll apart. The
// numbers are the server's (`calc`); a number set by hand carries the mark ✎ and its title tells the calculation.
// «Игра»: a click on a row rolls it through `table.rolls` with the keys held (spec «Броски из листа»); with text selected
// in the sheet a click rolls nothing, and a press with a key held never starts a selection; ⊕ on a row and «на панель» on
// an attack put it on the bottom panel through `table.bar` (to-panel.ts). «Правка»: the
// values, the proficiency marks, the own skills (+ навык) and the attack rows are edited, a computed number opens its
// popover with the number set by hand, and nothing rolls.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { isPhone, isTouch } from '../../shell/phone.ts';
import { newId } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Attack, BarCell, Prof } from '../../../shared/model.ts';
import { overrideRange, SKILLS } from '../../../shared/sheet.ts';
import type { CalcNum } from '../../../shared/sheet-calc.ts';
import { addElement, patchElement, removeElement, setOverride, setSheet, setSkill, setStat } from '../state/edits.ts';
import { magicWords, statLabelsOf } from '../state/magic.ts';
import { parseText } from '../state/parse.ts';
import { attackRoll, damageFormula, sheetRoll, type Adv, type RollChar, type RollMods, type RollSpec } from '../state/rolls.ts';
import type { Table } from '../table.ts';
import { openCalcPop } from './def-pop.ts';
import { field } from './field.ts';
import { infoTip } from './info-tip.ts';
import { twoStep } from './parts.ts';
import { toPanel } from './to-panel.ts';
import { turnEndOf } from './turn-end.ts';
import {
  calcTitle, foldHead, listHandle, ofLimit, openOverridePop, pinMark, sg, statOptions, v2, type SectionCtx, type SheetChar,
} from './sheet-sections.ts';
import type { Tpl } from './view.ts';
import './rolls.css';
import { t } from '../../../shared/i18n.ts';

export { sg };

const modsOf = (e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean }): RollMods => ({ shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey });

/** Text is selected inside the sheet the element stands in: a click then is the end of a selection, not a roll. */
function selectedAround(el: Element): boolean {
  const sel = typeof globalThis.getSelection === 'function' ? globalThis.getSelection() : null;
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false;
  const root = el.closest('.sheet') ?? el;
  return sel.anchorNode ? root.contains(sel.anchorNode) : true;
}

/** The handlers of a rolling row or field: a click and Enter or Space roll, a press with a key held selects nothing. */
export function rolling(table: Table, spec: RollSpec) {
  return {
    click(e: MouseEvent) {
      if (selectedAround(e.currentTarget as Element)) return;
      void table.rolls.roll(spec, modsOf(e));
    },
    down(e: MouseEvent) {
      if (!e.shiftKey && !e.ctrlKey && !e.altKey) return;
      // Shift with a press would extend a selection, and a selection stops the click from rolling
      e.preventDefault();
      if (typeof globalThis.getSelection === 'function') globalThis.getSelection()?.removeAllRanges?.();
    },
    key(e: KeyboardEvent) {
      if (e.target !== e.currentTarget) return;
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      // a key held down repeats: one roll per press, not a burst the server's rate refuses
      if (e.repeat) return;
      void table.rolls.roll(spec, modsOf(e));
    },
  };
}

/** A rolling element's attributes and handlers; `null` spec: the element is drawn without them. */
function rr(table: Table, spec: RollSpec | null, cls: string, title: string, body: Tpl): Tpl {
  if (!spec) return html`<div class=${cls} title=${title}>${body}</div>`;
  const h = rolling(table, spec);
  return html`<div class=${`${cls} rr`} role="button" tabindex="0" title=${title}
    @click=${h.click} @mousedown=${h.down} @keydown=${h.key}>${body}</div>`;
}

/** A rolling field of the attack table (`.fld`). */
function rollField(table: Table, spec: RollSpec | null, shown: string, title: string): Tpl {
  if (!spec) return html`${shown}`;
  const h = rolling(table, spec);
  return html`<span class="fld" role="button" tabindex="0" title=${title} @click=${h.click} @mousedown=${h.down} @keydown=${h.key}>${shown}</span>`;
}

/** Swallowed by ⊕: the row under it must not roll, nor start a selection. */
const quiet = (e: Event): void => e.stopPropagation();

/**
 * ⊕ of a rolling row (the mockup's `.qp`, shown on hover): puts the row's roll on the bottom panel through `table.bar`.
 * Drawn while the viewer may change that panel, never in «Правка»; its sign is drawn by the style (rolls.css), so
 * the row reads as its label and number.
 */
function plus(ctx: SectionCtx, cell: BarCell, what: string): Tpl | typeof nothing {
  const { table, char } = ctx;
  if (ctx.edit || !table.bar.canEdit(char.id)) return nothing;
  return html`<button class="qp" type="button" title=${t('На панель')} aria-label=${t`На панель: ${what}`} @mousedown=${quiet} @keydown=${quiet}
    @click=${(e: Event) => { e.stopPropagation(); table.bar.add(char.id, cell); }}></button>`;
}

/** «на панель» of an attack, a technique or a feature: the one hook (to-panel.ts). */
export function onBar(ctx: SectionCtx, cell: BarCell): Tpl | typeof nothing {
  return toPanel(ctx.table, ctx.char, cell);
}

const asRoll = (c: SheetChar, { token }: SectionCtx['t']): RollChar => ({ ...(c as unknown as RollChar), ...(token === null ? {} : { token }) });

/** The order of the skills under their stats on the mockup's cards (#abil). */
const SKILL_ORDER: readonly string[] = [
  'athletics', 'acrobatics', 'sleight-of-hand', 'stealth', 'investigation', 'history', 'arcana', 'nature', 'religion',
  'perception', 'insight', 'medicine', 'survival', 'animal-handling', 'persuasion', 'deception', 'intimidation', 'performance',
];
const SHOWN_SKILLS = [...SKILLS].sort((a, b) => SKILL_ORDER.indexOf(a.id) - SKILL_ORDER.indexOf(b.id));
const PROF_WORD = [t('нет владения'), t('владение'), t('компетентность')];

/** «Правка»: the proficiency mark as a button: none → владение → компетентность (a save: none ↔ владение). */
function profDot(prof: Prof, what: string, top: Prof, set: (p: Prof) => void): Tpl {
  const next = (prof >= top ? 0 : prof + 1) as Prof;
  return html`<button class=${`d sheet-prof p${prof}`} type="button" aria-label=${t`Владение: ${what}`} title=${t`${PROF_WORD[prof]}; клик: ${PROF_WORD[next]}`}
    @click=${() => set(next)}></button>`;
}

/** «Правка»: a computed number as a field that opens its popover with the number set by hand. */
function overrideField(ctx: SectionCtx, key: string, title: string, num: CalcNum, extra?: () => Tpl): Tpl {
  const { table, char } = ctx;
  const open = (e: Event) => {
    const at = e.currentTarget as Element;
    ctx.ui.toggle(at, () => openOverridePop(table, at, {
      charId: char.id, key, title, extra,
      num: () => {
        const now = table.store.char(char.id);
        return now && now.view !== 'card' ? numAt(v2(now).calc, key) : null;
      },
    }));
  };
  return html`<button class="fld sheet-ov" type="button" title=${calcTitle(title, num)} aria-label=${`${title}: ${sg(num.value)}`} @click=${open}>${sg(num.value)}${pinMark(num)}</button>`;
}

/** The computed number of an override key. */
function numAt(k: ReturnType<typeof v2>['calc'], key: string): CalcNum | null {
  const dot = key.indexOf('.');
  if (dot < 0) return (k as unknown as Record<string, CalcNum>)[key] ?? null;
  const head = key.slice(0, dot);
  const tail = key.slice(dot + 1);
  if (head === 'save') return k.saves[Number(tail)] ?? null;
  if (head === 'skill') return k.skills[tail] ?? null;
  if (head === 'custom') return k.custom[tail] ?? null;
  if (head === 'hit') return k.hits[tail] ?? null;
  return null;
}

const NEXT: ReadonlyArray<readonly [Adv, string]> = [[null, t('обычно')], ['adv', t('преимущество')], ['dis', t('помеха')]];

/** The next d20 with advantage or disadvantage, for a hand without Shift and Ctrl: shown on a touch screen (rolls.css). */
export function nextRoll(ctx: SectionCtx): Tpl {
  if (ctx.edit) return nothing;
  const { rolls, store } = ctx.table;
  const end = turnEndOf(ctx.table);
  // on a phone the sheet covers the strip of turns with this button
  const mine = isPhone() && (end.at() !== null || end.resting());
  return html`<div class="next-roll"><span>${t('Следующий d20')}</span>${mine ? html`<button type="button" class="sh-btn pri sheet-turn-done" title=${t('Передать ход следующему')} ?disabled=${store.phase() !== 'ready' || end.resting()} @click=${end.end}>${t('Закончил ход')}</button>` : nothing}<span class="sh-seg" role="group" aria-label=${t('Следующий бросок d20')}>${NEXT.map(([adv, word]) =>
    html`<button type="button" aria-pressed=${String(rolls.next() === adv)} @click=${() => rolls.setNext(adv)}>${word}</button>`)}</span></div>`;
}

/** «Характеристики и навыки»: six cards, the switch «только мои», the hint of the keys. */
export function statsBlock(ctx: SectionCtx): Tpl {
  const { table, ui, edit } = ctx;
  const c = v2(ctx.char);
  const only = ui.onlyMine() && !edit;
  const head = foldHead(ui, 'stats', t('Характеристики и навыки'), html`${infoTip('sheet.stats')}<span class="sp"></span><button class="sh-chip sheet-only" type="button"
    aria-pressed=${String(ui.onlyMine())} title=${t('Показать только навыки с владением')} @click=${() => ui.setOnlyMine(!ui.onlyMine())}>${t('только мои')}</button>`);
  if (ui.folded('stats')) return head;
  const labels = statLabelsOf(table.store);
  const magic = magicWords(table.store);
  const rc = asRoll(c, ctx.t);
  const id = c.id;
  const patch = (edit: Parameters<Table['store']['patchChar']>[1]) => table.store.patchChar(id, edit);
  const ownFull = c.customSkills.length >= LIMITS.customSkills;

  const card = (i: number) => {
    const mod = c.calc.mods[i] ?? 0;
    const save = c.calc.saves[i] ?? { value: mod, parts: [], override: null };
    const skills = SHOWN_SKILLS.filter((s) => s.stat === i && (!only || (c.skills[s.id] ?? 0) > 0));
    const own = c.customSkills.filter((s) => s.stat === i && (!only || s.prof > 0));
    const saveProf = (c.saves[i] ?? 0) as Prof;
    if (edit) {
      return html`<div class="card">
        <div class="ab"><span class="n">${labels[i] ?? ''}</span>
          <input class="inp num v" inputmode="numeric" aria-label=${labels[i] ?? `#${i + 1}`} ${field<number>({
            value: c.stats[i] ?? 10,
            parse: (text) => {
              const n = Number(text.trim());
              return Number.isInteger(n) && n >= LIMITS.stat[0] && n <= LIMITS.stat[1] ? n : undefined;
            },
            commit: (v) => {
              const now = table.store.char(id);
              if (now && now.view !== 'card') patch(setStat(now.stats, i, v));
            },
          })}>
          <span class="m">${sg(mod)}</span></div>
        <div class=${`sk sv${saveProf > 0 ? ' p' : ''}`}>${profDot(saveProf, t`Спасбросок ${labels[i] ?? ''}`, 1, (p) => {
          const now = table.store.char(id);
          const saves = [...((now && now.view !== 'card' ? v2(now).saves : c.saves) as Prof[])];
          saves[i] = p;
          patch(setSheet({ saves }));
        })} ${t('Спасбросок')} ${overrideField(ctx, `save.${i}`, t('Спасбросок'), save)}</div>
        ${skills.map((s) => {
          const p = (c.skills[s.id] ?? 0) as Prof;
          const num = c.calc.skills[s.id] ?? { value: mod, parts: [], override: null };
          return html`<div class=${`sk${p > 0 ? ' p' : ''}`}>${profDot(p, s.label, 2, (next) => patch(setSkill(s.id, next)))} ${s.label} ${overrideField(ctx, `skill.${s.id}`, s.label, num)}</div>`;
        })}
        ${repeat(own, (s) => s.id, (s) => {
          const num = c.calc.custom[s.id] ?? { value: mod, parts: [], override: null };
          return html`<div class=${`sk own${s.prof > 0 ? ' p' : ''}`}>${profDot(s.prof, s.name, 2, (prof) => patch(patchElement('customSkills', s.id, { prof })))}
            <input class="inp sheet-own-name" aria-label=${t`Свой навык: ${s.name}`} maxlength=${LIMITS.shortText} ${field<string>({
              value: s.name,
              parse: (text) => parseText(text, { max: LIMITS.shortText, required: true }),
              commit: (name) => patch(patchElement('customSkills', s.id, { name })),
            })}>
            ${overrideField(ctx, `custom.${s.id}`, s.name, num)}
            ${twoStep('×', '×?', () => patch(removeElement('customSkills', s.id)), { cls: 'small', title: t('Убрать свой навык') })}</div>`;
        })}
        <button class="sh-chip sheet-add" type="button" ?disabled=${ownFull} title=${ofLimit(c.customSkills.length, LIMITS.customSkills)}
          @click=${() => patch(addElement('customSkills', { id: newId(), name: t('Свой навык'), stat: i, prof: 0 }))}>${t('+ навык')}</button>
      </div>`;
    }
    const check = sheetRoll(rc, `stat.${i}`, magic);
    return html`<div class="card">
      ${rr(table, check, 'ab', check?.label ?? '', html`<span class="n">${labels[i] ?? ''}</span> <span class="v">${c.stats[i] ?? 10}</span> <span class="m">${sg(mod)}</span>${plus(ctx, { kind: 'roll', roll: `stat.${i}` }, check?.label ?? '')}`)}
      ${rr(table, sheetRoll(rc, `save.${i}`, magic), `sk sv${saveProf > 0 ? ' p' : ''}`, calcTitle(t('Спасбросок'), save),
        html`<i class="d"></i> ${t('Спасбросок')} <span>${sg(save.value)}${pinMark(save)}</span>${plus(ctx, { kind: 'roll', roll: `save.${i}` }, t`Спасбросок ${labels[i] ?? ''}`)}`)}
      ${skills.map((s) => {
        const num = c.calc.skills[s.id] ?? { value: mod, parts: [], override: null };
        return rr(table, sheetRoll(rc, `skill.${s.id}`, magic), `sk${(c.skills[s.id] ?? 0) > 0 ? ' p' : ''}`, calcTitle(s.label, num),
          html`<i class="d"></i> ${s.label} <span>${sg(num.value)}${pinMark(num)}</span>${plus(ctx, { kind: 'roll', roll: `skill.${s.id}` }, s.label)}`);
      })}
      ${repeat(own, (s) => s.id, (s) => {
        const num = c.calc.custom[s.id] ?? { value: mod, parts: [], override: null };
        return rr(table, sheetRoll(rc, `custom.${s.id}`, magic), `sk${s.prof > 0 ? ' p' : ''}`, calcTitle(s.name, num),
          html`<i class="d"></i> ${s.name} <span>${sg(num.value)}${pinMark(num)}</span>${plus(ctx, { kind: 'roll', roll: `custom.${s.id}` }, s.name)}`);
      })}
    </div>`;
  };
  return html`${head}
    <div class="g3">${[0, 1, 2, 3, 4, 5].map(card)}</div>
    <div class="roll-hint">${edit
      ? html`${t('Точка у строки — владение: нет, владение, компетентность. Клик по числу задаёт его вручную.')}`
      : isTouch() ? t('Касание строки бросает d20. Преимущество и помеха стоят внизу листа, кто увидит бросок — в «Кубиках».')
      : html`${t('Клик по строке бросает d20.')} <kbd>Shift</kbd> ${t('преимущество ·')} <kbd>Ctrl</kbd> ${t('помеха ·')} <kbd>Alt</kbd> ${t('только ведущему ·')} <kbd>Alt</kbd> + <kbd>Shift</kbd> ${t('только себе.')}`}</div>`;
}

/** The tiles of «Бой»: key of the override, title, the number, the roll of the tile (null: a click shows the addends). */
type Tile = readonly [key: string, label: string, num: CalcNum, roll: RollSpec | null, signed: boolean, tip: Tpl];

/** «Бой»: the tiles (initiative and the cursed energy attack roll) and the attack table. */
export function combatBlock(ctx: SectionCtx): Tpl {
  const { table, ui, edit } = ctx;
  const head = foldHead(ui, 'combat', t('Бой'), infoTip('sheet.combat'));
  if (ui.folded('combat')) return head;
  const c = v2(ctx.char);
  const rc = asRoll(c, ctx.t);
  const k = c.calc;
  const magic = magicWords(table.store);
  const id = c.id;
  const patch = (e: Parameters<Table['store']['patchChar']>[1]) => table.store.patchChar(id, e);
  const tiles: Tile[] = [
    ['initiative', t('Инициатива'), k.initiative, sheetRoll(rc, 'init', magic), true, infoTip('sheet.initiative')],
    ['ceDc', magic.dc, k.ceDc, null, false, infoTip(magic.tips.dc)],
    ['ceAttack', magic.attack, k.ceAttack, sheetRoll(rc, 'ce', magic), true, infoTip(magic.tips.attack)],
    ['passive', t('Пасс. Восприятие'), k.passive, null, false, infoTip('sheet.passive')],
    ['prof', t('Бонус мастерства'), k.prof, null, true, infoTip(magic.tips.prof)],
  ];
  // «Защита» stands in the head; its number set by hand is typed here, in «Правка»
  if (edit) tiles.push(['defense', t('Защита'), k.defense, null, false, infoTip('sheet.defense')]);
  const shown = (n: number, signed: boolean) => (signed ? sg(n) : String(n));

  // the mark stands in the tile's corner beside it, not inside: a tile is a button or a rolling row
  const tile = (t: Tile) => html`<span class="sheet-tile-box">${tileBody(t)}${t[5]}</span>`;
  const tileBody = ([key, label, num, roll, signed]: Tile) => {
    if (edit) {
      const sum = num.parts.reduce((s, p) => s + p.n, 0);
      return html`<label class="card sheet-tile" title=${calcTitle(label, num)}><small>${label}</small>
        <input class="inp num" inputmode="numeric" aria-label=${label} placeholder=${shown(sum, signed)} ${field<number | null>({
          value: num.override,
          format: (v) => (v === null ? '' : String(v)),
          parse: (text) => {
            const raw = text.trim().replace('−', '-');
            if (raw === '') return null;
            const n = Number(raw);
            // the server's range of this key (review m1): a typo is marked here, not refused there
            const [lo, hi] = overrideRange(key);
            return Number.isInteger(n) && n >= lo && n <= hi ? n : undefined;
          },
          commit: (v) => patch(setOverride(key, v)),
        })}>${pinMark(num)}</label>`;
    }
    if (roll) return rr(table, roll, 'card', calcTitle(label, num), html`<small>${label}</small><b>${shown(num.value, signed)}${pinMark(num)}</b>`);
    const open = (e: Event) => {
      const at = e.currentTarget as Element;
      ui.toggle(at, () => openCalcPop(table, at, label, () => {
        const now = table.store.char(id);
        return now && now.view !== 'card' ? numAt(v2(now).calc, key) : null;
      }));
    };
    return html`<button class="card sheet-tile" type="button" title=${calcTitle(label, num)} @click=${open}><small>${label}</small><b>${shown(num.value, signed)}${pinMark(num)}</b></button>`;
  };

  const put = table.bar.canEdit(c.id) && !edit;
  const attackRow = (a: Attack) => {
    const hit = k.hits[a.id] ?? { value: 0, parts: [], override: null };
    if (edit) {
      const text = (key: 'name' | 'damage' | 'range', label: string, max: number, required = false) => html`<input class="inp" aria-label=${`${label}: ${a.name}`} maxlength=${max}
        ${field<string>({ value: a[key], parse: (t) => parseText(t, { max, required }), commit: (v) => patch(patchElement('attacks', a.id, { [key]: v })) })}>`;
      const form = () => attackForm(ctx, a);
      return html`<tr class="sheet-atk-edit" data-reorder-item="attacks" data-id=${a.id}>
        <td><span class="sheet-atk-name">${listHandle(ctx, 'attacks', a.id, a.name)}${text('name', t('Атака'), LIMITS.shortText, true)}</span></td>
        <td>${overrideField(ctx, `hit.${a.id}`, t`${a.name}: попадание`, hit, form)}</td>
        <td>${text('damage', t('Урон'), LIMITS.formula)}</td>
        <td>${text('range', t('Дальность'), LIMITS.rangeText)}</td>
        <td>${twoStep('×', '×?', () => patch(removeElement('attacks', a.id)), { cls: 'small', title: t('Убрать атаку') })}</td>
      </tr>`;
    }
    return html`<tr>
      <td>${a.name}</td>
      <td>${rollField(table, attackRoll(rc, a.id, 'hit'), `${sg(hit.value)}`, calcTitle(t`${a.name}: попадание`, hit))}${pinMark(hit)}</td>
      <td>${damageFormula(a.damage) ? rollField(table, attackRoll(rc, a.id, 'damage'), a.damage, t`${a.name}: урон`) : a.damage}</td>
      <td>${a.range}</td>
      ${put ? html`<td>${onBar(ctx, { kind: 'attack', id: a.id })}</td>` : nothing}
    </tr>`;
  };
  const full = c.attacks.length >= LIMITS.attacks;
  const addAttack = () => addElement('attacks', { id: newId(), name: t('Новая атака'), stat: 0, prof: true, hit: 0, damage: '', range: '', note: '', bonuses: [] });
  const cols = edit ? 5 : put ? 5 : 4;
  return html`${head}
    <div class="kv">${tiles.map(tile)}</div>
    ${c.attacks.length || edit
      ? html`<table class="attacks"><tr><th>${t('Атака')}${infoTip('sheet.attacks')}</th><th>${t('Попадание')}</th><th>${t('Урон')}</th><th>${t('Дальность')}</th>${cols === 5 ? html`<th></th>` : nothing}</tr>
        ${repeat(c.attacks, (a) => a.id, attackRow)}
        ${edit
          ? html`<tr class="ed"><td colspan=${cols}><button class="sh-chip sheet-add" type="button" ?disabled=${full} title=${ofLimit(c.attacks.length, LIMITS.attacks)}
              @click=${() => patch(addAttack())}>${t('+ атака')}</button>
              <span class="mut sm">${ofLimit(c.attacks.length, LIMITS.attacks)}</span></td></tr>`
          : nothing}</table>`
      // an empty list in «Игра» said nothing at all, and where an attack is added had to be guessed
      : ctx.access === 'full'
        ? html`<p class="empty sheet-no-attacks">${t('Атак нет.')} <button class="sh-chip sheet-add sheet-fill" type="button" ?disabled=${full}
            title=${t('Открыть «Правку» с новой атакой')} @click=${() => { patch(addAttack()); ui.editAt('.attacks input.inp'); }}>${t('Добавить')}</button></p>`
        : nothing}`;
}

/** «Правка»: what an attack's hit is made of — its stat, proficiency, the flat addition — over the number set by hand. */
function attackForm(ctx: SectionCtx, a: Attack): Tpl {
  const { table, char } = ctx;
  const now = (): Attack => {
    const c = table.store.char(char.id);
    return (c && c.view !== 'card' ? v2(c).attacks.find((x) => x.id === a.id) : undefined) ?? a;
  };
  const set = (s: Partial<Attack>) => {
    table.store.patchChar(char.id, patchElement('attacks', a.id, s));
    queueMicrotask(() => table.ctx.ui.shell.pop.refresh());
  };
  const cur = now();
  return html`<div class="sheet-atk-form">
    <label class="field"><span>${t('Характеристика')}</span><select class="inp" aria-label=${t('Характеристика атаки')}
      @change=${(e: Event) => { const v = (e.target as HTMLSelectElement).value; set({ stat: v === '' ? null : Number(v) }); }}>${statOptions(cur.stat)}</select></label>
    <label class="gm-check"><input type="checkbox" aria-label=${t('Владение атакой')} .checked=${cur.prof}
      @change=${(e: Event) => set({ prof: (e.target as HTMLInputElement).checked })}> ${t('Владение')}</label>
    <label class="field"><span>${t('Прибавка')}</span><input class="inp num" inputmode="numeric" aria-label=${t('Прибавка')} .value=${String(cur.hit)}
      @change=${(e: Event) => {
        const n = Number((e.target as HTMLInputElement).value.trim().replace('−', '-'));
        if (Number.isInteger(n) && n >= LIMITS.bonus[0] && n <= LIMITS.bonus[1]) set({ hit: n });
        else (e.target as HTMLInputElement).setAttribute('aria-invalid', 'true');
      }}></label>
  </div>`;
}
