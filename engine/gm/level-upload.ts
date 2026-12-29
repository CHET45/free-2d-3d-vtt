// «Новая сцена из файла GLB» of the section «Сцены»: a level somebody made or downloaded becomes a 3D scene. The file is
// opened in this browser first (engine/level3d/check.ts) and sent only when it opens; what the server guessed of it is
// put right in «Настроить уровень» of the new scene (level-editor.ts).

import { html, nothing } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { decimal, t } from '../../shared/i18n.ts';
import type { LevelFacts } from '../../shared/level-file.ts';
import type { LevelSaid } from '../../shared/level-guess.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { Tpl } from '../table/ui/view.ts';
import { headerName } from '../table/upload.ts';
import { fileButton } from './picture-file.ts';
import { said } from './said.ts';
import { sizeText } from './table/storage.ts';

/** From here on the GM is told that the file is heavy, bytes. */
const HEAVY = 30_000_000;

export interface LevelUploadEnv {
  paint(): void;
  /** Whether the table can move to the new scene at once. */
  canSwitch(): boolean;
  /** The scene is there: the section says so and, with `go`, moves the table to it. */
  made(title: string, data: Record<string, unknown>, go: boolean): void;
  /** A sending was called off: the scene may have been made all the same. */
  changed(): void;
  /** Opens the file as the pages will; throws with the reason in words. */
  check?(name: string, bytes: ArrayBuffer): Promise<LevelFacts>;
}

export interface LevelUpload {
  readonly open: boolean;
  start(): void;
  template(): Tpl;
}

interface Form {
  title: string;
  /** The title the last file gave. */
  named: string;
  file: File | null;
  /** What the check found; null until it ends. */
  facts: LevelFacts | null;
  /** The work that is on: `stop` calls it off. */
  busy: { what: 'check' | 'send'; go: boolean; /** Of the file, 0 to 1. */ sent: number; stop(): void } | null;
  error: string;
  focus: boolean;
}

/** Behind a dynamic import: three.js and its loader come with it, and a flat map's page has none. */
const checkInBrowser = async (name: string, bytes: ArrayBuffer): Promise<LevelFacts> => {
  const { checkLevel } = await import('../level3d/check.ts').catch(() => {
    throw new Error(t('Файл не проверен: нет связи с сервером. Выберите его ещё раз.'));
  });
  return checkLevel(name, bytes);
};

const metres = (x: number): string => decimal(Math.round(x * 10) / 10);

type Sent = { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

/** The file as the body of a POST; one that is stopped never ends. XMLHttpRequest and not fetch: only it tells how much has gone. */
function send(file: File, title: string, found: LevelSaid, progress: (sent: number) => void): { done: Promise<Sent>; stop(): void } {
  const xhr = new XMLHttpRequest();
  const done = new Promise<Sent>((resolve) => {
    xhr.open('POST', '/gm/api/scenes/level');
    xhr.setRequestHeader('X-Scene-Title', headerName(title));
    xhr.setRequestHeader('X-File-Name', headerName(file.name));
    xhr.setRequestHeader('X-Level-Said', encodeURIComponent(JSON.stringify(found)));
    xhr.upload.onprogress = (e) => progress(e.total > 0 ? e.loaded / e.total : 0);
    xhr.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(xhr.responseText) as Record<string, unknown>;
      } catch {
        // the status says it
      }
      if (xhr.status === 200) resolve({ ok: true, data });
      else resolve({ ok: false, error: said(typeof data.error === 'string' ? data.error : undefined, xhr.status) });
    };
    xhr.onerror = () => resolve({ ok: false, error: t('Связь прервалась, файл не загружен. Попробуйте ещё раз.') });
    xhr.send(file);
  });
  return { done, stop: () => xhr.abort() };
}

