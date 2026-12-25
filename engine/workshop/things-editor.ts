// The tab «Созидание» of the workshop: the catalog of the campaign (for a character with the technique) and the player's
// own things, by kind. Every thing is a GLB model; its collision box (`collide`) is measured from the model as the table
// shows it, whenever the model, its height or its turn changes. A thing saves into the file as soon as it is valid; the GM
// checks every new or changed thing after import, and a changed thing of the catalog replaces it for everyone once he
// accepts it.

import { html, nothing, render } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { decimal, heard, locale, t } from '../../shared/i18n.ts';
import type { Issue } from '../../shared/issue.ts';
import { KINDS } from '../../shared/objects/traits/jjk/construct.ts';
import { THING_TIER_NAMES, type PortableThing } from '../../shared/portable-things.ts';
import type { UploadResult } from '../table/table.ts';
import { infoTip } from '../table/ui/info-tip.ts';
import type { Tpl } from '../table/ui/view.ts';
import { issuesText, newThing, removeThing, saveThing, thingIssues } from './document.ts';
import type { WorkshopSession } from './session.ts';
import { thingCollide, type ThingPreview } from './thing-preview.ts';

const reason = (e: unknown) => heard(e instanceof Error ? e.message : String(e));
const value = (e: Event) => (e.currentTarget as HTMLInputElement).value;
/** The tiers of complexity of the campaign's rules: the price in cursed energy is the tier's number. */
export const TIERS = THING_TIER_NAMES;
const YAWS = [0, 90, 180, 270] as const;

