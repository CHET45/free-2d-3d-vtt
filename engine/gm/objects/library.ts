// The section «Библиотека» of the tab «Объекты»: the prepared items by group, the quick forms and «Модель…».
// The folder is listed when the section is mounted and at «Обновить»; nothing is cached, polled or merged. The items
// for abilities (the catalog of «Созидание», anything with a price) lie folded under «Для способностей»; each item shows the marks of the behaviours it gives (traits/).

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Issue } from '../../../shared/issue.ts';
import { LIMITS } from '../../../shared/limits.ts';
import { CATALOG_PREFIX } from '../../../shared/objects/traits/jjk/construct.ts';
import { priceTag } from './traits/jjk/index.ts';
import { itemObject } from '../../../shared/objects/library.ts';
import type { AssetMeta, Id, LibraryItem } from '../../../shared/model.ts';
import type { LibraryListing, LibOp, RemovedItem } from '../../../shared/protocol.ts';
import type { TableHost } from '../../table/host.ts';
import type { Table } from '../../table/table.ts';
import { twoStep } from '../../table/ui/parts.ts';
import { mountView } from '../../table/ui/view.ts';
import type { Tpl, View } from '../../table/ui/view.ts';
import './library.css';
import { objectsHidden, refusalText, setObjectsHidden } from './place-core.ts';
import {
  parseMetres, parseQuickObject, parseQuickPicture, parseQuickZone, quickObjectForm, quickPictureForm, quickZoneForm, readQuickObject, readQuickPicture, readQuickZone,
} from './quick.ts';
import type { QuickForm, QuickInit, QuickObjectField, QuickPictureField, QuickZoneField } from './quick.ts';
import { removedList } from '../removed-list.ts';
import { uploadPicture, type PictureFile, type PictureSource } from '../picture-file.ts';
import { heard, t } from '../../../shared/i18n.ts';

const MODEL_COLOR = '#8a8378';
const MODEL_HEIGHT = 1.8;
const MODEL_HEIGHTS: readonly [number, number] = [0.1, LIMITS.shapeSize];
/** Above the drag (30), the sheet (20) and the selection (10): one Escape closes the open «⋯» first. */
const ESCAPE_ORDER = 40;
/** The page keeps «Для способностей» open once the GM opened it. */
const ABILITIES_KEY = 'dnd3d:gm-objlib-abilities';
const ABILITIES = t('Для способностей');

/** An item made for abilities: of the catalog of «Созидание», or with a price in cursed energy. */
export function forAbilities(item: LibraryItem): boolean {
  return item.cost !== undefined || item.group.startsWith(CATALOG_PREFIX);
}

function abilitiesOpen(): boolean {
  try {
    return localStorage.getItem(ABILITIES_KEY) === '1';
  } catch {
    return false;
  }
}

function keepAbilitiesOpen(open: boolean): void {
  try {
    if (open) localStorage.setItem(ABILITIES_KEY, '1');
    else localStorage.removeItem(ABILITIES_KEY);
  } catch {
    // a browser that refuses storage folds them again on the next page
  }
}

/** What a new object of an item starts as: its body, sheet, door and behaviours copied, `tpl` naming it (`itemObject`). */
export function itemInit(item: LibraryItem): QuickInit {
  return itemObject(item);
}

/** One file that did not parse: the server puts its name before the reason. */
export function brokenLine(issue: Issue): string {
  const at = issue.msg.indexOf(': ');
  return at > 0 ? t`Не читается: ${issue.msg.slice(0, at)} — ${heard(issue.msg.slice(at + 2))}` : t`Не читается: ${heard(issue.msg)}`;
}

const fold = (s: string): string => s.toLocaleLowerCase('ru').replace(/ё/g, 'е'); // lang: as is

/** The name a model gets on the scene: its file name without the extension. */
function modelName(file: string): string {
  const bare = file.replace(/\.glb$/i, '').trim();
  return [...(bare || t('Модель'))].slice(0, LIMITS.objName).join('').trim() || t('Модель');
}

export interface LibraryOptions {
  /** Places a new object: the page's own placing mode. */
  place(init: QuickInit): void;
  /** The marks of the behaviours an item gives (traits/); none without it. */
  badges?(item: LibraryItem): ReadonlyArray<{ badge: string; title: string }>;
  /** The items this page can place; every one without it. */
  only?(item: LibraryItem): boolean;
}