export function levelUpload(env: LevelUploadEnv): LevelUpload {
  const check = env.check ?? checkInBrowser;
  let form: Form | null = null;
  /** The form has closed: the button that opened it is under the keys again. */
  let back = false;

  async function take(f: Form, file: File): Promise<void> {
    Object.assign(f, { file: null, facts: null, error: '' });
    const whole = file.name.replace(/\.\w+$/, '').replace(/[_\s]+/g, ' ').trim();
    const name = whole.length > LIMITS.title ? `${whole.slice(0, LIMITS.title - 1).trimEnd()}…` : whole;
    // a name of the GM's own stays, one taken from the file before goes with that file
    if (f.title === '' || f.title === f.named) f.title = name;
    f.named = name;
    const most = LIMITS.sceneModel.upload;
    if (file.size > most) f.error = t`Файл больше ${most / 1e6} МБ: сервер такой не принимает. Уменьшите текстуры или разделите уровень на два.`;
    if (f.error) return env.paint();
    let off = false;
    f.busy = { what: 'check', go: false, sent: 0, stop: () => { off = true; } };
    f.file = file;
    env.paint();
    try {
      const bytes = await file.arrayBuffer().catch(() => {
        // on a disk taken out, or changed since it was chosen: the browser says it in its own words
        throw new Error(t('Файл не прочитался. Проверьте, что он на месте, и выберите его ещё раз.'));
      });
      const facts = await check(file.name, bytes);
      if (off) return;
      f.facts = facts;
    } catch (e) {
      if (off) return;
      f.file = null;
      f.error = e instanceof Error ? e.message : String(e);
    }
    f.busy = null;
    env.paint();
  }

  async function make(f: Form, go: boolean): Promise<void> {
    if (f.busy) return;
    const title = f.title.trim();
    f.error = title === '' ? t('Дайте сцене название.') : f.file === null ? t('Выберите файл модели.') : '';
    if (f.error || f.file === null) return env.paint();
    const sending = send(f.file, title, f.facts?.said ?? {}, (sent) => {
      if (f.busy) f.busy.sent = sent;
      env.paint();
    });
    f.busy = { what: 'send', go, sent: 0, stop: () => { sending.stop(); env.changed(); } };
    env.paint();
    const res = await sending.done;
    f.busy = null;
    if (!res.ok) {
      f.error = res.error;
      return env.paint();
    }
    form = null;
    back = true;
    env.made(title, res.data, go);
  }

  /** The first press calls off what is on, the next one closes the form. */
  function cancel(f: Form): void {
    const { busy } = f;
    f.busy = null;
    busy?.stop();
    if (busy?.what === 'check') f.file = null;
    if (!busy) {
      form = null;
      back = true;
    }
    env.paint();
  }

  /** What the table sees in the shapes of the file: what it does of itself, and what it only supposes. */
  const seen = ({ said: found, done }: LevelFacts): string[] => [
    ...(done.sky ? [t('В файле есть купол неба: стол его не покажет, небо у сцены своё.')] : found.sky ? [t('Похоже, в файле есть купол неба. Убрать его можно в «Настроить уровень».')] : []),
    ...(done.tip ? [t('Модель лежит на боку: стол поставит её стоймя.')] : found.tip ? [t('Похоже, модель лежит на боку. Проверьте на сцене.')] : []),
    ...(found.scale ? [t('По высоте стен размер уровня не похож на настоящий: проверьте его на сцене.')] : []),
    ...(done.dry ? [t('Вход стол поставит на суше: иначе он пришёлся бы на воду.')] : []),
    ...(done.sky || done.tip || done.dry ? [t('Вернуть, как было в файле, можно одной кнопкой в «Настроить уровень».')] : []),
  ];

  const state = (f: Form): Tpl | typeof nothing => {
    if (f.busy?.what === 'check') return html`<p class="gm-note" role="status">${t('Открываю файл в этом браузере, чтобы проверить…')}</p>`;
    if (f.busy) {
      const { sent } = f.busy;
      return html`<div class="gm-note" role="status">${sent < 1 ? t`Загружаю на сервер: ${Math.floor(sent * 100)} %` : t('Сервер разбирает файл…')}</div>
        <progress class="gm-level-sent" max="1" value=${sent} aria-hidden="true"></progress>`;
    }
    if (!f.facts) return nothing;
    const { size: [w, d], doors } = f.facts;
    return html`<p class="gm-note" role="status">${t`Файл открывается. Похоже на ${metres(w)} × ${metres(d)} м, дверей по именам частей: ${doors}. Размер, двери и вход поправите на самой сцене.`}</p>
      ${seen(f.facts).map((line) => html`<p class="gm-note">${line}</p>`)}`;
  };

  function template(): Tpl {
    const f = form;
    if (!f) return html`<button class="btn" type="button" @click=${api.start} ${ref((el) => {
      if (!el || !back) return;
      back = false;
      queueMicrotask(() => (el as HTMLElement).focus());
    })}>${t('Новая сцена из файла GLB')}</button>`;
    const off = f.busy !== null;
    return html`<form class="gm-item gm-level-new" aria-label=${t('Новая сцена из файла GLB')} @submit=${(e: Event) => {
      e.preventDefault();
      void make(f, env.canSwitch());
    }} @keydown=${(e: KeyboardEvent) => {
      if (e.key !== 'Escape' || off) return;
      e.stopPropagation();
      cancel(f);
    }}>
      <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" maxlength=${LIMITS.title} placeholder=${t('Например: Старая мельница')} .value=${f.title} ?disabled=${f.busy?.what === 'send'}
        @input=${(e: Event) => { f.title = (e.currentTarget as HTMLInputElement).value; }}
        ${ref((el) => {
          if (!el || !f.focus) return;
          f.focus = false;
          queueMicrotask(() => {
            (el as HTMLInputElement).focus();
            // under the first steps the form opens at the bottom edge: its buttons would be out of sight
            (el as HTMLInputElement).closest('form')?.scrollIntoView?.({ block: 'nearest' });
          });
        })}></label>
      <div class="gm-field"><span>${t('Файл уровня')}</span>
        <div class="gm-scenes-line">${fileButton(t('Выбрать файл…'), off, '.glb,model/gltf-binary', (file) => void take(f, file))}<span class="gm-level-file">${f.file ? `${f.file.name}, ${sizeText(f.file.size)}` : t`.glb до ${LIMITS.sceneModel.upload / 1e6} МБ: из Blender, со Sketchfab или из другой программы`}</span></div></div>
      ${state(f)}
      ${f.file && f.file.size >= HEAVY ? html`<p class="gm-map-warn" role="status">${t`Файл большой: ${Math.round(f.file.size / 1e6)} МБ скачает каждый игрок. На телефоне и по медленной связи это минуты, а старому телефону может не хватить памяти. Уменьшите текстуры, если можете.`}</p>` : nothing}
      ${f.error ? html`<p class="gm-play-error" role="alert">${f.error}</p>` : nothing}
      <div class="gm-scenes-line">
        ${env.canSwitch() ? html`<button class="btn primary" type="button" ?disabled=${off} @click=${() => void make(f, true)}>${f.busy?.what === 'send' && f.busy.go ? t('Загружаю…') : t('Создать и перейти')}</button>` : nothing}
        <button class="btn" type="button" ?disabled=${off} @click=${() => void make(f, false)}>${f.busy?.what === 'send' && !f.busy.go ? t('Загружаю…') : t('Создать')}</button>
        <button class="btn" type="button" @click=${() => cancel(f)}>${off ? t('Остановить') : t('Отмена')}</button>
      </div>
      <p class="gm-note">${t('Каждый файл становится новой сценой: переделали уровень и выгрузили его снова — получится ещё одна, прежняя останется как была.')}</p>
      <p class="gm-note">${t('Браузер каждого игрока скачивает весь уровень, и закрытые комнаты тоже: на экране их прячет туман войны, но кто разберёт файл, тот их найдёт. Имена частей и подписи автора игрокам не уходят.')}</p>
    </form>`;
  }

  const api: LevelUpload = {
    get open() {
      return form !== null;
    },
    start() {
      form = { title: '', named: '', file: null, facts: null, busy: null, error: '', focus: true };
      env.paint();
    },
    template,
  };
  return api;
}
