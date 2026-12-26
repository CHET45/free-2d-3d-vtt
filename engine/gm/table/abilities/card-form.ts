// The card of an ability as the GM writes it: the name, what players read, the cost, the range, the sign, the aim, the saving
// throw of its targets and the notes.
// Each field is saved as it is left (one `ability:save`); the animation is the inspector's.

import { html, nothing } from 'lit-html';
import type { AreaSpec, TargetSpec } from '../../../../shared/ability.ts';
import { aimedAs, AREA_NAMES, AREAS, hasRange, needsArea, shapesFor, sizesOf, TARGET_KINDS } from '../../../../shared/fx/target.ts';
import { LIMITS } from '../../../../shared/limits.ts';
import type { SaveOp } from '../../../../shared/protocol.ts';
import type { AbilityGm } from '../../../../shared/view.ts';
import { parseNumber, parseText } from '../../../table/state/parse.ts';
import { field } from '../../../table/ui/field.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { t } from '../../../../shared/i18n.ts';

export interface CardFormDeps {
  ability: AbilityGm;
  /** The short names of the six ability scores. */
  stats: readonly string[];
  /** Why nothing can be changed now; null when it can. */
  blocked: string | null;
  save(ops: SaveOp[]): void;
}

/** The shape taken off and the new one put in its place. */
function areaOps(was: TargetSpec, area: AreaSpec | null | undefined): SaveOp[] {
  const ops: SaveOp[] = was.area === undefined ? [] : [{ path: '/target/area', remove: true }];
  for (const [key, value] of Object.entries(area ?? {})) ops.push({ path: `/target/area/${key}`, value });
  return ops;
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
  return ops;
}

/** Another saving throw of the targets; `stat` null: none. */
function throwOps(a: AbilityGm, stat: number | null): SaveOp[] {
  if (stat !== null) return [{ path: '/roll/save/stat', value: stat }];
  return a.roll?.save ? [{ path: '/roll/save', remove: true }] : [];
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
  return html`<details class="ab-section ab-card-form">
    <summary class="gm-block-title">${t('Карточка')}</summary>
    ${d.blocked ? html`<p class="ab-hint">${d.blocked}</p>` : nothing}
    <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" name="name" maxlength=${LIMITS.abilityName} ?disabled=${off} ${line(a.name, LIMITS.abilityName, '/name', true)}></label>
    <label class="gm-field"><span>${t('Что читают игроки')}</span><textarea class="inp" name="description" rows="4" maxlength=${LIMITS.description} ?disabled=${off} ${long(a.description, LIMITS.description, '/description')}></textarea></label>
    <div class="ab-card-row">
      <label class="gm-field"><span>${t('Цена')}</span><input class="inp" type="text" name="cost" placeholder=${t('действие')} maxlength=${LIMITS.cost} ?disabled=${off} ${line(a.cost, LIMITS.cost, '/cost')}></label>
      <label class="gm-field"><span>${t('Дальность, футов')}</span><input class="inp" type="text" inputmode="decimal" name="range" placeholder=${t('нет')} ?disabled=${off || !hasRange(a.target.kind)}
        ${field<number | null>({
          value: a.range,
          format: (n) => (n === null ? '' : String(n)),
          parse: (raw) => (raw.trim() === '' ? null : parseNumber(raw, a.range ?? 0, { min: LIMITS.range[0], max: LIMITS.range[1] })),
          commit: put('/range'),
        })}></label>
      <label class="gm-field"><span>${t('Знак')}</span><input class="inp" type="text" name="glyph" maxlength=${LIMITS.glyph} ?disabled=${off} ${line(a.icon.glyph, LIMITS.glyph, '/icon/glyph', true)}></label>
      <label class="gm-field"><span>${t('Цвет')}</span><input type="color" name="color" .value=${a.icon.color} ?disabled=${off} @change=${(e: Event) => put('/icon/color')((e.target as HTMLInputElement).value)}></label>
    </div>
    <div class="ab-card-target">
      <label class="gm-field"><span>${t('Цель')}</span><select class="inp" name="target" ?disabled=${off} @change=${(e: Event) => d.save(aimOps(a, (e.target as HTMLSelectElement).value as TargetSpec['kind']))}>
        ${Object.entries(TARGET_KINDS).map(([k, label]) => html`<option value=${k} ?selected=${k === a.target.kind}>${label}</option>`)}</select></label>
      <label class="gm-field"><span>${t('Область')}</span><select class="inp" name="area" ?disabled=${off} @change=${(e: Event) => d.save(areaOps(a.target, AREAS[(e.target as HTMLSelectElement).value as AreaSpec['shape']]))}>
        ${needsArea(a.target.kind) ? nothing : html`<option value="" ?selected=${!a.target.area}>${t('нет')}</option>`}
        ${shapesFor(a.target.kind).map((k) => html`<option value=${k} ?selected=${k === a.target.area?.shape}>${AREA_NAMES[k]}</option>`)}</select></label>
      ${a.target.area ? sizesOf(a.target.area).map(({ key, label, value: size, range: [min, max] }) => html`<label class="gm-field"><span>${label}</span><input class="inp" type="text" inputmode="decimal" name=${`area-${key}`} ?disabled=${off}
        ${field<number>({ value: size, parse: (raw) => parseNumber(raw, size, { min, max }), commit: put(`/target/area/${key}`) })}></label>`) : nothing}
    </div>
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
    <label class="gm-field"><span>${t('Заметки ведущего')}</span><textarea class="inp" name="gmNotes" rows="2" ?disabled=${off} ${long(a.gmNotes, LIMITS.notes, '/gmNotes')}></textarea></label>
  </details>`;
}
