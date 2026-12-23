// The section «На сцене» of the tab «Объекты»: a search field and every object of the scene in its group, with its
// chips, hit points, the eye, the camera and the menu.

import { html, nothing } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { repeat } from 'lit-html/directives/repeat.js';
import * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import { gap } from '../../../shared/objects/blockers.ts';
import { plural } from '../../../shared/objects/rules.ts';
import type { ObjectsLayer } from '../../table/objects/types.ts';
import { objectRows } from '../../table/state/objects.ts';
import type { ObjectRow } from '../../table/state/objects.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { mountView } from '../../table/ui/view.ts';
import type { Tpl, View } from '../../table/ui/view.ts';
import type { GmData } from '../define.ts';
import { eyeButton, hpInput, moreButton, objectMenu, subjectOf } from './card-gm.ts';
import type { ObjectsCtx, Subject } from './card-gm.ts';
import { traitChips } from './traits/index.ts';
import type { TraitChip } from './traits/index.ts';
import { t } from '../../../shared/i18n.ts';

export type GroupId = 'placed' | 'zones' | 'file' | 'walls' | 'gone' | 'orphans';
export const GROUPS: ReadonlyArray<{ id: GroupId; title: string }> = [
  { id: 'placed', title: t('Поставленные') },
  { id: 'zones', title: t('Зоны') },
  { id: 'file', title: t('Из файла сцены') },
  { id: 'walls', title: t('Стены и полы') },
  { id: 'gone', title: t('Убрано со сцены') },
  { id: 'orphans', title: t('Нет в файле сцены') },
];
const FOLD_KEY = 'dnd3d:gm-objects-folded';
const FOLDED_FIRST: readonly GroupId[] = ['walls'];
/** How far above or below the top of a thing a figurine's feet may be and still stand on it, metres. */
const TOP_REACH = 0.05;
const collator = new Intl.Collator('ru');

/** «1 объект», «2 объекта», «5 объектов». */
export function objectCount(n: number): string {
  return plural(n, [t`${n} объект`, t`${n} объекта`, t`${n} объектов`]);
}

/**
 * The rows of the scene: the records joined with the pieces of this build, with the sheets of gm.ts for the untouched
 * ones.
 */
export function sceneRows(table: Table, sheets: GmData['sheets']): ObjectRow[] {
  const { pieces } = table.ctx;
  const list = pieces.list().map((p) => ({
    key: p.key, kind: p.kind, name: p.def?.name || p.key, hp: sheets[p.key]?.hp ?? 0, tough: sheets[p.key]?.tough ?? 0,
    fits: (body: Parameters<typeof pieces.fits>[1]) => pieces.fits(p.key, body),
  }));
  return objectRows(table.store, list);
}

export function groupOf(r: Pick<ObjectRow, 'orphan' | 'gone' | 'kind'>): GroupId {
  if (r.orphan) return 'orphans';
  if (r.gone) return 'gone';
  switch (r.kind) {
    case 'placed': return 'placed';
    case 'zone': return 'zones';
    case 'thing': return 'file';
    case 'wall':
    case 'floor': return 'walls';
  }
}

/** Names of the figurines whose feet stand inside the object's footprint, at its top. */
export function standingOn(table: Table, layer: ObjectsLayer, id: Id): string[] {
  const feet = layer.footprint(id);
  if (feet.length === 0) return [];
  return table.store.tokens()
    .filter((t) => feet.some((b) => Math.abs(t.p[1] - b.y1) <= TOP_REACH && gap(b, t.p[0], t.p[2]) <= 0))
    .map((t) => table.store.nameOf(t.id))
    .sort(collator.compare);
}

/**
 * The chips of a row: its own, then the ones of its behaviours (traits/, in their order);
 * `secret` marks what only the GM knows of, a stash and a trap.
 */
export function rowChips(
  r: Pick<ObjectRow, 'hidden' | 'wear' | 'destroyed'>,
  o: { modelMissing: boolean; standing: readonly string[]; traits?: readonly TraitChip[] },
): TraitChip[] {
  const chips: string[] = [];
  if (r.hidden) chips.push(t('скрыт'));
  if (r.destroyed) chips.push(t('Разрушено'));
  else if (r.wear > 0) chips.push(t('Повреждено'));
  if (o.modelMissing) chips.push(t('модель не найдена'));
  if (o.standing.length > 0) chips.push(t`на нём стоят: ${o.standing.join(', ')}`);
  return [...chips.map((text) => ({ text, secret: false })), ...(o.traits ?? [])];
}

function modelMissing(ctx: ObjectsCtx, s: Subject | null): boolean {
  if (!s || s.body.kind !== 'shape' || s.body.shape.kind !== 'model' || ctx.assets === null) return false;
  return !ctx.assets.has(s.body.shape.asset);
}