export type QuickKind = 'picture' | 'object' | 'zone' | 'model';

export function mountLibrarySection<C extends TableHost>(host: HTMLElement, table: Table<C>, o: LibraryOptions): View {
  const { store, ctx } = table;
  let dead = false;
  let items: LibraryItem[] | null = null;
  let issues: Issue[] = [];
  let removed: readonly RemovedItem[] = [];
  let loading = false;
  let changing = false;
  let query = '';
  /** The item whose «⋯» is open. */
  let menu: Id | null = null;
  let open: QuickKind | null = null;
  let form: QuickForm = 'box';
  let shape: 'circle' | 'rect' = 'circle';
  let badObject: QuickObjectField | null = null;
  let badZone: QuickZoneField | null = null;
  let badHeight = false;
  /** «Картинка»: the chosen file, and its picture once the server has it. */
  let pic: { file: PictureSource; loaded: PictureFile | null } | null = null;
  let badPicture: QuickPictureField | null = null;
  let pictureError = '';
  let sendingPicture = false;
  let models: AssetMeta[] | null = null;
  let abilities = abilitiesOpen();

  const take = (res: LibraryListing): void => {
    items = res.items;
    issues = res.issues;
    removed = res.removed ?? [];
  };

  const load = async (): Promise<void> => {
    if (loading) return;
    loading = true;
    view.refresh();
    let res = await store.objectLib({ kind: 'list' });
    // a busy computer answers late: the list is asked for once more before the GM hears of it
    if (!res.ok && res.code === 'timeout' && !dead) res = await store.objectLib({ kind: 'list' });
    loading = false;
    if (dead) return;
    if (res.ok) take(res);
    else if (res.code !== 'offline') table.toast(refusalText(res));
    view.refresh();
  };

  const loadModels = async (): Promise<void> => {
    const res = await store.wire.request<{ items: AssetMeta[] }>('asset:list', {});
    if (dead) return;
    if (res.ok) models = res.items.filter((a) => a.kind === 'model');
    else table.toast(refusalText(res));
    view.refresh();
  };

  const closeMenu = (): boolean => {
    if (!menu) return false;
    menu = null;
    view.refresh();
    return true;
  };

  const place = (init: QuickInit): void => o.place(init);

  const change = async (op: LibOp): Promise<void> => {
    menu = null;
    changing = true;
    view.refresh();
    const res = await store.objectLib(op);
    changing = false;
    if (dead) return;
    if (res.ok) take(res);
    else table.toast(refusalText(res));
    view.refresh();
  };

  const submitObject = (f: HTMLFormElement): void => {
    const q = parseQuickObject(readQuickObject(f, form));
    badObject = 'bad' in q ? q.bad : null;
    view.refresh();
    if (!('bad' in q)) place(q);
  };

  const submitZone = (f: HTMLFormElement): void => {
    const q = parseQuickZone(readQuickZone(f, shape));
    badZone = 'bad' in q ? q.bad : null;
    view.refresh();
    if (!('bad' in q)) place(q);
  };

  const submitPicture = async (f: HTMLFormElement): Promise<void> => {
    if (sendingPicture) return;
    const chosen = pic;
    const fail = (bad: QuickPictureField | null, error: string): void => {
      badPicture = bad;
      pictureError = error;
      view.refresh();
    };
    if (chosen === null) return fail('file', t('Выберите картинку.'));
    if (chosen.loaded === null) {
      sendingPicture = true;
      fail(null, '');
      const res = await uploadPicture(table, chosen.file);
      sendingPicture = false;
      if (dead) return;
      if (!res.ok) return fail('file', res.error);
      chosen.loaded = res.picture;
    }
    const q = parseQuickPicture({ ...readQuickPicture(f), picture: chosen.loaded });
    if ('bad' in q) return fail(q.bad, q.bad === 'w' ? t('Такая ширина не подходит: стороны картинки — от 5 см до 100 м.') : '');
    fail(null, '');
    place(q);
  };

  const placeModel = (a: AssetMeta): void => {
    const input = host.querySelector('[name="qm-height"]') as HTMLInputElement | null;
    const height = parseMetres(input?.value ?? '', MODEL_HEIGHT, MODEL_HEIGHTS);
    badHeight = height === undefined;
    view.refresh();
    if (height === undefined) return;
    place({ body: { kind: 'shape', shape: { kind: 'model', asset: a.id, yaw: 0, height, color: MODEL_COLOR } }, name: modelName(a.name) });
  };

  const upload = async (e: Event): Promise<void> => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const res = await table.upload(file, 'model');
    if (dead) return;
    if (res.ok) await loadModels();
    else table.toast(res.error);
  };

  const toggle = (which: QuickKind): void => {
    open = open === which ? null : which;
    if (open === 'model') void loadModels();
    view.refresh();
  };

  const badges = (item: LibraryItem): Tpl => {
    const cards = o.badges?.(item) ?? [];
    return cards.length === 0 ? nothing : html`<span class="objlib-badges">${cards.map((c) => html`<span class="objlib-badge" title=${c.title}>${c.badge}</span>`)}</span>`;
  };

  const row = (item: LibraryItem, off: boolean): Tpl => {
    const opened = menu === item.id;
    return html`<li class="objlib-row">
      <div class="objlib-row-main">
        <button class="btn objlib-place" type="button" title=${item.note || nothing} ?disabled=${off} @click=${() => place(itemInit(item))}>${item.name}${priceTag(item)}</button>
        ${badges(item)}
        ${item.hidden ? html`<span class="objlib-hidden-mark">${t('скрыт')}</span>` : nothing}
        <button class="icon-btn small gm-more" type="button" aria-label=${t('Ещё')} aria-expanded=${opened ? 'true' : 'false'} @click=${() => {
          menu = opened ? null : item.id;
          view.refresh();
        }}>⋯</button>
      </div>
      ${opened ? html`<div class="gm-menu">
        ${twoStep(t('Удалить из библиотеки'), t('Удалить?'), () => void change({ kind: 'remove', id: item.id }), { cls: 'gm-danger', disabled: off })}
      </div>` : nothing}
    </li>`;
  };

  const list = (off: boolean): Tpl => {
    if (items === null) return nothing;
    if (items.length === 0 && issues.length === 0) return html`<p class="gm-empty">${t('В папке campaign/library пока нет файлов')}</p>`;
    const q = fold(query.trim());
    const mine = o.only ? items.filter(o.only) : items;
    const shown = q === '' ? mine : mine.filter((i) => fold(i.name).includes(q) || fold(i.group).includes(q));
    const grouped = (list: readonly LibraryItem[]): Tpl[] => {
      const groups: Array<{ name: string; items: LibraryItem[] }> = [];
      for (const i of list) {
        const last = groups[groups.length - 1];
        if (last && last.name === i.group) last.items.push(i);
        else groups.push({ name: i.group, items: [i] });
      }
      return groups.map((g) => html`<div class="gm-group">
        <div class="gm-group-title">${g.name}</div>
        <ul class="objlib-items">${repeat(g.items, (i) => i.id, (i) => row(i, off))}</ul>
      </div>`);
    };
    const own = shown.filter((i) => !forAbilities(i));
    const toUse = shown.filter(forAbilities);
    // a search opens them: what the GM looks for is never hidden behind the fold
    const open = abilities || q !== '';
    return html`${grouped(own)}
      ${toUse.length === 0 ? nothing : html`<div class="gm-group objlib-abilities">
        <button class="og-group-head objlib-abilities-toggle" type="button" aria-expanded=${open ? 'true' : 'false'} @click=${() => {
          abilities = !open;
          keepAbilitiesOpen(abilities);
          view.refresh();
        }}><span class="gm-group-title">${ABILITIES}</span><span class="og-group-n">${toUse.length}</span></button>
        ${open ? html`<div class="objlib-abilities-list">${grouped(toUse)}</div>` : nothing}
      </div>`}`;
  };

  const modelPanel = (off: boolean): Tpl => html`<div class="objlib-form objlib-model">
    <div class="gm-block-title">${t('Загруженные модели')}</div>
    ${models === null ? nothing : models.length === 0
      ? html`<p class="gm-empty">${t('Загруженных моделей нет. Положите файл .glb в папку campaign/inbox')}</p>`
      : html`<ul class="objlib-models">${repeat(models, (a) => a.id, (a) => html`<li>
          <button class="btn objlib-place" type="button" ?disabled=${off} @click=${() => placeModel(a)}>${a.name}</button></li>`)}</ul>`}
    <div class="objlib-form-row">
      <label class="gm-field"><span>${t('Высота, м')}</span>
        <input class="inp num" name="qm-height" type="text" inputmode="decimal" autocomplete="off" placeholder="1,8"
          aria-invalid=${badHeight ? 'true' : 'false'} ?disabled=${off}></label>
      <label class="btn objlib-upload">${t('Загрузить файл…')}
        <input type="file" accept=".glb,model/gltf-binary" ?disabled=${off || !store.canUpload('model')} @change=${(e: Event) => void upload(e)}></label>
    </div>
  </div>`;

  const forms = (off: boolean): Tpl => html`<div class="objlib-forms">
    <button class="btn objlib-toggle" type="button" aria-expanded=${open === 'picture' ? 'true' : 'false'} @click=${() => toggle('picture')}>${t('Картинка')}</button>
    ${open === 'picture' ? quickPictureForm({
      table,
      file: pic?.file.name ?? null, bad: badPicture, error: pictureError, sending: sendingPicture, off,
      pick: (file) => {
        pic = { file, loaded: null };
        badPicture = null;
        pictureError = '';
        view.refresh();
      },
      submit: (f) => void submitPicture(f),
    }) : nothing}
    <button class="btn objlib-toggle" type="button" aria-expanded=${open === 'object' ? 'true' : 'false'} @click=${() => toggle('object')}>${t('Быстрый объект')}</button>
    ${open === 'object' ? quickObjectForm({
      form, bad: badObject, off,
      setForm: (f) => {
        form = f;
        badObject = null;
        view.refresh();
      },
      submit: submitObject,
    }) : nothing}
    <button class="btn objlib-toggle" type="button" aria-expanded=${open === 'zone' ? 'true' : 'false'} @click=${() => toggle('zone')}>${t('Быстрая зона')}</button>
    ${open === 'zone' ? quickZoneForm({
      shape, bad: badZone, off,
      setShape: (s) => {
        shape = s;
        badZone = null;
        view.refresh();
      },
      submit: submitZone,
    }) : nothing}
    <button class="btn objlib-toggle" type="button" aria-expanded=${open === 'model' ? 'true' : 'false'} @click=${() => toggle('model')}>${t('Модель…')}</button>
    ${open === 'model' ? modelPanel(off) : nothing}
  </div>`;

  const template = (): Tpl => {
    const off = store.phase() !== 'ready';
    if (menu && !items?.some((i) => i.id === menu)) menu = null;
    return html`<div class="objlib">
      <div class="objlib-head">
        <input class="inp objlib-search" type="search" autocomplete="off" placeholder=${t('Найти в библиотеке')} aria-label=${t('Найти в библиотеке')}
          .value=${query} @input=${(e: Event) => {
            query = (e.target as HTMLInputElement).value;
            view.refresh();
          }}>
        <button class="btn" type="button" ?disabled=${off || loading} @click=${() => void load()}>${t('Обновить')}</button>
        <label class="gm-check objlib-hidden" title=${t('Игроки не увидят новые объекты, пока вы их не покажете')}>
          <input type="checkbox" .checked=${objectsHidden()} @change=${(e: Event) => setObjectsHidden((e.target as HTMLInputElement).checked)}>${t('Скрытно')}</label>
      </div>
      ${forms(off)}
      ${list(off)}
      ${issues.length > 0 ? html`<ul class="objlib-broken">${issues.map((i) => html`<li>${brokenLine(i)}</li>`)}</ul>` : nothing}
      ${removedList(removed, off || changing, ({ id, copy }) => void change({ kind: 'restore', id, copy }), t('Вещь вернётся в библиотеку такой, какой была.'))}
    </div>`;
  };

  const view = mountView(host, store, ['phase'], template);
  // a section opened while the link was down lists the folder as soon as it is back
  const offPhase = store.on('phase', () => {
    if (items === null && store.phase() === 'ready') void load();
  });
  const offKey = ctx.input.bindKey('Escape', () => host.isConnected && closeMenu(), ESCAPE_ORDER);
  void load();

  return {
    host,
    // the tab refreshes the section when it is opened: a file added or edited since is there then
    refresh() {
      void load();
      view.refresh();
    },
    dispose() {
      dead = true;
      offPhase();
      offKey();
      view.dispose();
    },
  };
}
