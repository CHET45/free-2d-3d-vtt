import { html, nothing, render } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import type { TargetSpec } from '../../shared/ability.ts';
import type { BlockOp } from '../../shared/protocol.ts';
import { applyBlockOp, blockEvents, newBlock } from '../../shared/fx/blocks.ts';
import { BLOCKS, type BlockType } from '../../shared/fx/catalog.ts';
import { CODE_FX, CODE_IDS, type CodeFxId } from '../../shared/fx/code-catalog.ts';
import { aimedAs, AREA_NAMES, AREAS, hasRange, needsArea, shapesFor, sizesOf, TARGET_KINDS } from '../../shared/fx/target.ts';
import { compileFx, describeBlock } from '../../shared/fx/compile.ts';
import { applyOps } from '../../shared/fx/ops.ts';
import { heard, t } from '../../shared/i18n.ts';
import { shownStatLabels } from '../../shared/stat-labels.ts';
import type { Issue } from '../../shared/issue.ts';
import type { Ability } from '../../shared/model.ts';
import { HOOKS } from '../../shared/schema.ts';
import { parseAbilityFile } from '../../shared/validate.ts';
import { atParts, inspectorPanel, paletteStrip, type InspectorDeps } from '../table/ability-inspector.ts';
import { ICON_FRAMES, FRAME_LABELS, type IconFrame } from '../../shared/icon.ts';
import { abilityIcon } from '../table/ui/ability-icon.ts';
import { infoTip } from '../table/ui/info-tip.ts';
import type { Tpl } from '../table/ui/view.ts';
import { issuesText, newAbility, removeAbility, saveAbility } from './document.ts';
import { cardRules } from './card-rules.ts';
import type { WorkshopSession } from './session.ts';

const value = (e: Event) => (e.currentTarget as HTMLInputElement).value;