/** Whether the camera of the page does not see the box; false when it cannot tell. */
function offScreen(table: Table, box: THREE.Box3 | null): boolean {
  const camera = table.ctx.rig?.camera as THREE.Camera | undefined;
  if (!box || !camera?.projectionMatrix || !camera.matrixWorldInverse) return false;
  const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  return !new THREE.Frustum().setFromProjectionMatrix(m).intersectsBox(box);
}

function loadFolded(): Set<GroupId> {
  try {
    const raw = localStorage.getItem(FOLD_KEY);
    if (raw !== null) {
      const list: unknown = JSON.parse(raw);
      if (Array.isArray(list)) return new Set(list.filter((x): x is GroupId => GROUPS.some((g) => g.id === x)));
    }
  } catch {
    // a browser that refuses storage starts with the defaults each time
  }
  return new Set(FOLDED_FIRST);
}

function saveFolded(folded: ReadonlySet<GroupId>): void {
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify([...folded]));
  } catch {
    // the folds then last as long as the page
  }
}

export function mountSceneSection(host: HTMLElement, ctx: ObjectsCtx, o: { visible(): boolean }): View {
  const { table, layer } = ctx;
  const { store } = table;
  let query = '';
  const folded = loadFolded();

  const toggle = (g: GroupId): void => {
    if (folded.has(g)) folded.delete(g);
    else folded.add(g);
    saveFolded(folded);
    view.refresh();
  };

  const pick = (id: Id): void => {
    layer.select(id);
    if (offScreen(table, layer.boxOf(id))) layer.focus(id);
  };

  const row = (r: ObjectRow, off: boolean, selected: Id | null): Tpl => {
    const s = subjectOf(ctx, r.id);
    const standing = r.kind === 'zone' || r.gone ? [] : standingOn(table, layer, r.id);
    const chips = rowChips(r, { modelMissing: modelMissing(ctx, s), standing, traits: s ? traitChips(ctx, s) : [] });
    return html`<li class=${classMap({ 'og-row': true, sel: r.id === selected, hid: r.hidden })} data-object=${r.id}>
      <div class="og-row-main">
        <button class="og-name" type="button" title=${r.name} @click=${() => pick(r.id)}>${r.name}</button>
        ${s && r.hp ? html`<span class="gm-trow-hp og-row-hp">${hpInput(ctx, s, off)}<span class="og-max">/ ${r.hp.hpMax}</span></span>` : nothing}
        ${r.tough !== 0 ? html`<span class="og-tough">${t`прочность ${r.tough}`}</span>` : nothing}
        ${s ? eyeButton(ctx, s, off) : nothing}
        <button class="icon-btn small" type="button" title=${t('Показать на сцене')} aria-label=${t('Показать на сцене')} @click=${() => {
          layer.select(r.id);
          layer.focus(r.id);
        }}>⌖</button>
        ${moreButton(ctx, r.id, 'row')}
      </div>
      ${chips.length ? html`<div class="gm-lchips og-chips">${chips.map((c) => html`<span class=${c.secret ? 'gm-lchip og-chip-secret' : 'gm-lchip'}>${c.text}</span>`)}</div>` : nothing}
      ${s ? objectMenu(ctx, s, 'row', off) : nothing}
    </li>`;
  };

  const template = (): Tpl => {
    const off = store.phase() !== 'ready';
    const all = sceneRows(table, ctx.sheets);
    const needle = query.trim().toLocaleLowerCase('ru');
    const rows = needle ? all.filter((r) => r.name.toLocaleLowerCase('ru').includes(needle)) : all;
    const selected = layer.selected();
    const groups = GROUPS.map((g) => ({ ...g, rows: rows.filter((r) => groupOf(r) === g.id) })).filter((g) => g.rows.length > 0);
    return html`<div class="og-search">
        <input class="inp" type="search" placeholder=${t('Найти объект')} aria-label=${t('Найти объект')} autocomplete="off"
          @input=${(e: Event) => {
            query = (e.target as HTMLInputElement).value;
            view.refresh();
          }}>
        <span class="og-count">${objectCount(rows.length)}</span>
      </div>
      ${all.length === 0
        ? html`<p class="gm-empty">${t('На сцене пока нет объектов. Поставьте из библиотеки или сделайте быстрый')}</p>`
        : groups.map((g) => {
          const open = needle !== '' || !folded.has(g.id);
          return html`<section class="gm-group og-group" data-group=${g.id}>
            <button class="og-group-head" type="button" aria-expanded=${open ? 'true' : 'false'} @click=${() => toggle(g.id)}>
              <span class="gm-group-title">${g.title}</span><span class="og-group-n">${g.rows.length}</span></button>
            ${open ? html`<ul class="og-list">${repeat(g.rows, (r) => r.id, (r) => row(r, off, selected))}</ul>` : nothing}
          </section>`;
        })}`;
  };

  const view = mountView(host, store, ['objects', 'env', 'turn', 'tokens', 'phase'], template, o.visible);
  const offSelect = layer.onSelect(() => view.refresh());
  return {
    host,
    refresh: view.refresh,
    dispose() {
      offSelect();
      view.dispose();
    },
  };
}
