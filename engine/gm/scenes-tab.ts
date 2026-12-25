// The console's section «Сцены»: the scenes of the campaign, the one on the table now, a button that moves the whole
// table (every page) to another one, and a new 2D scene out of a picture. The server restarts on the chosen scene under
// tools/run.mjs; the pages follow it by themselves (engine/net/scene-follow.ts). On a 2D page the settings of the map on
// the table open here (`editor`, engine2d/gm/map-editor.ts) in place of the list.
import './scenes-tab.css';
import { layoutsBlock } from './layouts.ts';
import { html, nothing, render } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { LIMITS } from '../../shared/limits.ts';
import type { MapWall } from '../../shared/map2d.ts';
import type { Table } from '../table/table.ts';
import type { Tpl } from '../table/ui/view.ts';
import type { GmShell } from './console.ts';
import { pictureButtons, uploadMap, type MapUpload, type PictureSource } from './picture-file.ts';
import { isVtt, openVtt, VTT_FILES, vttPicture, vttSummary } from './uvtt.ts';
import { heard, t } from '../../shared/i18n.ts';
import { starter } from '../../shared/starter.ts';
import { said } from './said.ts';
import { kitsBlock } from './table/kits.ts';
import { onCurtain } from '../net/scene-curtain.ts';

/** `kit`: comes with the table and is replaced with it, so the GM works on a copy. */
interface SceneEntry { id: string; title: string; shown: boolean; kind: '2d' | '3d' | null; kit?: boolean }
interface ScenesState { current: string; canSwitch: boolean; scenes: SceneEntry[]; removed?: Array<{ id: string; title: string }> }

/** The settings of the 2D map on the table. */
export interface SceneEditor {
  /** Shows them in `host` until `close` is called; the draft lives as long. */
  open(host: HTMLElement, close: () => void): void;
}

export interface ScenesTab {
  /** «Настроить карту» of the scene on the table, as its button opens it. */
  edit(): void;
}

/** The cell of a new scene, metres: five feet (`NEW_MAP` of server/scenes.ts). */
const CELL = 1.5;
/** A page still here this long after a switch was accepted is on a table that went back: the list is asked again. */
const BACK_AFTER_MS = 20_000;
/** «С отрядом» as this browser left it: '0' when it is off. */
const PARTY_KEY = 'dnd3d-switch-party';
/** The scene just made, whose map its page offers to set up at once: the id, for this tab of the browser. */
const FRESH_KEY = 'dnd3d-scene-fresh';

/** «Понятно» of the first steps was pressed in this browser. */
const WELCOME_KEY = 'dnd3d-welcome-done';

const welcomed = {
  get(): boolean {
    try {
      return localStorage.getItem(WELCOME_KEY) !== null;
    } catch {
      return true;
    }
  },
  set(): void {
    try {
      localStorage.setItem(WELCOME_KEY, '1');
    } catch {
      // shown again next time
    }
  },
};

const withParty = {
  get(): boolean {
    try {
      return localStorage.getItem(PARTY_KEY) !== '0';
    } catch {
      return true;
    }
  },
  set(on: boolean): void {
    try {
      localStorage.setItem(PARTY_KEY, on ? '1' : '0');
    } catch {
      // this page keeps it
    }
  },
};

const session = {
  take(key: string): string | null {
    try {
      const v = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
      return v;
    } catch {
      return null;
    }
  },
  put(key: string, value: string): void {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      // the GM opens the settings by hand then
    }
  },
};

/** «Двор — копия», and with a number once there is one. */
export function copyTitle(title: string, taken: readonly string[]): string {
  const base = title.replace(/ — копия( \d+)?$/, '').slice(0, LIMITS.title - 11).trimEnd();
  for (let n = 1; ; n++) {
    const name = t`${base} — копия${n > 1 ? ` ${n}` : ''}`;
    if (!taken.includes(name)) return name;
  }
}

/** Whether this page is the first one of the scene the GM has just made with «Создать и перейти». Asked once. */
export const isFreshScene = (id: string): boolean => session.take(FRESH_KEY) === id;

/** The next page of the scene in this tab of the browser opens «Настроить карту» at once. */
export const markFreshScene = (id: string): void => session.put(FRESH_KEY, id);

export type ScenesAnswer = { ok: true; data: Record<string, unknown> } | { ok: false; error: string; /** The map as the server has it, when that is what the refusal is about. */ rev?: string; status?: number };

