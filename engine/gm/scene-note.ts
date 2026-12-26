// The GM's note to a scene (server/scene-plan.ts), read in the list of «Сцены» and, for the scene on the table, in «Сцена».
// The players' pages never get it. What is typed and not saved yet stays in this tab of the browser: the table may go to
// another scene meanwhile, and every page starts anew then.

import { html, nothing } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { t } from '../../shared/i18n.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { Tpl } from '../table/ui/view.ts';

/** What the server says to a note: `note`: the one it has, when another page of the GM changed it. */
export type NoteAnswer = { ok: true } | { ok: false; error: string; note?: string };
export interface Noted { id: string; title: string; note?: string }

export interface SceneNotes {
  /** The note as it reads, or its text field once pressed; `whole`: all of it, not its first lines. */
  view(s: Noted, whole?: boolean): Tpl | typeof nothing;
  /** «Заметка» for a scene that has none. */
  button(s: Noted): Tpl | typeof nothing;
}

interface Edit { text: string; was: string; sending: boolean; error: string; theirs: string | null; focus: boolean }

const KEY = 'dnd3d-scene-note:';
const drafts = {
  get(id: string): Pick<Edit, 'text' | 'was'> | null {
    try {
      const d = JSON.parse(sessionStorage.getItem(KEY + id) ?? 'null') as Partial<Edit> | null;
      return typeof d?.text === 'string' && typeof d.was === 'string' ? { text: d.text, was: d.was } : null;
    } catch {
      return null;
    }
  },
  put(id: string, e: Edit | null): void {
    try {
      if (e === null || e.text === e.was) sessionStorage.removeItem(KEY + id);
      else sessionStorage.setItem(KEY + id, JSON.stringify({ text: e.text, was: e.was }));
    } catch {
      // it is in the field all the same
    }
  },
};

/** `save` sends it; `saved` once the server has it. */
export function sceneNotes(o: { paint(): void; save(id: string, text: string, was: string): Promise<NoteAnswer>; saved(id: string, text: string): void }): SceneNotes {
  /** By the scene; null: closed, and no draft of it is left. */
  const edits = new Map<string, Edit | null>();
  /** The note just closed: its button is under the keys again. */
  let closed: string | null = null;

  const editOf = (id: string): Edit | null => {
    if (!edits.has(id)) {
      const draft = drafts.get(id);
      edits.set(id, draft && { ...draft, sending: false, error: '', theirs: null, focus: false });
    }
    return edits.get(id)!;
  };
  function open(s: Noted): void {
    edits.set(s.id, { text: s.note ?? '', was: s.note ?? '', sending: false, error: '', theirs: null, focus: true });
    o.paint();
  }
  function close(id: string): void {
    edits.set(id, null);
    drafts.put(id, null);
    closed = id;
    o.paint();
  }
  async function save(id: string, e: Edit): Promise<void> {
    if (e.sending) return;
    e.sending = true;
    e.error = '';
    o.paint();
    const text = e.text.trimEnd();
    const res = await o.save(id, text, e.was);
    e.sending = false;
    if (res.ok) {
      o.saved(id, text);
      return close(id);
    }
    e.error = res.error;
    if (res.note !== undefined) {
      // saved once more, it goes over theirs, which the GM has seen by now
      e.theirs = e.was = res.note;
      drafts.put(id, e);
    }
    o.paint();
  }

  const back = (id: string) => ref((el) => {
    if (!el || closed !== id) return;
    closed = null;
    queueMicrotask(() => (el as HTMLElement).focus());
  });

  const field = (s: Noted, e: Edit): Tpl => html`<form class="gm-note-edit" @submit=${(ev: Event) => {
    ev.preventDefault();
    void save(s.id, e);
  }} @keydown=${(ev: KeyboardEvent) => {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      void save(s.id, e);
    } else if (ev.key === 'Escape' && !e.sending) {
      // the panel stays open; what is typed goes only with «Отмена»
      ev.stopPropagation();
      if (e.text === e.was) close(s.id);
    }
  }}>
    <label class="gm-field"><span>${t`Заметка к сцене «${s.title}»`}</span><textarea class="inp" rows="6" maxlength=${LIMITS.notes} .value=${e.text} ?readonly=${e.sending}
      @input=${(ev: Event) => {
        e.text = (ev.currentTarget as HTMLTextAreaElement).value;
        drafts.put(s.id, e);
      }}
      ${ref((el) => {
        if (!el || !e.focus) return;
        e.focus = false;
        queueMicrotask(() => (el as HTMLElement).focus());
      })}></textarea></label>
    <p class="gm-note">${t('Видите только вы. Заметка лежит в кампании и попадает в «Скачать кампанию».')}</p>
    ${e.error ? html`<p class="gm-play-error" role="alert">${e.error}</p>` : nothing}
    ${e.theirs === null ? nothing : html`<p class="gm-note">${e.theirs ? t('Сейчас там такой текст. «Сохранить» запишет вместо него ваш, «Отмена» оставит этот:') : t('Там её стёрли. «Сохранить» запишет вашу.')}</p>
      ${e.theirs ? html`<div class="gm-scene-note-text" tabindex="0">${e.theirs}</div>` : nothing}`}
    <div class="gm-scenes-line"><button class="btn primary" type="submit" ?disabled=${e.sending}>${e.sending ? t('Сохраняю…') : t('Сохранить')}</button>
      <button class="btn" type="button" ?disabled=${e.sending} @click=${() => {
        if (e.theirs !== null) o.saved(s.id, e.theirs);
        close(s.id);
      }}>${t('Отмена')}</button></div>
  </form>`;

  const press = (s: Noted, label: string): Tpl => html`<button class="btn" type="button" aria-label=${t`Заметка к сцене «${s.title}»`} ${back(s.id)} @click=${() => open(s)}>${label}</button>`;
  return {
    button: (s) => (s.note || editOf(s.id) ? nothing : press(s, t('Заметка'))),
    view(s, whole = false) {
      const e = editOf(s.id);
      if (e) return field(s, e);
      if (!s.note) return nothing;
      return whole ? html`<div class="gm-scene-note"><div class="gm-scene-note-text" tabindex="0">${s.note}</div>${press(s, t('Изменить'))}</div>`
        : html`<button class="gm-scene-note-short" type="button" title=${t('Открыть заметку')} ${back(s.id)} @click=${() => open(s)}><span>${s.note}</span></button>`;
    },
  };
}
