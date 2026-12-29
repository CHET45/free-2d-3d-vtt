// The console's section «Сцены»: the scenes of the campaign, the one on the table now, a button that moves the whole
// table (every page) to another one, and a new 2D scene out of a picture. The server restarts on the chosen scene under
// tools/run.mjs; the pages follow it by themselves (engine/net/scene-follow.ts). On a 2D page the settings of the map on
// the table open here (`editor`, engine2d/gm/map-editor.ts) in place of the list, on the page of a level those of the level
// (level-editor.ts).
import './scenes-tab.css';
import { layoutsBlock } from './layouts.ts';
import { html, nothing, render } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { LIMITS } from '../../shared/limits.ts';
import type { MapWall } from '../../shared/map2d.ts';
import type { Table } from '../table/table.ts';
import type { Tpl } from '../table/ui/view.ts';
import { finds, SEARCH_FROM } from '../table/state/find.ts';
import type { GmShell } from './console.ts';
import { levelUpload } from './level-upload.ts';
import { pictureButtons, uploadMap, type MapUpload, type PictureSource } from './picture-file.ts';
import { isVtt, openVtt, VTT_FILES, vttPicture, vttSummary } from './uvtt.ts';
import { heard, t } from '../../shared/i18n.ts';
import { starter } from '../../shared/starter.ts';
import { said } from './said.ts';
import { kitsBlock } from './table/kits.ts';
import type { SceneGoing } from '../../shared/protocol.ts';
import { onCurtain } from '../net/scene-curtain.ts';
import { sceneGoingView } from './scene-going.ts';
import { sceneNotes } from './scene-note.ts';
import { reorderHandle, moveBy } from '../table/ui/reorder.ts';

/** `kit`: comes with the table and is replaced with it, so the GM works on a copy. */
export interface SceneEntry { id: string; title: string; shown: boolean; kind: '2d' | '3d' | 'level' | null; kit?: boolean; /** The GM's own words about it. */ note?: string }
export interface ScenesState { current: string; /** Which campaign it is: another one may answer at the same address. */ table?: string; canSwitch: boolean; scenes: SceneEntry[]; removed?: Array<{ id: string; title: string }>; going?: SceneGoing | null; /** The file of the list could not be read: what became of it, in the server's words. */ unread?: string }

/** The settings of the 2D map, or of the level, on the table. */
export interface SceneEditor {
  /** Shows them in `host` until `close` is called; the draft lives as long. `fresh`: the scene has just been made, and they open by themselves. */
  open(host: HTMLElement, close: () => void, fresh?: boolean): void;
  /** The section they stand in came on the screen, or left it with the console or for another section. */
  seen?(on: boolean): void;
}

export interface ScenesTab {
  /** «Настроить карту» or «Настроить уровень» of the scene on the table, as its button opens it; `fresh`: of a scene just made. */
  edit(fresh?: boolean): void;
  /** The keys go to that button once the list is there: its settings were saved, and the page started anew. */
  back(): void;
}

/** The cell of a new scene, metres: five feet (`NEW_MAP` of server/scenes.ts). */
const CELL = 1.5;
/** A page still here this long after a switch was accepted is on a table that went back: the list is asked again. */
const BACK_AFTER_MS = 20_000;
/** «С отрядом» as this browser left it: '0' when it is off. */
const PARTY_KEY = 'dnd3d-switch-party';
/** The scene just made, whose map its page offers to set up at once: the id, for this tab of the browser. */
const FRESH_KEY = 'dnd3d-scene-fresh';
const SET_UP_KEY = 'dnd3d-scene-set-up';

/** «Понятно» of the first steps was pressed in this browser. */
const WELCOME_KEY = 'dnd3d-welcome-done';

/** The first steps were shown in this browser: they stay past the first scene of its own, up to «Понятно». */
const BEGUN_KEY = 'dnd3d-welcome-begun';

