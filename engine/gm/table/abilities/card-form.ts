// The card of an ability as the GM writes it: the name, what players read, the cost, the range, the sign, the aim, the dice,
// the saving throw of its targets, the counter it spends and the notes.
// Each field is saved as it is left (one `ability:save`); the animation is the inspector's.

import { html, nothing } from 'lit-html';
import type { AreaSpec, TargetSpec } from '../../../../shared/ability.ts';
import { starterOps } from '../../../../shared/fx/starter.ts';
import { aimedAs, AREA_NAMES, AREAS, hasRange, needsArea, shapesFor, sizesOf, TARGET_KINDS } from '../../../../shared/fx/target.ts';
import { parseFormula } from '../../../../shared/dice.ts';
import { isId, slugify } from '../../../../shared/ids.ts';
import { LIMITS } from '../../../../shared/limits.ts';
import type { SaveOp } from '../../../../shared/protocol.ts';
import type { AbilityGm } from '../../../../shared/view.ts';
import { CHOICE_POINTS } from '../../../../shared/validate/ability.ts';
import { parseNumber, parseText } from '../../../table/state/parse.ts';
import { field } from '../../../table/ui/field.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { t } from '../../../../shared/i18n.ts';

export interface CardFormDeps {
  ability: AbilityGm;
  /** The short names of the six ability scores and how this table calls the attack of an ability on the sheet. */
  stats: readonly string[];
  attack: string;
  /** The names of the counters the sheets of the table have, to pick from. */
  counters: readonly string[];
  /** The characters that have the ability and no counter it could spend. */
  lack: readonly string[];
  /** The characters that have the ability and no DC for its saving throw, and how the sheet calls the DC and the stat it comes from. */
  noDc: readonly string[];
  dcName: string;
  statName: string;
  /** Unfolded from the start: the ability was just made. */
  open: boolean;
  /** Why nothing can be changed now; null when it can. */
  blocked: string | null;
  save(ops: SaveOp[]): void;
  /** Puts the drawing of the icon that was taken off back; null when none was. */
  redraw: (() => void) | null;
  /** What was typed cannot be taken, and why. */
  refuse(text: string): void;
}

/** The shape taken off and the new one put in its place. */
function areaOps(was: TargetSpec, area: AreaSpec | null | undefined): SaveOp[] {
  const ops: SaveOp[] = was.area === undefined ? [] : [{ path: '/target/area', remove: true }];
  for (const [key, value] of Object.entries(area ?? {})) ops.push({ path: `/target/area/${key}`, value });
  return ops;
}

/** Another shape of the area, or none. */
function shapeOps(a: AbilityGm, area: AreaSpec | undefined): SaveOp[] {
  const { area: _, ...rest } = a.target;
  return [...areaOps(a.target, area), ...starterOps(a.fx, a.target, area ? { ...rest, area } : rest)];
}

/** Another aim, with what goes and what comes with it. */
function aimOps(a: AbilityGm, kind: TargetSpec['kind']): SaveOp[] {
  const next = aimedAs(a.target, kind);
  const ops: SaveOp[] = [{ path: '/target/kind', value: kind }];
  for (const key of ['objects', 'relocate'] as const) {
    if (a.target[key] !== undefined && next[key] === undefined) ops.push({ path: `/target/${key}`, remove: true });
  }
  if (a.target.area?.shape !== next.area?.shape) ops.push(...areaOps(a.target, next.area));
  if (!hasRange(kind) && a.range !== null) ops.push({ path: '/range', value: null });
  ops.push(...starterOps(a.fx, a.target, next));
  return ops;
}

/** Another saving throw of the targets; `stat` null: none. */
function throwOps(a: AbilityGm, stat: number | null): SaveOp[] {
  if (stat !== null) return [{ path: '/roll/save/stat', value: stat }];
  return a.roll?.save ? [{ path: '/roll/save', remove: true }] : [];
}

/** A hit of the card: none, the attack of the sheet, dice of its own; `dice` null keeps what is there. */
function hitOps(a: AbilityGm, how: string): SaveOp[] {
  if (how !== '') return [{ path: '/roll/hit', value: how === 'ce' ? 'ce' : OWN_HIT }];
  return a.roll?.hit === undefined ? [] : [{ path: '/roll/hit', remove: true }];
}

/** Another damage or healing; '' none. */
function damageOps(a: AbilityGm, formula: string): SaveOp[] {
  if (formula !== '') return [{ path: '/roll/damage', value: formula }];
  return (['damage', 'heals', 'plus', 'grows'] as const).filter((key) => a.roll?.[key] !== undefined).map((key) => ({ path: `/roll/${key}`, remove: true }));
}