export function mountThingsEditor(host: HTMLElement, session: WorkshopSession, deps: {
  upload(file: Blob, kind: 'model'): Promise<UploadResult>;
  preview: ThingPreview;
  /** Close the dock so that the polygon shows. */
  look(): void;
}) {
  let draft: PortableThing | null = null;
  let issues: Issue[] = [];
  let error = '';
  const doc = () => session.document()!;
  const refused = () => issues.some(i => i.level === 'error') || Boolean(error);
  /** The fitted sizes of the models measured in this session, by asset id. */
  const sizes = new Map<string, readonly [number, number, number]>();
  const measuring = new Set<string>();

  /** The collision box of the draft from its model's size; a model not measured yet is measured, then the draft is fitted again. */
  function fit(thing: PortableThing) {
    if (!thing.model) return;
    const size = sizes.get(thing.model);
    if (size !== undefined) {
      const collide = thingCollide(size, thing);
      if (collide) thing.collide = collide;
      else delete thing.collide;
      return;
    }
    const model = thing.model;
    if (measuring.has(model)) return;
    measuring.add(model);
    deps.preview.measure(model).then(got => {
      sizes.set(model, got);
      if (draft?.model === model) change(() => {});
    }, e => {
      if (draft?.model !== model) return;
      error = t`Модель не загрузилась, размер вещи не измерен. ${reason(e)}`;
      paint();
    }).finally(() => measuring.delete(model));
  }

  function select(id?: string) {
    const source = doc().things.find(t => t.id === id);
    draft = source ? { ...source } : null;
    issues = []; error = '';
    // a thing of an older file has no collision box yet: it gets one once its model is measured
    if (draft?.model && draft.collide === undefined) {
      if (sizes.has(draft.model)) { change(() => {}); return; }
      fit(draft);
    }
    paint();
  }
  function change(edit: (t: PortableThing) => void) {
    if (!draft) return;
    try {
      edit(draft);
      fit(draft);
      error = '';
      issues = thingIssues(draft);
      if (!refused()) {
        session.update(saveThing(doc(), draft));
        if (deps.preview.shownId() === draft.id) void deps.preview.show(draft).catch(e => { error = reason(e); paint(); });
      }
    } catch (e) { error = reason(e); }
    paint();
  }
  function add() {
    draft = newThing();
    issues = thingIssues(draft);
    error = '';
    paint();
  }
  function remove(id: string) {
    if (!window.confirm(t('Удалить вещь из файла?'))) return;
    if (deps.preview.shownId() === id) deps.preview.clear();
    session.update(removeThing(doc(), id));
    select(doc().things[0]?.id);
  }
  async function pickModel(e: Event) {
    const field = e.target as HTMLInputElement;
    const file = field.files?.[0];
    field.value = '';
    if (!file || !draft) return;
    const id = draft.id;
    const res = await deps.upload(file, 'model');
    if (res.ok && draft?.id === id) change(t => {
      if (t.model !== res.id) delete t.collide;
      t.model = res.id;
    });
  }
  async function show() {
    if (!draft || refused()) return;
    try {
      await deps.preview.show(draft);
      deps.look();
    } catch (e) { error = t`Модель не показалась. ${reason(e)}`; paint(); }
  }

  function form(it: PortableThing) {
    const num = (label: string, val: number, set: (t: PortableThing, v: number) => void, step: string, tip: Tpl | typeof nothing = nothing) => html`<label><span>${label}${tip}</span>
      <input type="number" step=${step} .value=${String(val)} @input=${(e: Event) => change(d => set(d, Number(value(e))))}></label>`;
    const saved = doc().things.some(x => x.id === it.id);
    return html`<fieldset><legend>${t('Вещь')}${infoTip('wk.thing')}</legend>
      <label><span>${t('Название')}</span><input .value=${it.name} @input=${(e: Event) => change(d => { d.name = value(e); })}></label>
      <label><span>${t('Вид вещи')}${infoTip('wk.thingKind')}</span><select @change=${(e: Event) => change(d => { d.kind = value(e); })}>
        ${KINDS.map(k => html`<option value=${k} ?selected=${it.kind === k}>${heard(k)}</option>`)}</select></label>
      <label><span>${t('Описание для игроков')}</span><textarea .value=${it.note} @input=${(e: Event) => change(d => { d.note = value(e); })}></textarea></label>
      <label><span>${t('Модель GLB')}${infoTip('wk.thingModel')}</span><input type="file" accept=".glb,model/gltf-binary" aria-label=${t('Загрузить модель вещи')}
        @change=${(e: Event) => void pickModel(e)}></label>
      <small>${it.model ? (it.collide ? t`Модель загружена · габарит ${it.collide[0].kind === 'box' ? it.collide[0].size.map(decimal).join(' × ') : '?'} м` : t('Модель загружена')) : t('Модель ещё не загружена')}</small>
      <label><span>${t('Ступень сложности')}${infoTip('wk.thingTier')}</span><select @change=${(e: Event) => change(d => { d.tier = Number(value(e)); })}>
        ${TIERS.map((name, i) => html`<option value=${i + 1} ?selected=${it.tier === i + 1}>${t`${heard(name)} · ${i + 1} ПЭ`}</option>`)}</select></label>
      <div class="wk-grid">${num(t('Высота, м'), it.height ?? 1, (d, v) => { d.height = v; }, '0.05', infoTip('wk.thingSize'))}
      <label><span>${t('Поворот модели')}</span><select @change=${(e: Event) => change(d => { d.yaw = Number(value(e)) as PortableThing['yaw']; })}>
        ${YAWS.map(y => html`<option value=${y} ?selected=${it.yaw === y}>${y}°</option>`)}</select></label></div>
      <div class="wk-grid">${num(t('Хиты'), it.hp, (d, v) => { d.hp = v; }, '1', infoTip('wk.thingHp'))}
      ${num(t('Прочность'), it.tough, (d, v) => { d.tough = v; }, '1')}</div>
      <div class="wk-actions"><button class="wk-primary" ?disabled=${refused()} @click=${() => void show()}>${t('Поставить на полигон')}</button>
      ${saved ? html`<button @click=${() => remove(it.id)}>${t('Удалить вещь')}</button>` : nothing}</div>
    </fieldset>`;
  }

  /** The model a new thing lacks is a step to take, not a fault of the file. */
  function problems(it: PortableThing) {
    return issuesText(issues.filter(i => i.level === 'error').map(i => i.path === '/model' && !it.model
      ? { ...i, path: '', msg: t('Загрузите модель GLB: без неё вещь не сохранится.') } : i));
  }

  /** The things by kind, in the catalog's order of kinds, the cheapest first in each. */
  function kinds(things: readonly PortableThing[]): [string, PortableThing[]][] {
    return KINDS.map(k => [k, things.filter(t => t.kind === k).sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name, locale()))] as [string, PortableThing[]])
      .filter(([, list]) => list.length > 0);
  }

  function paint() {
    const d = session.document();
    if (!d) { render(nothing, host); return; }
    const unsaved = draft !== null && !d.things.some(t => t.id === draft!.id);
    render(html`<div class="wk-editor"><h2>${t('Созидание')}${infoTip('wk.things')}</h2>
      ${kinds(d.things).map(([kind, list]) => html`<h3>${heard(kind)}</h3><div class="wk-abilities">${list.map(it => html`<div><button class="wk-choice" aria-pressed=${draft?.id === it.id}
        ?disabled=${refused() && draft?.id !== it.id} @click=${() => select(it.id)}>${it.name} · ${TIERS[it.tier - 1]?.split(' ')[0]}</button>
        <button aria-label=${t`Удалить ${it.name}`} @click=${() => remove(it.id)}>×</button></div>`)}</div>`)}
      <button ?disabled=${refused()} @click=${add}>${t('Новая вещь')}</button>
      ${draft ? keyed(draft.id, html`
        ${refused() ? html`<section role="alert">${unsaved ? t('Вещь ещё не в файле.') : t('Исправьте поля. Изменения ещё не сохранены.')}<pre>${error || problems(draft!)}</pre>
          <button @click=${() => select(unsaved ? d.things[0]?.id : draft!.id)}>${unsaved ? t('Отменить новую вещь') : t('Отменить несохранённые правки')}</button></section>` : nothing}
        ${form(draft)}`) : nothing}
    </div>`, host);
  }

  return { reset: () => { deps.preview.clear(); select(session.document()?.things[0]?.id); }, paint };
}