/** A POST to `/gm/api/scenes/<at>`; the error is Russian, ready to show. */
export async function postScenes(at: string, body: object): Promise<ScenesAnswer> {
  let res: Response;
  try {
    res = await fetch(`/gm/api/scenes/${at}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    return { ok: false, error: t('Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.') };
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return res.ok ? { ok: true, data } : { ok: false, error: said(typeof data.error === 'string' ? data.error : undefined, res.status), status: res.status, ...(typeof data.rev === 'string' ? { rev: data.rev } : {}) };
}

/** `note`: the scene is there, but something about it is left for the GM. */
const made = (title: string, data: Record<string, unknown>): string =>
  t`Сцена «${title}» создана.${typeof data.note === 'string' ? ` ${heard(data.note)}` : ''}`;

export function mountScenesTab(shell: GmShell, table: Pick<Table, 'upload' | 'slots'>, o: { editor?: SceneEditor; /** Opens the console on this section: a fresh copy of the table greets its GM here. */ greet?: () => void } = {}): ScenesTab {
  const tab = shell.addTab({ id: 'scenes', label: t('Сцены'), title: t('Сцены кампании, новая сцена и настройка карты') });
  const list = document.createElement('div');
  const editorHost = document.createElement('div');
  tab.body.append(list, editorHost);
  let state: ScenesState | null = null;
  let busy: string | null = null;
  let error = '';
  let done = '';
  let showAll = false;
  let welcome = false;
  /** The kits of the first steps: while nobody has played, one may take the place of the starter set. */
  const kits = kitsBlock(() => paint());
  let editing = false;
  /** A scene is being removed or brought back: a second click would be about one already gone. */
  let changing = false;
  let party = withParty.get();
  let copying: { from: SceneEntry; title: string; table: boolean; setUp: boolean; sending: boolean; error: string } | null = null;
  /** The form of a new scene; null while it is closed. `sent`: the picture once the server has it. */
  const layouts = layoutsBlock(() => paint());
  let form: { title: string; file: PictureSource | null; /** The size and the walls out of a map file, and what to say of it. */ map: { width: number; walls: MapWall[]; said: string } | null; sent: MapUpload | null; sending: 'make' | 'go' | null; error: string; focus: boolean } | null = null;

  async function load(): Promise<void> {
    try {
      const res = await fetch('/gm/api/scenes', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const first = state === null;
      state = starter.fill((await res.json()) as ScenesState);
      error = '';
      // nothing but the examples yet: the GM has just installed the table
      welcome = state.scenes.length > 0 && state.scenes.every((s) => s.kit) && !welcomed.get();
      if (welcome) void kits.load();
      if (welcome && first) o.greet?.();
    } catch {
      error = t('Не удалось получить список сцен.');
    }
    paint();
  }

  async function go(id: string): Promise<boolean> {
    if (busy || !state || id === state.current) return false;
    busy = id;
    error = '';
    paint();
    // the page reloads itself once the server serves the other scene (scene-follow)
    const res = await postScenes('switch', { to: id, party });
    if (!res.ok) {
      error = res.error;
      busy = null;
      paint();
      return false;
    }
    // a scene that fails to start gives the table back to this one (tools/run.mjs, with a notice): no reload comes
    setTimeout(back, BACK_AFTER_MS);
    return true;
  }

  function back(): void {
    if (busy === null) return;
    busy = null;
    void load();
  }
  onCurtain((up) => {
    if (!up) back();
  });

  /** «Сделать копию»: of the kit's scene on the table it is the way to set its map up, so its page opens the settings. */
  async function duplicate(): Promise<void> {
    const c = copying;
    if (!c || c.sending) return;
    const title = c.title.trim();
    c.error = title === '' ? t('Дайте сцене название.') : '';
    if (c.error) return paint();
    c.sending = true;
    paint();
    const res = await postScenes('copy', { id: c.from.id, title, table: c.table });
    if (!res.ok) {
      c.sending = false;
      c.error = res.error;
      return paint();
    }
    copying = null;
    done = made(title, res.data);
    await load();
    if (!c.setUp || !state?.canSwitch) return;
    const id = String(res.data.id);
    markFreshScene(id);
    if (!(await go(id))) session.take(FRESH_KEY);
  }
  function startCopy(from: SceneEntry, setUp: boolean): void {
    copying = { from, title: copyTitle(from.title, state?.scenes.map((s) => s.title) ?? []), table: true, setUp, sending: false, error: '' };
    form = null;
    done = '';
    paint();
  }
  async function change(at: 'remove' | 'restore', s: { id: string; title: string }): Promise<void> {
    if (changing) return;
    changing = true;
    paint();
    const res = await postScenes(at, { id: s.id });
    error = '';
    done = '';
    if (res.ok) done = at === 'remove' ? t`Сцена «${s.title}» удалена. Вернуть её можно ниже, под списком.` : typeof res.data.note === 'string' ? t`Сцена «${s.title}» возвращена. ${heard(res.data.note)}` : t`Сцена «${s.title}» снова в списке.`;
    changing = false;
    await load();
    if (!res.ok) error = res.error;
    paint();
  }

  async function toggle(e: SceneEntry): Promise<void> {
    const res = await postScenes('shown', { id: e.id, shown: !e.shown });
    if (res.ok) return load();
    error = res.error;
    paint();
  }

  async function make(then: 'make' | 'go'): Promise<void> {
    const f = form;
    if (!f || f.sending) return;
    const title = f.title.trim();
    f.error = title === '' ? t('Дайте сцене название.') : f.file === null ? t('Выберите картинку карты.') : '';
    if (f.error || f.file === null) return paint();
    f.sending = then;
    done = '';
    paint();
    const refuse = (why: string): void => {
      f.sending = null;
      f.error = why;
      paint();
    };
    if (f.sent === null) {
      const up = await uploadMap(table, f.file);
      if (!up.ok) return refuse(up.error);
      f.sent = up.map;
    }
    const { id: asset, small, note } = f.sent;
    const res = await postScenes('new', { title, asset, ...(small ? { small } : {}), ...(f.map ? { map: { width: f.map.width, walls: f.map.walls } } : {}) });
    if (!res.ok) return refuse(res.error);
    const id = String(res.data.id);
    form = null;
    done = `${made(title, res.data)}${note ? ` ${note}` : ''}`;
    await load();
    if (then === 'make') return;
    session.put(FRESH_KEY, id);
    if (!(await go(id))) session.take(FRESH_KEY);
  }

  function edit(): void {
    if (editing || !o.editor) return;
    editing = true;
    form = null;
    paint();
    o.editor.open(editorHost, () => {
      editing = false;
      render(nothing, editorHost);
      paint();
    });
  }

  /** A picture, or a map file with its picture, size, walls and doors (uvtt.ts). */
  async function take(f: NonNullable<typeof form>, file: PictureSource): Promise<void> {
    Object.assign(f, { file: null, map: null, sent: null, error: '' });
    if ('url' in file || !isVtt(file.name)) f.file = file;
    else {
      const name = file.name.replace(/\.\w+$/, '');
      const read = await openVtt(file, CELL);
      const picture = read.ok && read.value.picture ? vttPicture(read.value.picture, name) : null;
      if (!read.ok) f.error = read.error;
      else if (picture === null) f.error = t('В файле нет картинки. Выгрузите карту вместе с ней.');
      else {
        f.file = picture;
        f.map = { width: Math.round(read.value.cells[0] * CELL * 1000) / 1000, walls: read.value.walls, said: vttSummary(read.value) };
        f.title ||= name.slice(0, LIMITS.title);
      }
    }
    paint();
  }

  function formBlock(f: NonNullable<typeof form>): Tpl {
    const off = f.sending !== null;
    return html`<form class="gm-item" aria-label=${t('Новая сцена')} @submit=${(e: Event) => {
      e.preventDefault();
      void make(state?.canSwitch ? 'go' : 'make');
    }} @keydown=${(e: KeyboardEvent) => {
      if (e.key !== 'Escape' || off) return;
      e.stopPropagation();
      form = null;
      paint();
    }}>
      <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" maxlength=${LIMITS.title} placeholder=${t('Например: Таверна у моста')} .value=${f.title} ?disabled=${off}
        @input=${(e: Event) => { f.title = (e.currentTarget as HTMLInputElement).value; }}
        ${ref((el) => {
          if (!el || !f.focus) return;
          f.focus = false;
          queueMicrotask(() => (el as HTMLInputElement).focus());
        })}></label>
      <div class="gm-field"><span>${t('Картинка карты')}</span>
        <div class="gm-scenes-line">${pictureButtons(table, t('Выбрать файл…'), off, (file) => void take(f, file), true, VTT_FILES)}<span>${f.file ? f.file.name : t('png, jpg, webp или карта Dungeondraft (.dd2vtt)')}</span></div></div>
      ${f.map ? html`<p class="gm-note" role="status">${f.map.said}</p>` : nothing}
      <p class="gm-note">${t`Для картинки больше ${LIMITS.imageSide.gm} точек по длинной стороне сделаю уменьшенную копию: её получат игроки, исходная останется у вас. Размер клетки и сетку настроите на самой карте.`}</p>
      ${f.error ? html`<p class="gm-play-error" role="alert">${f.error}</p>` : nothing}
      <div class="gm-scenes-line">
        ${state?.canSwitch ? html`<button class="btn primary" type="button" ?disabled=${off} @click=${() => void make('go')}>${f.sending === 'go' ? t('Загружаю…') : t('Создать и перейти')}</button>` : nothing}
        <button class="btn" type="button" ?disabled=${off} @click=${() => void make('make')}>${f.sending === 'make' ? t('Загружаю…') : t('Создать')}</button>
        <button class="btn" type="button" ?disabled=${off} @click=${() => { form = null; paint(); }}>${t('Отмена')}</button>
      </div>
    </form>`;
  }

  function copyBlock(c: NonNullable<typeof copying>): Tpl {
    const close = (): void => { copying = null; paint(); };
    return html`<form class="gm-item" aria-label=${t('Копия сцены')} @submit=${(e: Event) => {
      e.preventDefault();
      void duplicate();
    }} @keydown=${(e: KeyboardEvent) => {
      if (e.key !== 'Escape' || c.sending) return;
      e.stopPropagation();
      close();
    }}>
      ${c.setUp ? html`<p class="gm-note">${t`«${c.from.title}» — сцена-пример, она обновляется вместе со столом. Настройте свою копию: пример останется как был.`}</p>` : nothing}
      <label class="gm-field"><span>${t('Название копии')}</span><input class="inp" type="text" maxlength=${LIMITS.title} .value=${c.title} ?disabled=${c.sending}
        @input=${(e: Event) => { c.title = (e.currentTarget as HTMLInputElement).value; }}></label>
      <label class="gm-check"><input type="checkbox" .checked=${c.table} ?disabled=${c.sending} @change=${(e: Event) => { c.table = (e.target as HTMLInputElement).checked; }}>${t('Вместе с фигурками, вещами и туманом')}</label>
      ${c.error ? html`<p class="gm-play-error" role="alert">${c.error}</p>` : nothing}
      <div class="gm-scenes-line">
        <button class="btn primary" type="button" ?disabled=${c.sending} @click=${() => void duplicate()}>${c.sending ? t('Копирую…') : c.setUp && state?.canSwitch ? t('Скопировать и настроить') : t('Скопировать')}</button>
        <button class="btn" type="button" ?disabled=${c.sending} @click=${close}>${t('Отмена')}</button>
      </div>
    </form>`;
  }

  /** The first steps, on a fresh copy only. */
  function welcomeBlock(): Tpl {
    return html`<section class="gm-item gm-welcome" aria-label=${t('С чего начать')}>
      <h3 class="gm-block-title">${t('С чего начать')}</h3>
      <p class="gm-note">${t('На столе сцена-пример, в ней можно трогать всё. Для своей игры нужны три вещи:')}</p>
      <ol>
        <li><b>${t('Карта.')}</b> ${t('Кнопка «Новая сцена из картинки» ниже: подойдёт план, рисунок или фото.')}</li>
        <li><b>${t('Персонажи.')}</b> ${t('По одному на игрока: «Поставить из персонажей», затем «+ Персонаж».')}
          <button class="btn" type="button" @click=${() => shell.show('tokens')}>${t('Открыть «Фигурки»')}</button></li>
        <li><b>${t('Игроки.')}</b> ${t('Там ссылка на стол и всё, что игрокам можно.')}
          <button class="btn" type="button" @click=${() => shell.show('players')}>${t('Открыть «Игроки»')}</button></li>
      </ol>
      ${kits.any() ? html`<p class="gm-note"><b>${t('Способности и вещи.')}</b> ${t('Выберите набор, с которым начнёте. Позже наборы есть в «Способностях».')}</p>
        ${kits.template()}` : nothing}
      <div><button class="btn" type="button" @click=${() => {
        welcomed.set();
        welcome = false;
        paint();
      }}>${t('Понятно')}</button></div>
    </section>`;
  }

  function paint(): void {
    list.hidden = editing;
    if (editing) return;
    const shown = state?.scenes.filter((s) => showAll || s.shown || s.id === state?.current) ?? [];
    const alone = state !== null && state.scenes.every((s) => s.id === state?.current);
    render(html`${welcome ? welcomeBlock() : nothing}<section class="gm-item gm-scenes" aria-label=${t('Сцены')}>
      ${form ? formBlock(form) : html`<div><button class="btn" type="button" @click=${() => {
        copying = null;
        form = { title: '', file: null, map: null, sent: null, sending: null, error: '', focus: true };
        done = '';
        paint();
      }}>${t('Новая сцена из картинки')}</button></div>`}
      ${done ? html`<p class="gm-note" role="status">${done}</p>` : nothing}
      ${state && !state.canSwitch ? html`<p class="gm-play-error" role="alert">${t('Сервер запущен без переключения сцен. Запускайте его через start.cmd или tools/run.mjs.')}</p>` : nothing}
      ${copying ? copyBlock(copying) : nothing}
      ${state?.canSwitch ? html`<label class="gm-check" title=${t('Фигурки персонажей игроков, которые стоят на этой сцене, встанут у входа новой. Кто там уже стоит, останется на месте.')}><input type="checkbox" .checked=${party} ?disabled=${busy !== null} @change=${(e: Event) => {
        party = (e.target as HTMLInputElement).checked;
        withParty.set(party);
      }}>${t('С отрядом')}</label>` : nothing}
      <ul class=${showAll ? 'gm-scenes-list gm-scenes-all' : 'gm-scenes-list'}>
        ${shown.map((s) => {
          const on = s.id === state?.current;
          return html`<li data-scene=${s.id}>
            <b>${s.title}</b>
            ${on ? html`<span class="sh-chip" role="status">${t('На столе')}</span>` : nothing}
            ${on && o.editor && s.kind === '2d' ? html`<button class="btn" type="button" ?disabled=${busy !== null} @click=${() => (s.kit ? startCopy(s, true) : edit())}>${t('Настроить карту')}</button>` : nothing}
            ${on ? html`<button class="btn" type="button" aria-expanded=${String(layouts.shown)} @click=${layouts.toggle}>${t('Прежняя расстановка')}</button>` : nothing}
            ${on ? nothing : html`<button class="btn primary" type="button" ?disabled=${busy !== null || !state?.canSwitch} @click=${() => void go(s.id)}>${busy === s.id ? t('Переход…') : t('Перейти')}</button>`}
            ${showAll ? html`<button class="btn" type="button" title=${s.shown ? t('Убрать из списка') : t('Вернуть в список')} @click=${() => void toggle(s)}>${s.shown ? t('Скрыть') : t('Показать')}</button>
              ${s.kind === '2d' ? html`<button class="btn" type="button" @click=${() => startCopy(s, false)}>${t('Копия')}</button>` : nothing}
              ${s.kind === '2d' && !on && !s.kit ? html`<button class="btn gm-danger" type="button" ?disabled=${busy !== null || changing} @click=${() => void change('remove', s)}>${t('Удалить')}</button>` : nothing}` : nothing}
          </li>`;
        })}
      </ul>
      ${layouts.template()}
      ${showAll && state?.removed?.length ? html`<h3 class="gm-block-title">${t('Удалённые')}</h3>
        <ul class="gm-scenes-list">${state.removed.map((s) => html`<li><b>${s.title}</b><button class="btn" type="button" ?disabled=${changing} @click=${() => void change('restore', s)}>${t('Вернуть')}</button></li>`)}</ul>` : nothing}
      ${alone && !state?.removed?.length ? html`<p class="gm-empty">${t('Других сцен пока нет. Сделайте новую из картинки карты: подойдёт любой план, рисунок или фото.')}</p>`
        : html`<label class="gm-check"><input type="checkbox" .checked=${showAll} @change=${(e: Event) => { showAll = (e.target as HTMLInputElement).checked; paint(); }}>${t('Настроить список (все сцены)')}</label>`}
      <p class="gm-note">${t('При переходе страницы у всех перезагрузятся сами. Фигурки, объекты и раунд у каждой сцены свои и сохраняются сами.')}</p>
      ${busy ? html`<p class="gm-note" role="status">${t('Сохраняю и перехожу на другую сцену…')}</p>` : nothing}
      ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
    </section>`, list);
  }

  tab.onShow(() => void load());
  paint();
  void load();
  return { edit };
}