/** Another counter to spend, by its name on the sheet; '' none. */
function spendOps({ choice }: AbilityGm, name: string): SaveOp[] {
  if (name === '') return Object.keys(choice ?? {}).map((key) => ({ path: `/choice/${key}`, remove: true }));
  return [
    { path: '/choice/kind', value: 'energy' }, { path: '/choice/counter', value: slugify(name) }, { path: '/choice/name', value: name },
    ...(choice ? [] : [{ path: '/choice/min', value: 1 }, { path: '/choice/max', value: 1 }]),
  ];
}

/** What a new hit of its own starts from. */
const OWN_HIT = '1d20+5';
/** «2», «1–3». */
const AMOUNT = /^(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?$/;
const amountText = ({ min, max }: { min: number; max: number | 'ce' }): string => (min === max ? String(min) : max === 'ce' ? `${min}+` : `${min}–${max}`);
function parseAmount(raw: string): string | undefined {
  const found = AMOUNT.exec(raw.trim());
  if (!found) return undefined;
  const min = Number(found[1]);
  const max = Number(found[2] ?? found[1]);
  return min <= max && max >= 1 && max <= CHOICE_POINTS[1] ? amountText({ min, max }) : undefined;
}

export function cardForm(d: CardFormDeps): Tpl {
  const a = d.ability;
  const off = d.blocked !== null;
  const saved = a.roll?.save;
  const put = (path: string) => (value: string | number | null): void => d.save([{ path, value }]);
  const line = (value: string, max: number, path: string, required = false) =>
    field<string>({ value, format: (s) => s, parse: (raw) => parseText(raw, { max, required }), commit: put(path) });
  const long = (value: string, max: number, path: string) =>
    field<string>({ value, format: (s) => s, parse: (raw) => (raw.trim().length <= max ? raw.trim() : undefined), commit: put(path) });
  const number = (text: string): void => d.refuse(t`Не записано: «${text}» — не число.`);
  const dice = (value: string, commit: (formula: string) => void, empty: boolean) => field<string>({
    value,
    parse: (raw) => ((raw.trim() === '' ? empty : parseFormula(raw).ok) ? raw.trim() : undefined),
    commit,
    refused: (raw) => {
      const read = parseFormula(raw);
      d.refuse(t`Не записано: ${read.ok ? '' : read.msg}. Пишите кубики и числа, например 2d6+3.`);
    },
  });
  const roll = a.roll ?? {};
  const hit = roll.hit === undefined ? '' : roll.hit === 'ce' ? 'ce' : 'own';
  const spend = a.choice ?? null;
  const spends = spend?.name ?? d.counters.find((name) => slugify(name) === spend?.counter) ?? spend?.counter ?? '';
  return html`<details class="ab-section ab-card-form" ?open=${d.open}>
    <summary class="gm-block-title">${t('Карточка')}</summary>
    <p class="ab-hint">${d.blocked ?? t('Поля карточки сохраняются сами, как только вы из них вышли.')}</p>
    <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" name="name" maxlength=${LIMITS.abilityName} ?disabled=${off} ${line(a.name, LIMITS.abilityName, '/name', true)}></label>
    <label class="gm-field"><span>${t('Что читают игроки')}</span><textarea class="inp" name="description" rows="4" maxlength=${LIMITS.description} ?disabled=${off} ${long(a.description, LIMITS.description, '/description')}></textarea></label>
    ${a.description === '' ? html`<p class="ab-hint">${t('Пока пусто: игрок увидит только название, цену и кубики.')}</p>` : nothing}
    <div class="ab-card-row">
      <label class="gm-field"><span>${t('Цена')}</span><input class="inp" type="text" name="cost" placeholder=${t('действие')} maxlength=${LIMITS.cost} ?disabled=${off} ${line(a.cost, LIMITS.cost, '/cost')}></label>
      <label class="gm-field"><span>${t('Дальность, футов')}</span><input class="inp" type="text" inputmode="decimal" name="range" placeholder=${t('нет')} ?disabled=${off || !hasRange(a.target.kind)}
        ${field<number | null>({
          value: a.range,
          format: (n) => (n === null ? '' : String(n)),
          parse: (raw) => (raw.trim() === '' ? null : parseNumber(raw, a.range ?? 0, { min: LIMITS.range[0], max: LIMITS.range[1] })),
          commit: put('/range'),
          refused: number,
        })}></label>
      <label class="gm-field"><span>${t('Знак')}</span><input class="inp" type="text" name="glyph" maxlength=${LIMITS.glyph} ?disabled=${off} ${line(a.icon.glyph, LIMITS.glyph, '/icon/glyph', true)}></label>
      <label class="gm-field"><span>${t('Цвет')}</span><input type="color" name="color" .value=${a.icon.color} ?disabled=${off} @change=${(e: Event) => put('/icon/color')((e.target as HTMLInputElement).value)}></label>
    </div>
    ${a.icon.svg !== undefined ? html`<p class="ab-hint">${t('На панели и в списках стоит рисунок, знак виден в журнале.')}
        <button class="btn" type="button" ?disabled=${off} @click=${() => d.save([{ path: '/icon/svg', remove: true }])}>${t('Убрать рисунок')}</button></p>`
      : d.redraw ? html`<p class="ab-hint"><button class="btn" type="button" ?disabled=${off} @click=${d.redraw}>${t('Вернуть рисунок')}</button></p>` : nothing}
    <div class="ab-card-target">
      <label class="gm-field"><span>${t('Цель')}</span><select class="inp" name="target" ?disabled=${off} @change=${(e: Event) => d.save(aimOps(a, (e.target as HTMLSelectElement).value as TargetSpec['kind']))}>
        ${Object.entries(TARGET_KINDS).map(([k, label]) => html`<option value=${k} ?selected=${k === a.target.kind}>${label}</option>`)}</select></label>
      <label class="gm-field"><span>${t('Область')}</span><select class="inp" name="area" ?disabled=${off} @change=${(e: Event) => d.save(shapeOps(a, AREAS[(e.target as HTMLSelectElement).value as AreaSpec['shape']]))}>
        ${needsArea(a.target.kind) ? nothing : html`<option value="" ?selected=${!a.target.area}>${t('нет')}</option>`}
        ${shapesFor(a.target.kind).map((k) => html`<option value=${k} ?selected=${k === a.target.area?.shape}>${AREA_NAMES[k]}</option>`)}</select></label>
      ${a.target.area ? sizesOf(a.target.area).map(({ key, label, value: size, range: [min, max] }) => html`<label class="gm-field"><span>${label}</span><input class="inp" type="text" inputmode="decimal" name=${`area-${key}`} ?disabled=${off}
        ${field<number>({ value: size, parse: (raw) => parseNumber(raw, size, { min, max }), commit: put(`/target/area/${key}`), refused: number })}></label>`) : nothing}
    </div>
    ${a.target.kind === 'point' && !a.target.area && (roll.damage !== undefined || saved) ? html`<p class="ab-hint">${t('У точки без области нет целей: выберите «Область», и стол отметит, кого задело.')}</p>` : nothing}
    <div class="ab-card-target">
      <label class="gm-field"><span>${t('Попадание')}</span><select class="inp" name="hit" ?disabled=${off}
        title=${t('Бросается само, когда способность применили')} @change=${(e: Event) => d.save(hitOps(a, (e.target as HTMLSelectElement).value))}>
        <option value="" ?selected=${hit === ''}>${roll.attack ? t('как у атаки в листе') : t('не бросать')}</option>
        <option value="ce" ?selected=${hit === 'ce'}>${t`${d.attack}, из листа`}</option>
        <option value="own" ?selected=${hit === 'own'}>${t('свои кубики')}</option></select></label>
      ${hit === 'own' ? html`<label class="gm-field"><span>${t('Кубики попадания')}</span><input class="inp" type="text" name="hit-dice" maxlength=${LIMITS.rollFormula} ?disabled=${off} ${dice(roll.hit ?? '', put('/roll/hit'), false)}></label>` : nothing}
      <label class="gm-field"><span>${t('Урон или лечение')}</span><input class="inp" type="text" name="damage" placeholder=${roll.attack ? t('как у атаки в листе') : '2d6+3'} maxlength=${LIMITS.rollFormula} ?disabled=${off}
        title=${t('Кубики бросаются сами, хиты меняете вы: «Урон целям» в журнале')} ${dice(roll.damage ?? '', (formula) => d.save(damageOps(a, formula)), true)}></label>
      ${roll.damage !== undefined ? html`<label class="gm-field"><span>${t('Прибавить из листа')}</span><select class="inp" name="plus" ?disabled=${off}
          @change=${(e: Event) => {
            const { value } = e.target as HTMLSelectElement;
            d.save([value === '' ? { path: '/roll/plus', remove: true } : { path: '/roll/plus', value }]);
          }}>
          <option value="" ?selected=${roll.plus === undefined}>${t('ничего')}</option>
          <option value="ce" ?selected=${roll.plus === 'ce'}>${t`модификатор: «${d.statName}»`}</option>
          <option value="level" ?selected=${roll.plus === 'level'}>${t('уровень')}</option></select></label>
        <label class="gm-check"><input type="checkbox" name="heals" .checked=${roll.heals === true} ?disabled=${off}
        @change=${(e: Event) => d.save([(e.target as HTMLInputElement).checked ? { path: '/roll/heals', value: true } : { path: '/roll/heals', remove: true }])}>${t('это лечение')}</label>` : nothing}
    </div>
    ${roll.grows ? html`<p class="ab-hint">${t`Ещё один такой же кубик с уровней персонажа: ${roll.grows.join(', ')}.`}</p>` : nothing}
    <div class="ab-card-target">
      <label class="gm-field"><span>${t('Спасбросок целей')}</span><select class="inp" name="save" ?disabled=${off}
        title=${t('Его напомнят карточка и «Урон целям», там же стоит «Попросить спасброски»')} @change=${(e: Event) => {
          const { value } = e.target as HTMLSelectElement;
          d.save(throwOps(a, value === '' ? null : Number(value)));
        }}>
        <option value="" ?selected=${!saved}>${t('нет')}</option>
        ${d.stats.map((label, i) => html`<option value=${i} ?selected=${i === saved?.stat}>${label}</option>`)}</select></label>
      ${saved ? html`<label class="gm-check"><input type="checkbox" name="save-half" .checked=${saved.half === true} ?disabled=${off}
        @change=${(e: Event) => d.save([(e.target as HTMLInputElement).checked ? { path: '/roll/save/half', value: true } : { path: '/roll/save/half', remove: true }])}>${t('при успехе половина')}</label>` : nothing}
    </div>
    ${d.noDc.length > 0 ? html`<p class="ab-hint">${!saved ? t`Модификатор берётся из листа, когда там выбрана «${d.statName}»: «Правка», «Основное». Не выбрана: ${d.noDc.join(', ')}.` : t`Сложность берётся из листа («${d.dcName}»), когда там выбрана «${d.statName}»: «Правка», «Основное». Не выбрана: ${d.noDc.join(', ')}.`}</p>` : nothing}
    <div class="ab-card-target">
      <label class="gm-field"><span>${t('Тратит счётчик')}</span><input class="inp" type="text" name="spend" list="ab-counters" placeholder=${t('ничего')} maxlength=${LIMITS.counterName} ?disabled=${off}
        title=${t('Счётчик из «Ресурсов» листа: заряды, ячейки. Стол спишет сам и не даст применить, когда не хватает')}
        ${field<string>({
          value: spends,
          parse: (raw) => { const name = parseText(raw, { max: LIMITS.counterName }); return name === undefined || (name !== '' && !isId(slugify(name))) ? undefined : name; },
          commit: (name) => d.save(spendOps(a, name)),
          refused: (raw) => d.refuse(t`Не записано: в названии счётчика «${raw}» нужны буквы.`),
        })}></label>
      <datalist id="ab-counters">${d.counters.map((name) => html`<option value=${name}></option>`)}</datalist>
      ${spend ? html`<label class="gm-field"><span>${t('Сколько за раз')}</span><input class="inp" type="text" name="spend-n" ?disabled=${off || spend.max === 'ce'}
        title=${t('Число, или от и до: 1–3. Тогда стол спросит перед применением')}
        ${field<string>({
          value: amountText(spend),
          parse: parseAmount,
          commit: (text) => { const [min, max = min] = text.split('–').map(Number); d.save([{ path: '/choice/min', value: min! }, { path: '/choice/max', value: max! }]); },
          refused: (raw) => d.refuse(t`Не записано: «${raw}». Пишите число от 1 до ${CHOICE_POINTS[1]} или промежуток, например 1–3.`),
        })}></label>` : nothing}
    </div>
    ${d.lack.length > 0 ? html`<p class="ab-hint ab-lack">${t`Нет счётчика «${spends}»: ${d.lack.join(', ')}. Заведите его в листе: «Правка», «Ресурсы», «+ счётчик».`}</p>` : nothing}
    <label class="gm-field"><span>${t('Заметки ведущего')}</span><textarea class="inp" name="gmNotes" rows="2" ?disabled=${off} ${long(a.gmNotes, LIMITS.notes, '/gmNotes')}></textarea></label>
  </details>`;
}