export function mountAbilityEditor(host: HTMLElement, session: WorkshopSession, play: (id: string) => void) {
  let draft: Ability | null = null;
  let index = 0;
  let issues: Issue[] = [];
  let blockType = 'aura';
  let paletteName = '';
  let error = '';
  const document = () => session.document()!;
  const refused = () => issues.some(i => i.level === 'error') || Boolean(error);
  function select(id?: string) {
    const source = document().abilities.find(a => a.id === id);
    draft = source ? structuredClone(source) : null;
    index = 0; issues = []; error = ''; paletteName = '';
    paint();
  }
  function change(edit: (a: Ability) => void) {
    if (!draft) return;
    try {
      edit(draft);
      error = '';
      const result = parseAbilityFile(draft, draft.id, HOOKS);
      issues = result.ok ? result.warnings : result.issues;
      if (result.ok) session.update(saveAbility(document(), result.value));
    } catch (e) { error = heard(e instanceof Error ? e.message : String(e)); }
    paint();
  }
  function add(id?: string) {
    draft = newAbility(id);
    index = 0;
    change(() => {});
  }
  function remove(id: string) {
    if (!window.confirm(t('Удалить способность из листа и с панели?'))) return;
    session.update(removeAbility(document(), id));
    select(document().abilities[0]?.id);
  }

  function card(a: Ability) {
    const aim = a.target;
    const area = aim.area;
    const field = (label: string, val: string, set: (a: Ability, v: string) => void, type = 'text', tip: Tpl | typeof nothing = nothing) => html`<label><span>${label}${tip}</span><input type=${type} .value=${val} @input=${(e: Event) => change(d => set(d, value(e)))}></label>`;
    return html`<fieldset><legend>${t('Карточка способности')}${infoTip('wk.card')}</legend>
      ${field(t('Название способности'), a.name, (d,v) => { d.name=v; })}
      <label>${t('Описание')}<textarea .value=${a.description} @input=${(e: Event) => change(d => { d.description=value(e); })}></textarea></label>
      <div class="wk-grid">${field(t('Значок'), a.icon.glyph, (d,v) => { d.icon.glyph=v; })}
      ${field(t('Цвет значка'), a.icon.color, (d,v) => { d.icon.color=v; }, 'color')}</div>
      <div class="wk-grid"><label><span>${t('Рамка значка')}${infoTip('wk.icon')}</span><select @change=${(e: Event) => change(d => { d.icon.frame=value(e) as IconFrame; })}>
        ${ICON_FRAMES.map((f) => html`<option value=${f} ?selected=${(a.icon.frame ?? 'technique') === f}>${heard(FRAME_LABELS[f])}</option>`)}</select></label>
      <span class="wk-icon-preview">${abilityIcon(a.icon, 48)}</span></div>
      <label><span>${t('Рисунок значка (SVG 64×64)')}</span><textarea class="wk-icon-svg" .value=${a.icon.svg ?? ''} @input=${(e: Event) => change(d => {
        const v=value(e).trim(); if (v) d.icon.svg=v; else delete d.icon.svg; })}></textarea></label>
      ${field(t('Стоимость'), a.cost, (d,v) => { d.cost=v; }, 'text', infoTip('wk.cost'))}
      <div class="wk-grid">${field(t('Дальность, фт'), a.range?.toString() ?? '', (d,v) => { d.range=v === '' ? null : Number(v); }, 'number', infoTip('wk.range'))}
      <label><span>${t('Цель')}${infoTip('wk.target')}</span><select .value=${aim.kind} @change=${(e: Event) => change(d => { d.target=aimedAs(d.target, value(e) as TargetSpec['kind']);
        if (!hasRange(d.target.kind)) d.range=null; })}>
        ${Object.entries(TARGET_KINDS).map(([k, v]) => html`<option value=${k} ?selected=${aim.kind === k}>${v}</option>`)}</select></label></div>
      <label><span>${t('Область')}${infoTip('wk.area')}</span><select @change=${(e: Event) => change(d => { const k=value(e) as keyof typeof AREAS; d.target.area=k ? { ...AREAS[k] } : null; })}>
        ${needsArea(aim.kind) ? nothing : html`<option value="" ?selected=${!area}>${t('Без области')}</option>`}${shapesFor(aim.kind).map(k => html`<option value=${k} ?selected=${area?.shape === k}>${AREA_NAMES[k]}</option>`)}</select></label>
      ${area ? html`<div class="wk-grid">${sizesOf(area).map(({ key: k, label, value: size }) =>
        field(label, String(size), (d,val) => { Reflect.set(d.target.area!,k,Number(val)); }, 'number'))}</div>` : nothing}
      ${aim.kind === 'point' || aim.kind === 'token' ? html`<label class="wk-check"><input type="checkbox" .checked=${aim.relocate === 'caster'}
        @change=${(e: Event) => change(d => { d.target.relocate=(e.target as HTMLInputElement).checked ? 'caster' : 'none'; })}>${t('Переместить фигурку к цели')}${infoTip('wk.relocate')}</label>` : nothing}
      ${cardRules(a, document().character, shownStatLabels(document().statLabels, document().statLabelsOwn === true), change)}
    </fieldset>`;
  }

  function animation(a: Ability) {
    const timeline = issues.some(i => i.level === 'error') ? null : compileFx(a.fx, { target:a.target, main:a.icon.color, targets:1, seed:1 });
    const blocks = a.fx.blocks;
    const start = atParts(blocks[index]?.at);
    const events = blockEvents(a.fx, index);
    const deps: InspectorDeps = { fx:a.fx, iconColor:a.icon.color, block: blocks[index] ? index : null, issues, pending:new Set(),
      readOnly:false, hideNotes:true, startOf:i => timeline?.blocks[i]?.start ?? null,
      edit:op => change(d => { const problems=applyOps({fx:d.fx},[op]); if (problems.length) throw new Error(issuesText(problems)); }) };
    function blockOp(op: BlockOp, then: number) {
      change(d => { const problem=applyBlockOp(d, op); if (problem) throw new Error(heard(problem)); index=then; });
    }
    return html`<fieldset><legend>${t('Анимация')}${infoTip('wk.animation')}</legend>
      ${paletteStrip(deps)}
      <details><summary>${t('Добавить цвет палитры')}${infoTip('wk.palette')}</summary><label>${t('Имя цвета')}<input placeholder="accent" .value=${paletteName} @input=${(e:Event) => { paletteName=value(e); }}></label>
      <button @click=${() => change(d => { const key=paletteName.trim();
        if (!/^[a-z][a-z0-9]{0,11}$/.test(key) || key === 'constructor' || Object.hasOwn(d.fx.palette ?? {},key)) throw new Error(t('Введите новое имя цвета латиницей, до 12 знаков'));
        d.fx.palette={...d.fx.palette,[key]:d.icon.color}; paletteName=''; })}>${t('Добавить цвет')}</button></details>
      <label><span>${t('Блок анимации')}${infoTip('wk.block')}</span><select @change=${(e:Event) => { index=Number(value(e)); paint(); }}>${blocks.map((b,i) => {
        const d=describeBlock(b);
        return html`<option value=${i} ?selected=${i===index}>${i+1}. ${d?.code?.desc.label ?? d?.desc.label ?? b.type} · ${b.id ?? t('без имени')}</option>`; })}</select></label>
      <div class="wk-actions"><button ?disabled=${index<=0} @click=${() => blockOp({ kind:'move', at:index, to:index-1 }, index-1)}>${t('Выше')}</button><button ?disabled=${index>=blocks.length-1} @click=${() => blockOp({ kind:'move', at:index, to:index+1 }, index+1)}>${t('Ниже')}</button>
      <button ?disabled=${!blocks.length} @click=${() => blockOp({ kind:'remove', at:index }, Math.max(0,index-1))}>${t('Удалить блок')}</button></div>
      <label><span>${t('Добавляемый блок')}${infoTip('wk.addBlock')}</span><select @change=${(e:Event) => { blockType=value(e); }}>${Object.entries(BLOCKS).filter(([id]) => id !== 'code').map(([id,b]) =>
        html`<option value=${id} ?selected=${id===blockType}>${b.label}</option>`)}
        ${CODE_IDS.map(id=>html`<option value=${'code/'+id} ?selected=${blockType==='code/'+id}>${CODE_FX[id].label}</option>`)}</select></label>
      <button @click=${() => { const [type, effect]=blockType.split('/');
        blockOp({ kind:'add', block:{ ...newBlock(a,type as BlockType,effect as CodeFxId) } }, blocks.length); }}>${t('Добавить блок')}</button>
      ${blocks[index] ? html`<label><span>${t('Имя блока для ссылок')}${infoTip('wk.blockId')}</span><input .value=${blocks[index].id ?? ''} @change=${(e:Event) => change(d => {
        const id=value(e).trim(); if (id) d.fx.blocks[index].id=id; else delete d.fx.blocks[index].id; })}></label>`:nothing}
      ${blocks[index] ? html`<label><span>${t('Событие начала блока')}${infoTip('wk.blockAt')}</span><select aria-label=${t('Событие начала блока')}
        @change=${(e:Event) => change(d => { d.fx.blocks[index].at=value(e) || 0; })}>
        <option value="" ?selected=${start.ref===null}>${t('От начала способности')}</option>
        ${events.map(ref => html`<option value=${ref} ?selected=${ref===start.ref}>${ref}</option>`)}
        </select></label>` : nothing}
      ${inspectorPanel(deps)}</fieldset>`;
  }
  function paint() {
    const doc=session.document();
    if (!doc) { render(nothing,host);return; }
    render(html`<div class="wk-editor"><h2>${t('Способности')}${infoTip('wk.abilities')}</h2>
      <div class="wk-abilities">${doc.character.abilities.map(id => {
        const a=doc.abilities.find(a=>a.id===id);
        return html`<div><button class="wk-choice" aria-pressed=${draft?.id===id} ?disabled=${refused() && draft?.id!==id}
          @click=${() => a ? select(id) : add(id)}>${a ? a.icon.glyph+' '+a.name : t`Восстановить ${id}`}</button>
          <button aria-label=${t`Удалить ${a?.name ?? id}`} @click=${() => remove(id)}>×</button></div>`; })}</div>
      <button ?disabled=${refused()} @click=${() => add()}>${t('Добавить способность')}</button>
      ${draft ? keyed(draft.id, html`<button class="wk-primary" ?disabled=${refused()} @click=${() => play(draft!.id)}>${t('Испытать на полигоне')}</button>
        ${refused() ? html`<section role="alert">${t('Исправьте поля. Изменения ещё не сохранены.')}<pre>${error || issuesText(issues)}</pre>
          <button @click=${() => select(draft!.id)}>${t('Отменить несохранённые правки')}</button></section>`:nothing}
        ${card(draft)}${animation(draft)}`):nothing}
      </div>`,host);
  }
  return { reset:() => select(document().abilities[0]?.id), paint, valid:() => !refused() };
}