const kept = {
  get(key: string): string | null | undefined {
    try {
      return localStorage.getItem(key);
    } catch {
      return undefined;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // asked again next time
    }
  },
};
const welcomed = (): boolean => kept.get(WELCOME_KEY) !== null;

export const withParty = {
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

/** The page the GM saved the settings of the scene on, before it started anew. Asked once. */
export const isSetUp = (id: string): boolean => session.take(SET_UP_KEY) === id;
/** The next page comes back to the button the settings were opened with. */
export const markSetUp = (id: string): void => session.put(SET_UP_KEY, id);

export type ScenesAnswer = { ok: true; data: Record<string, unknown> } | { ok: false; error: string; /** The map as the server has it, when that is what the refusal is about. */ rev?: string; status?: number; /** The note as the server has it, the same way. */ note?: string; /** The one file that is not written: the table goes all the same when asked again with `anyway`. */ stuck?: string };

/** A POST to `/gm/api/scenes/<at>`; the error is Russian, ready to show. */
export async function postScenes(at: string, body: object): Promise<ScenesAnswer> {
  let res: Response;
  try {
    res = await fetch(`/gm/api/scenes/${at}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    return { ok: false, error: t('Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.') };
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return res.ok ? { ok: true, data } : { ok: false, error: said(typeof data.error === 'string' ? data.error : undefined, res.status), status: res.status, ...(typeof data.rev === 'string' ? { rev: data.rev } : {}), ...(typeof data.note === 'string' ? { note: data.note } : {}), ...(typeof data.stuck === 'string' ? { stuck: data.stuck } : {}) };
}

/** `note`: the scene is there, but something about it is left for the GM. */
const made = (title: string, data: Record<string, unknown>): string =>
  t`Сцена «${title}» создана.${typeof data.note === 'string' ? ` ${heard(data.note)}` : ''}`;

/** A scene the console makes, copies and removes: a folder of files, with no code of its own. */
const ofFiles = (s: SceneEntry): boolean => s.kind === '2d' || s.kind === 'level';

export function mountScenesTab(shell: GmShell, table: Pick<Table, 'upload' | 'slots' | 'store'>, o: { editor?: SceneEditor; /** Opens the console on this section: a fresh copy of the table greets its GM here. */ greet?: () => void; /** Which campaign it is and whether the first steps greet its GM: told once the list is there. */ known?: (campaign: string, greeted: boolean) => void; /** In «Сцена»: where the note to the scene on the table stands. */ note?: HTMLElement } = {}): ScenesTab {
  const tab = shell.addTab({ id: 'scenes', label: t('Сцены'), title: t('Сцены кампании, новая сцена и настройка карты') });
  table.slots.dropHint = t('Файл, брошенный сюда, стол не берёт. Одну картинку (png, jpg, webp) или карту .dd2vtt бросьте на саму карту, остальное — на кнопку, которая просит файл');
  table.slots.newMap = (file) => {
    if (editing || form?.sending) return false;
    openForm();
    void take(form!, file);
    return true;
  };
  const list = document.createElement('div');
  const editorHost = document.createElement('div');
  tab.body.append(list, editorHost);
  tab.onShow(() => o.editor?.seen?.(true));
  tab.onHide(() => o.editor?.seen?.(false));
  let state: ScenesState | null = null;
  let busy: string | null = null;
  let error = '';
  /** Where the table did not go because of one file that is not written: «Перейти всё равно» stands under the refusal. */
  let heldTo: string | null = null;
  let done = '';
  let showAll = false;
  let find = '';
  let welcome = false;
  /** The kits of the first steps: while nobody has played, one may take the place of the starter set. */
  const kits = kitsBlock(() => paint());
  let editing = false;
  /** A scene is being removed or brought back: a second click would be about one already gone. */
  let changing = false;
  /** What was opened has closed: the button that opened it, by the name `opener` gave it, is under the keys again. */
  let closed: string | null = null;
  const opener = (name: string) => ref((el) => {
    if (!el || closed !== name) return;
    closed = null;
    queueMicrotask(() => (el as HTMLElement).focus());
  });
  let party = withParty.get();
  let copying: { from: SceneEntry; title: string; table: boolean; setUp: boolean; sending: boolean; error: string } | null = null;
  const notes = sceneNotes({
    paint: () => paint(),
    async save(id, text, was) {
      const res = await postScenes('note', { id, text, was });
      return res.ok ? { ok: true } : { ok: false, error: res.error, ...(res.status === 409 && res.note !== undefined ? { note: res.note } : {}) };
    },
    saved(id, text) {
      const s = state?.scenes.find((x) => x.id === id);
      if (s) s.note = text;
    },
  });
  /** The order to send: one request at a time, so the last one is the last to arrive. */
  let ordered: string[] | null = null;
  let ordering = false;
  /** The order as the server has it: another window may have changed it since. */
  let confirmed: string[] = [];
  /** The scene just moved by «↑» or «↓»: the same button of it is under the keys again. */
  let stepped: { id: string; by: -1 | 1 } | null = null;
  const layouts = layoutsBlock(() => paint());
  /** The change of scene under way, whichever page of the GM asked for it. */
  const going = sceneGoingView({
    paint: () => paint(),
    async stay() {
      const res = await postScenes('stay', {});
      return res.ok ? null : res.error;
    },
  });
  table.store.wire.on('scene:going', going.set);
  /** The form of a new scene; null while it is closed. `sent`: the picture once the server has it. */
  let form: { title: string; file: PictureSource | null; /** The size and the walls out of a map file, and what to say of it. */ map: { width: number; walls: MapWall[]; said: string } | null; sent: MapUpload | null; sending: 'make' | 'go' | null; error: string; focus: boolean } | null = null;

  async function load(): Promise<void> {
    try {
      const res = await fetch('/gm/api/scenes', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const first = state === null;
      state = starter.fill((await res.json()) as ScenesState);
      error = '';
      // nothing but the examples yet: the GM has just installed the table
      const fresh = state.scenes.length > 0 && state.scenes.every((s) => s.kit);
      const at = state.table ?? '';
      welcome = (fresh || kept.get(BEGUN_KEY) === at) && !welcomed();
      if (welcome) {
        kept.set(BEGUN_KEY, at);
        void kits.load();
        // after «Сохранить»: to the card with its marks, not past it to the button in the list
        if (closed === 'edit') closed = 'steps';
      }
      if (welcome && fresh && first) o.greet?.();
      if (first) o.known?.(at, welcome);
      going.set(state.going ?? null);
    } catch {
      error = t('Не удалось получить список сцен.');
    }
    paint();
  }

  async function go(id: string, anyway = false): Promise<boolean> {
    if (busy || !state || id === state.current) return false;
    busy = id;
    error = '';
    heldTo = null;
    paint();
    // the page reloads itself once the server serves the other scene (scene-follow)
    const res = await postScenes('switch', { to: id, party, ...(anyway ? { anyway } : {}) });
    if (!res.ok) {
      error = res.error;
      if (res.stuck !== undefined) heldTo = id;
      busy = null;
      paint();
      return false;
    }
    if (res.data.stayed === true) {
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
    closed = copyOf(c);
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

  async function reorder(ids: string[]): Promise<void> {
    if (!state) return;
    const at = new Map(ids.map((id, i) => [id, i]));
    if (!ordering) confirmed = state.scenes.map((s) => s.id);
    state.scenes.sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length));
    ordered = ids;
    error = '';
    paint();
    if (ordering) return;
    ordering = true;
    while (ordered !== null) {
      const next = ordered;
      ordered = null;
      const res = await postScenes('order', { ids: next, was: confirmed });
      if (res.ok) confirmed = next;
      if (res.ok || ordered !== null) continue;
      await load();
      error = res.error;
      paint();
    }
    ordering = false;
  }
  function step(id: string, by: -1 | 1): void {
    stepped = { id, by };
    void reorder(moveBy(state?.scenes.map((s) => s.id) ?? [], id, by));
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
    closeForm();
    await finish(`${made(title, res.data)}${note ? ` ${note}` : ''}`, res.data.id, then === 'go');
  }

  /** A new scene is there; `move`: the table goes to it, and its page opens the settings. */
  async function finish(said: string, id: unknown, move: boolean): Promise<void> {
    done = said;
    await load();
    if (!move) return;
    markFreshScene(String(id));
    if (!(await go(String(id)))) session.take(FRESH_KEY);
  }
  const levels = levelUpload({
    paint: () => paint(),
    canSwitch: () => state?.canSwitch === true,
    made: (title, data, move) => void finish(made(title, data), data.id, move),
    changed: () => void load(),
  });

  function edit(fresh = false): void {
    if (editing || !o.editor) return;
    editing = true;
    form = null;
    paint();
    o.editor.open(editorHost, () => {
      editing = false;
      closed = 'edit';
      render(nothing, editorHost);
      paint();
    }, fresh);
    // the page stood where the list was read
    editorHost.closest('.gm-pages')?.scrollTo(0, 0);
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

  function openForm(): void {
    copying = null;
    form = { title: '', file: null, map: null, sent: null, sending: null, error: '', focus: true };
    done = '';
    paint();
  }
  function closeForm(): void {
    form = null;
    closed = 'new';
  }
  const copyOf = (c: NonNullable<typeof copying>): string => (c.setUp ? 'edit' : `copy ${c.from.id}`);

  function formBlock(f: NonNullable<typeof form>): Tpl {
    const off = f.sending !== null;
    return html`<form class="gm-item" aria-label=${t('Новая сцена')} @submit=${(e: Event) => {
      e.preventDefault();
      void make(state?.canSwitch ? 'go' : 'make');
    }} @keydown=${(e: KeyboardEvent) => {
      if (e.key !== 'Escape' || off) return;
      e.stopPropagation();
      closeForm();
      paint();
    }}>
      <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" maxlength=${LIMITS.title} placeholder=${t('Например: Таверна у моста')} .value=${f.title} ?disabled=${off}
        @input=${(e: Event) => { f.title = (e.currentTarget as HTMLInputElement).value; }}
        ${ref((el) => {
          if (!el || !f.focus) return;
          f.focus = false;
          queueMicrotask(() => {
            (el as HTMLInputElement).focus();
            // under the first steps the form opens at the bottom edge: the picture and the buttons would be out of sight
            (el as HTMLInputElement).closest('form')?.scrollIntoView?.({ block: 'nearest' });
          });
        })}></label>
      <div class="gm-field"><span>${t('Картинка карты')}</span>
        <div class="gm-scenes-line">${pictureButtons(table, t('Выбрать файл…'), off, (file) => void take(f, file), true, VTT_FILES)}<span>${f.file ? f.file.name : t('png, jpg, webp или карта Dungeondraft (.dd2vtt)')}</span></div></div>
      ${f.map ? html`<p class="gm-note" role="status">${f.map.said}</p>` : nothing}
      <p class="gm-note">${t`Для картинки больше ${LIMITS.imageSide.gm} точек по длинной стороне сделаю уменьшенную копию: её получат игроки, исходная останется у вас. Размер клетки и сетку настроите на самой карте.`}</p>
      ${f.error ? html`<p class="gm-play-error" role="alert">${f.error}</p>` : nothing}
      <div class="gm-scenes-line">
        ${state?.canSwitch ? html`<button class="btn primary" type="button" ?disabled=${off} @click=${() => void make('go')}>${f.sending === 'go' ? t('Загружаю…') : t('Создать и перейти')}</button>` : nothing}
        <button class="btn" type="button" ?disabled=${off} @click=${() => void make('make')}>${f.sending === 'make' ? t('Загружаю…') : t('Создать')}</button>
        <button class="btn" type="button" ?disabled=${off} @click=${() => { closeForm(); paint(); }}>${t('Отмена')}</button>
      </div>
    </form>`;
  }

  function copyBlock(c: NonNullable<typeof copying>): Tpl {
    const close = (): void => { closed = copyOf(c); copying = null; paint(); };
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

  /** «Фигурки» with «Готовые герои» in sight: the step names them, and the block may stand under a long list. */
  const toHeroes = (): void => {
    shell.show('tokens');
    requestAnimationFrame(() => document.querySelector('.gm-heroes')?.scrollIntoView?.({ block: 'start' }));
  };
  /** The first steps: of a GM who began on a fresh copy, with a mark at those he has made. */
  function welcomeBlock(): Tpl {
    const own = state?.scenes.some((s) => !s.kit) === true;
    const people = table.store.chars().filter((c) => c.kind === 'pc');
    const steps = [own, people.length > 0, table.store.roster().length > 0 || people.some((c) => c.owner !== null)];
    const mark = (i: number): Tpl | typeof nothing => (steps[i] ? html`<span class="gm-step-done">✓ ${t('Готово')}</span>` : nothing);
    return html`<section class="gm-item gm-welcome" aria-label=${t('С чего начать')} tabindex="-1" ${opener('steps')}>
      <h3 class="gm-block-title">${t('С чего начать')}</h3>
      <p class="gm-note">${own ? nothing : html`${t('На столе сцена-пример, в ней можно трогать всё.')} `}${t('Для своей игры нужны три вещи:')}</p>
      <ol>
        <li>${mark(0)}<b>${t('Карта.')}</b> ${t('Подойдёт план, рисунок или фото с видом сверху. Уровень 3D из файла GLB — кнопкой ниже.')}
          <button class="btn" type="button" @click=${openForm}>${t('Сделать сцену')}</button></li>
        <li>${mark(1)}<b>${t('Персонажи.')}</b> ${t('По одному на игрока: «Готовые герои» → «Взять» или свой, «+ Персонаж».')}
          <button class="btn" type="button" @click=${toHeroes}>${t('Открыть «Фигурки»')}</button></li>
        <li>${mark(2)}<b>${t('Игроки.')}</b> ${t('Там ссылка на стол и всё, что игрокам можно.')}
          <button class="btn" type="button" @click=${() => shell.show('players')}>${t('Открыть «Игроки»')}</button></li>
      </ol>
      ${steps.every(Boolean) ? html`<p class="gm-note" role="status">${t('Всё готово к игре. Когда начнётся бой, включите порядок ходов в «Партии». Сохранять ничего не нужно: стол записывает всё сам.')}</p>` : nothing}
      ${kits.any() ? html`<details class="gm-desk gm-welcome-kits"><summary>${t('Набор способностей и вещей')}${kits.now() ? html`: <b>${kits.now()}</b>` : nothing}</summary>
        <p class="gm-note">${t('Выберите набор, с которым начнёте. Позже наборы есть в «Способностях».')}</p>
        ${kits.template()}</details>` : nothing}
      <div><button class="btn" type="button" @click=${() => {
        kept.set(WELCOME_KEY, '1');
        welcome = false;
        paint();
      }}>${t('Понятно')}</button></div>
    </section>`;
  }

  function paintNote(): void {
    const s = state?.scenes.find((x) => x.id === state?.current);
    if (!o.note || !s) return;
    render(html`<section class="gm-item" aria-label=${t('Заметка к сцене')}><h3 class="gm-block-title">${t('Заметка к сцене')}</h3>${notes.view(s, true)}${notes.button(s)}</section>`, o.note);
  }

  /** The keys follow the scene that was moved; at an end of the list they go to the other button. */
  function follow(): void {
    if (stepped === null) return;
    const { id, by } = stepped;
    stepped = null;
    const [up, down] = [...list.querySelectorAll<HTMLButtonElement>('.gm-scene-step')].filter((b) => b.dataset.of === id);
    const [same, other] = by < 0 ? [up, down] : [down, up];
    (same?.disabled ? other : same)?.focus();
  }

  function paint(): void {
    paintNote();
    list.hidden = editing;
    if (editing) return;
    const moving = busy !== null || going.to() !== null;
    const all = state?.scenes ?? [];
    const every = all.map((s) => s.id);
    const long = every.length >= SEARCH_FROM;
    const needle = long ? find.trim() : '';
    const shown = all.filter((s) => (showAll || s.shown || s.id === state?.current) && finds(needle, [s.title, s.note]));
    // among the found ones a step up or down would be over scenes nobody sees
    const steps = showAll && every.length > 1 && needle === '';
    const alone = state !== null && state.scenes.every((s) => s.id === state?.current);
    render(html`${welcome ? welcomeBlock() : nothing}<section class="gm-item gm-scenes" aria-label=${t('Сцены')}>
      ${form ? formBlock(form) : html`<div class="gm-scenes-line">${levels.open ? nothing : html`<button class="btn" type="button" ${opener('new')} @click=${openForm}>${t('Новая сцена из картинки')}</button>`}${levels.template()}</div>`}
      <p class="gm-note gm-on-phone">${t('Готовить сцены удобнее на компьютере или планшете: на телефоне карта мала, а это окно закрывает её целиком.')}</p>
      ${done ? html`<p class="gm-note" role="status">${done}</p>` : nothing}
      ${state && !state.canSwitch ? html`<p class="gm-play-error" role="alert">${t('Сервер запущен без переключения сцен. Запускайте его через start.cmd или tools/run.mjs.')}</p>` : nothing}
      ${copying ? copyBlock(copying) : nothing}
      ${state?.canSwitch ? html`<label class="gm-check" title=${t('Фигурки персонажей игроков, которые стоят на этой сцене, встанут у входа новой. Кто там уже стоит, останется на месте.')}><input type="checkbox" .checked=${party} ?disabled=${moving} @change=${(e: Event) => {
        party = (e.target as HTMLInputElement).checked;
        withParty.set(party);
      }}>${t('С отрядом')}</label>` : nothing}
      ${state?.unread ? html`<p class="gm-play-error" role="status">${heard(state.unread)}</p>` : nothing}
      ${going.view()}
      ${long ? html`<input class="inp gm-scenes-find" type="search" autocomplete="off" placeholder=${t('Найти: название или заметка')} aria-label=${t('Найти сцену')} .value=${find}
        @input=${(e: Event) => { find = (e.currentTarget as HTMLInputElement).value; paint(); }}>` : nothing}
      ${needle !== '' && shown.length === 0 ? html`<p class="gm-empty">${t('Ничего не нашлось.')}${showAll ? nothing : html` ${t('Сцены, которых нет в коротком списке, показывает «Настроить список».')}`}</p>` : nothing}
      <ul class=${showAll ? 'gm-scenes-list gm-scenes-all' : 'gm-scenes-list'}>
        ${shown.map((s) => {
          const on = s.id === state?.current;
          return html`<li data-scene=${s.id} data-id=${s.id} data-reorder-item="scenes">
            ${steps ? reorderHandle({ list: 'scenes', id: s.id, label: s.title, ids: () => state?.scenes.map((x) => x.id) ?? [], commit: (ids) => void reorder(ids) }) : nothing}
            <b>${s.title}</b>
            ${on ? html`<span class="sh-chip" role="status">${t('На столе')}</span>` : nothing}
            ${on && o.editor && ofFiles(s) ? html`<button class="btn" type="button" ?disabled=${moving} ${opener('edit')} @click=${() => (s.kit ? startCopy(s, true) : edit())}>${s.kind === 'level' ? t('Настроить уровень') : t('Настроить карту')}</button>` : nothing}
            ${on ? html`<button class="btn" type="button" aria-expanded=${String(layouts.shown)} @click=${layouts.toggle}>${t('Прежняя расстановка')}</button>` : nothing}
            ${on ? nothing : html`<button class="btn primary" type="button" ?disabled=${moving || !state?.canSwitch} @click=${() => void go(s.id)}>${(going.to() ?? busy) === s.id ? t('Переход…') : t('Перейти')}</button>`}
            ${steps ? html`<button class="btn gm-scene-step" type="button" data-of=${s.id} title=${t('Выше')} aria-label=${t`Выше: ${s.title}`} ?disabled=${s.id === every[0]} @click=${() => step(s.id, -1)}>↑</button>
              <button class="btn gm-scene-step" type="button" data-of=${s.id} title=${t('Ниже')} aria-label=${t`Ниже: ${s.title}`} ?disabled=${s.id === every.at(-1)} @click=${() => step(s.id, 1)}>↓</button>` : nothing}
            ${showAll ? html`${notes.button(s)}<button class="btn" type="button" title=${s.shown ? t('Убрать из списка') : t('Вернуть в список')} @click=${() => void toggle(s)}>${s.shown ? t('Скрыть') : t('Показать')}</button>
              ${ofFiles(s) ? html`<button class="btn" type="button" ${opener(`copy ${s.id}`)} @click=${() => startCopy(s, false)}>${t('Копия')}</button>` : nothing}
              ${ofFiles(s) && !on && !s.kit ? html`<button class="btn gm-danger" type="button" ?disabled=${moving || changing} @click=${() => void change('remove', s)}>${t('Удалить')}</button>` : nothing}` : nothing}
            ${notes.view(s)}
          </li>${on && layouts.shown ? html`<li class="gm-scene-past">${layouts.template()}</li>` : nothing}`;
        })}
      </ul>
      ${showAll && state?.removed?.length ? html`<h3 class="gm-block-title">${t('Удалённые')}</h3>
        <ul class="gm-scenes-list">${state.removed.map((s) => html`<li><b>${s.title}</b><button class="btn" type="button" ?disabled=${changing} @click=${() => void change('restore', s)}>${t('Вернуть')}</button></li>`)}</ul>` : nothing}
      ${alone && !state?.removed?.length ? html`<p class="gm-empty">${t('Других сцен пока нет. Сделайте новую из картинки карты: подойдёт любой план, рисунок или фото.')}</p>`
        : html`<label class="gm-check"><input type="checkbox" .checked=${showAll} @change=${(e: Event) => { showAll = (e.target as HTMLInputElement).checked; paint(); }}>${t('Настроить список (все сцены)')}</label>`}
      <p class="gm-note">${t('При переходе страницы у всех перезагрузятся сами. Фигурки, объекты и раунд у каждой сцены свои и сохраняются сами.')}</p>
      ${going.to() === null && busy ? html`<p class="gm-note" role="status">${t('Сохраняю и перехожу на другую сцену…')}</p>` : nothing}
      ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
      ${error && heldTo !== null ? html`<button class="btn" type="button" @click=${() => void go(heldTo!, true)}>${t('Перейти всё равно')}</button>` : nothing}
    </section>`, list);
    follow();
  }

  tab.onShow(() => void load());
  // «Понятно» on another page of the GM
  window.addEventListener('storage', (e) => {
    if (e.key !== WELCOME_KEY || !welcome || !welcomed()) return;
    welcome = false;
    paint();
  });
  // the steps are marked as they are made, in the other sections too
  table.store.on(['chars', 'roster'], () => {
    if (welcome) paint();
  });
  paint();
  void load();
  return { edit, back: () => void (closed = 'edit') };
}
