// The GM's tab «Объекты»: the head row (undo, redo, «Преграды», the scene menu with the reset),
// the sections «На сцене» and «Библиотека»; and what the tab wires on the page: the block in the object card, the
// keys of the selected object, the undo chords, the drag and the contact notices.

import './objects-gm.css';
import { html, nothing, render } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import type { AssetMeta, Id, ObjectBody, Traits } from '../../../shared/model.ts';
import { freshState, mechTraits } from '../../../shared/objects/mech.ts';
import { copyTraits } from '../../../shared/objects/traits/index.ts';
import { hpTrait } from '../../../shared/objects/traits/read.ts';
import { adoptedTraits } from './traits/jjk/index.ts';
import type { ObjectInit, ObjectOp } from '../../../shared/protocol.ts';
import type { ScenePiece } from '../../scene-pieces.ts';
import type { ObjectsLayer } from '../../table/objects/types.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { mountView } from '../../table/ui/view.ts';
import type { Tpl } from '../../table/ui/view.ts';
import type { GmData } from '../define.ts';
import type { GmShell } from '../console.ts';
import { debrisOn, setDebris } from './break.ts';
import {
  createObjectsCtx, LIFT, menuKeys, nudge, objectBlock, refusalText, removeObject, SCALE, send, subjectOf, toggleHidden, turnStep,
} from './card-gm.ts';
import { objectHints } from './card-gm.ts';
import { mountRecentCasts } from './casts.ts';
import { mountLibrarySection } from './library.ts';
import { startMoving } from './move.ts';
import { placeObject } from './place.ts';
import { itemCards } from './traits/index.ts';
import { startNotices } from './notices.ts';
import { mountSceneSection, sceneRows } from './rows.ts';
import { heard, t } from '../../../shared/i18n.ts';

/** The guard list: none of these may occur under engine/table/, engine/net/, engine/fx/ or shared/. */
export const GM_OBJECT_PHRASES = [
  'Заметки ведущего', 'Прочность объекта', 'Ломается на нуле хитов', 'Нечего отменять', 'Вернуть сцену как в файле', // lang: as is
  'Последние приёмы', 'Оставить зону', 'Убрано со сцены', 'Нет в файле сцены', 'стоит на скрытом объекте', // lang: as is
  'прошла сквозь', 'Быстрый объект', 'В библиотеку', // lang: as is
  // «Тайник» and «Ловушка» on the card and the trap's notice
  'Показать игрокам', 'Разрядить', 'Убрать тайник', 'Убрать ловушку', 'наступила на ловушку', // lang: as is
] as const;

const SECTION_KEY = 'dnd3d:gm-objects-section';
const FIELDS = 'input, textarea, select, [contenteditable]';
/** What counts as an open dialog for the undo chords: this tab's reset dialog and any modal of the page. */
const DIALOGS = '[data-modal], dialog[open], [aria-modal="true"]';
/** Under the figurine's Q and E (0): a selected figurine answers first. */
const TURN_ORDER = -1;
/** Above the drag (30), the sheet (20) and the selections, as «⋯» of the library tab. */
const MENU_ESCAPE = 40;
/** After a tool mode, before the object selection (15). */
const SHEET_ESCAPE = 17;

type Section = 'scene' | 'library';

const adopting = new WeakMap<Table, Map<Id, Promise<Id | null>>>();

/** The side of a room a key names, for the `frame` its record stores. */
function frameOf(table: Table, key: string): [number, number, number] | undefined {
  for (const room of table.ctx.pieces.rooms()) {
    const side = room.sides.find((s) => s.key === key);
    if (side) return [side.frame[0], side.frame[1], side.frame[2]];
  }
  return undefined;
}

/** The `add` that adopts an untouched scene piece: what the scene file and gm.ts say of it, which the server cannot know. */
export function adoption(table: Table, sheets: GmData['sheets'], piece: ScenePiece): ObjectInit {
  const frame = piece.kind === 'wall' ? frameOf(table, piece.key) : undefined;
  const body: ObjectBody = frame ? { kind: 'piece', frame } : { kind: 'piece' };
  const def = piece.def;
  const init: ObjectInit = {
    id: piece.key, body, name: def?.name || piece.key, note: def?.note ?? '', p: [0, 0, 0],
    solid: def?.solid ?? true, walk: def?.walk ?? false,
  };
  const traits: Traits = {};
  if (def?.mech) Object.assign(traits, mechTraits(def.mech, freshState(def.mech, 0)));
  if (def?.stops) traits.route = { stops: def.stops };
  adoptedTraits(def, traits);
  const sheet = sheets[piece.key];
  if (sheet) {
    const hp = hpTrait(sheet.hp, sheet.hp, sheet.tough, sheet.shatter);
    if (hp !== undefined) traits.hp = hp;
    init.gmNotes = sheet.gmNotes;
  }
  // the scene file's (public) and gm.ts's (the GM's own too); gm.ts wins a behaviour both name
  Object.assign(traits, copyTraits({ ...def?.traits, ...sheet?.traits }));
  if (Object.keys(traits).length > 0) init.traits = traits;
  return init;
}

/**
 * The record id of an object, adopting an untouched scene piece first and waiting for the answer; null for a key the
 * build does not have, or when the adoption was refused. Two calls for the same piece share one request.
 */
export function ensure(table: Table, sheets: GmData['sheets'], id: Id): Promise<Id | null> {
  if (table.store.object(id) !== undefined) return Promise.resolve(id);
  const piece = table.ctx.pieces.get(id);
  if (!piece) return Promise.resolve(null);
  let busy = adopting.get(table);
  if (!busy) adopting.set(table, (busy = new Map()));
  const pending = busy.get(id);
  if (pending) return pending;
  const map = busy;
  const op: ObjectOp = { kind: 'add', items: [adoption(table, sheets, piece)] };
  const run = table.store.objectSet(op).then((res) => {
    map.delete(id);
    if (res.ok) return id;
    table.toast(refusalText(table, res, op));
    return null;
  });
  map.set(id, run);
  return run;
}

/** How long a refused adoption of a charged piece waits before the next change of the objects asks again, ms. */
const CHARGED_RETRY_MS = 10_000;

/**
 * Every authored thing gets its record on the first snapshot and after a reset, so player abilities can charge it
 * without an unrelated move first. Walls and floors stay implicit. Adoption does not move the thing.
 */
function adoptCharged(table: Table, sheets: GmData['sheets'], tried: Map<Id, number>): void {
  if (table.store.phase() !== 'ready') return;
  const now = Date.now();
  for (const piece of table.ctx.pieces.list()) {
    if (piece.kind !== 'thing') continue;
    if (table.store.object(piece.key) !== undefined) continue;
    const last = tried.get(piece.key);
    if (last !== undefined && now - last < CHARGED_RETRY_MS) continue;
    tried.set(piece.key, now);
    void ensure(table, sheets, piece.key).then((id) => { if (id !== null) tried.delete(piece.key); });
  }
}

function loadSection(): Section {
  try {
    return localStorage.getItem(SECTION_KEY) === 'library' ? 'library' : 'scene';
  } catch {
    return 'scene';
  }
}

function saveSection(s: Section): void {
  try {
    localStorage.setItem(SECTION_KEY, s);
  } catch {
    // the section then resets with the page
  }
}

const div = (cls: string): HTMLElement => {
  const el = document.createElement('div');
  el.className = cls;
  return el;
};

/** Milliseconds between two redraws of the card's block while figurines move. */
const MOVES_MS = 250;

/**
 * Adds the tab «Объекты», fills layer.setExtra, binds the GM's keys, starts the drag of the selected object and the
 * contact notices. `showLibrary` shows the section at «Библиотека» (the row «Объект или зона» of «Инструменты»).
 */
export function mountObjectsTab(shell: GmShell, table: Table, layer: ObjectsLayer, sheets: GmData['sheets']): { showLibrary(): void; dispose(): void } {
  const { store, ctx: app } = table;
  const tab = shell.addTab({ id: 'objects', label: t('Объекты'), title: t('Объекты сцены, зоны и библиотека'), width: 'normal' });
  let visible = false;
  let section = loadSection();
  let headMenu: { fresh: boolean } | null = null;
  let dialog: { scope: 'scene' | 'all'; fresh: boolean } | null = null;
  /** Number fields of the tab and the card holding typed text that was not sent yet. */
  const typed = new WeakSet<EventTarget>();
  const asked = new Set<string>();
  /** When a charged piece was last adopted from here (adoptCharged). */
  const charged = new Map<Id, number>();

  const block = (id: Id): Tpl => objectBlock(ctx, id);
  const ctx = createObjectsCtx({
    table, layer, sheets,
    ensure: (id) => ensure(table, sheets, id),
    refresh: () => {
      head.refresh();
      scene.refresh();
      layer.setExtra(block);
    },
  });

  // ── the frame of the tab ────────────────────────────────────────────────────
  const headHost = div('og-head');
  const segHost = div('og-sections');
  const sceneWrap = div('og-scene');
  const sceneHost = div('og-rows');
  const castsHost = div('og-casts');
  const libraryHost = div('og-library');
  sceneWrap.append(sceneHost, castsHost);
  tab.body.append(headHost, segHost, sceneWrap, libraryHost);

  // ── requests of the head row ────────────────────────────────────────────────
  const undo = (): Promise<void> => ctx.run(async () => {
    const step = store.env().undo;
    if (!step) return;
    const res = await store.objectSet({ kind: 'undo', seq: step.seq });
    if (!res.ok) table.toast(refusalText(table, res));
    else table.toast(t`Отменено: ${heard(step.label)}`);
  });
  const redo = (): Promise<void> => ctx.run(async () => {
    const step = store.env().redo;
    if (!step) return;
    const res = await store.objectSet({ kind: 'redo', seq: step.seq });
    if (!res.ok) table.toast(refusalText(table, res));
    else table.toast(t`Возвращено: ${heard(step.label)}`);
  });
  const toggleBlock = (): Promise<void> => ctx.run(async () => {
    await send(ctx, { kind: 'block', on: !store.env().block });
  });
  /** «Игроки не трогают объекты» (decision 17): the rights given to players rest; their own things stay theirs. */
  const toggleHands = (): Promise<void> => ctx.run(async () => {
    await send(ctx, { kind: 'handsOff', on: store.env().handsOff !== true });
  });

  const closeHead = (): void => {
    headMenu = null;
    head.refresh();
  };
  const headItem = (label: string, first: boolean, act: () => void): Tpl => html`<button class="btn" type="button" role="menuitem"
    ${ref((el) => {
      if (!el || !first || !headMenu?.fresh) return;
      headMenu.fresh = false;
      queueMicrotask(() => (el as HTMLElement).focus());
    })}
    @click=${() => {
      closeHead();
      act();
    }}>${label}</button>`;

  /** «Обломки при разрушении»: the GM's own switch of this browser, off at first; the menu stays open to show it. */
  const debrisItem = (first: boolean): Tpl => {
    const on = debrisOn();
    return html`<button class="btn og-debris" type="button" role="menuitemcheckbox" aria-checked=${on ? 'true' : 'false'}
      title=${t('Разрушенный объект рассыпается на куски. Только в этом браузере; без галочки он просто гаснет')}
      ${ref((el) => {
        if (!el || !first || !headMenu?.fresh) return;
        headMenu.fresh = false;
        queueMicrotask(() => (el as HTMLElement).focus());
      })}
      @click=${() => {
        setDebris(!on);
        head.refresh();
      }}>${t`${on ? '☑' : '☐'} Обломки при разрушении`}</button>`;
  };
  /** Whether pieces of a wreck lie anywhere on the scene: only then is there something to sweep. */
  const piecesLie = (): boolean => store.objects().some((o) => o.view === 'gm' && o.wreck !== null && o.wreck.pieces.length > 0);

  const reset = (): Promise<void> => ctx.run(async () => {
    if (!dialog) return;
    const scope = dialog.scope;
    dialog = null;
    head.refresh();
    await send(ctx, { kind: 'reset', scope });
  });
  const closeDialog = (): void => {
    dialog = null;
    head.refresh();
  };
  // the arbiter passes no key while a modal is open, so the dialog answers its own Escape
  const dialogKeys = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    closeDialog();
  };
  const choice = (scope: 'scene' | 'all', title: string, text: string): Tpl => html`<label class="og-choice">
    <input type="radio" name="og-reset" value=${scope} .checked=${dialog?.scope === scope}
      @change=${() => {
        if (dialog) dialog.scope = scope;
        head.refresh();
      }}>
    <span><b>${title}</b><span class="gm-note">${text}</span></span></label>`;

  const headTemplate = (): Tpl => {
    const env = store.env();
    const off = store.phase() !== 'ready';
    return html`<div class="og-headrow">
        <button class="btn og-undo" type="button" title=${t('Отменить последнее изменение сцены (Ctrl+Z)')} ?disabled=${off || !env.undo}
          @click=${() => void undo()}>${env.undo ? `↶ ${heard(env.undo.label)}` : t('↶ Нечего отменять')}</button>
        <button class="btn og-redo" type="button" aria-label=${t('Вернуть отменённое')} title=${env.redo ? t`Вернуть отменённое: ${heard(env.redo.label)} (Ctrl+Shift+Z)` : nothing}
          ?disabled=${off || !env.redo} @click=${() => void redo()}>↷</button>
        <button class="gm-flag og-block-chip" type="button" aria-pressed=${env.block ? 'true' : 'false'}
          title=${t('Объекты и стены останавливают фигурки игроков. Вас они не останавливают')} ?disabled=${off}
          @click=${() => void toggleBlock()}>${t('Преграды')}</button>
        ${env.handsOff === true ? html`<button class="gm-flag og-hands-chip" type="button" aria-pressed="true"
          title=${t('Игроки сейчас не двигают объекты и не пользуются ими, даже где управление дано. Нажмите, чтобы снова разрешить')} ?disabled=${off}
          @click=${() => void toggleHands()}>${t('Игроки не трогают')}</button>` : nothing}
        <button class="icon-btn small og-more" type="button" title=${t('Ещё')} aria-label=${t('Ещё')} aria-haspopup="menu" aria-expanded=${headMenu ? 'true' : 'false'}
          @click=${() => {
            headMenu = headMenu ? null : { fresh: true };
            head.refresh();
          }}>⋯</button>
      </div>
      ${headMenu ? html`<div class="gm-menu og-menu" role="menu" @keydown=${menuKeys}>
        ${piecesLie() ? headItem(t('Убрать все обломки'), true, () => void ctx.run(async () => {
          await send(ctx, { kind: 'sweep', ids: null });
        })) : nothing}
        ${debrisItem(!piecesLie())}
        <button class="btn og-hands" type="button" role="menuitemcheckbox" aria-checked=${env.handsOff === true ? 'true' : 'false'}
          title=${t('Игроки не двигают объекты и не пользуются ими, даже где управление дано. Созданное их персонажами остаётся их')} ?disabled=${off}
          @click=${() => void toggleHands()}>${t`${env.handsOff === true ? '☑' : '☐'} Игроки не трогают объекты`}</button>
        ${headItem(t('Вернуть сцену как в файле…'), false, () => {
          dialog = { scope: 'scene', fresh: true };
          head.refresh();
        })}
      </div>` : nothing}
      ${dialog ? html`<div class="og-dialog" role="dialog" aria-modal="true" data-modal aria-label=${t('Вернуть сцену как в файле?')} @keydown=${dialogKeys}>
        <div class="og-dialog-title">${t('Вернуть сцену как в файле?')}</div>
        ${choice('scene', t('Только построенное файлом'), t('Стены, полы и предметы из файла сцены станут целыми и встанут на места. Поставленные объекты и зоны останутся.'))}
        ${choice('all', t('Всё'), t('Со сцены уйдёт и всё поставленное: объекты, зоны, рисунки.'))}
        <p class="gm-note">${t('Отменить можно кнопкой «↶»; копия состояния сохраняется в backups.')}</p>
        <div class="og-dialog-actions">
          <button class="btn primary og-reset-go" type="button" ?disabled=${off} @click=${() => void reset()}>${t('Вернуть')}</button>
          <button class="btn" type="button" @click=${closeDialog}
            ${ref((el) => {
              if (!el || !dialog?.fresh) return;
              dialog.fresh = false;
              queueMicrotask(() => (el as HTMLElement).focus());
            })}>${t('Отмена')}</button>
        </div>
      </div>` : nothing}`;
  };

  const setSection = (s: Section): void => {
    section = s;
    saveSection(s);
    seg.refresh();
    if (s === 'library') library.refresh();
    else scene.refresh();
  };
  const segTemplate = (): Tpl => {
    sceneWrap.hidden = section !== 'scene';
    libraryHost.hidden = section !== 'library';
    return html`<div class="gm-seg og-seg" role="tablist">
      <button class="btn" type="button" role="tab" aria-selected=${section === 'scene' ? 'true' : 'false'} @click=${() => setSection('scene')}>${t('На сцене')}</button>
      <button class="btn" type="button" role="tab" aria-selected=${section === 'library' ? 'true' : 'false'} @click=${() => setSection('library')}>${t('Библиотека')}</button>
    </div>`;
  };

  const shown = (): boolean => visible;
  const head = mountView(headHost, store, ['env', 'phase'], headTemplate, shown);
  const seg = mountView(segHost, store, [], segTemplate, shown);
  const scene = mountSceneSection(sceneHost, ctx, { visible: () => visible && section === 'scene' });
  const casts = mountRecentCasts(castsHost, table, layer);
  const library = mountLibrarySection(libraryHost, table, { place: (init) => void placeObject(table, layer, init), badges: itemCards });
  const moving = startMoving(table, layer);
  const notices = startNotices(table, layer);

  // ── the undo chords ─────────────────────────────────────────────────────────
  const onChord = (e: KeyboardEvent): void => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    // the physical key: on a Russian layout `key` is «я»
    const back = e.code === 'KeyZ' && !e.shiftKey;
    const again = (e.code === 'KeyZ' && e.shiftKey) || e.code === 'KeyY';
    if (!back && !again) return;
    if (document.querySelector(DIALOGS)) return;
    const target = e.target as Element | null;
    const inField = target?.closest?.(FIELDS) ?? null;
    if (inField && (!inField.matches('[data-scene-undo]') || typed.has(inField))) return;
    e.preventDefault();
    void (back ? undo() : redo());
  };
  const markTyped = (e: Event): void => {
    const t = e.target as Element | null;
    if (t?.matches?.('[data-scene-undo]')) typed.add(t);
  };
  const markSentByKey = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' && e.target) typed.delete(e.target);
  };
  const markSentByBlur = (e: Event): void => {
    if (e.target) typed.delete(e.target);
  };
  window.addEventListener('keydown', onChord, true);
  document.addEventListener('input', markTyped, true);
  document.addEventListener('keydown', markSentByKey, true);
  document.addEventListener('focusout', markSentByBlur, true);

  // ── keys of the selected object ─────────────────────────────────────────────
  const selected = (): Id | null => layer.selected();
  const bindings = [
    app.input.bindKey('KeyQ', (k) => nudge(ctx, selected(), { turn: turnStep(k.shift, 1) }), TURN_ORDER),
    app.input.bindKey('KeyE', (k) => nudge(ctx, selected(), { turn: turnStep(k.shift, -1) }), TURN_ORDER),
    app.input.bindKey('BracketLeft', () => nudge(ctx, selected(), { scale: -SCALE })),
    app.input.bindKey('BracketRight', () => nudge(ctx, selected(), { scale: SCALE })),
    app.input.bindKey('PageUp', () => nudge(ctx, selected(), { lift: LIFT })),
    app.input.bindKey('PageDown', () => nudge(ctx, selected(), { lift: -LIFT })),
    app.input.bindKey('KeyH', (k) => {
      // held down, the object would flicker between hidden and shown
      if (k.repeat) return false;
      const id = selected();
      const s = id === null ? null : subjectOf(ctx, id);
      if (!s || s.kind === 'floor') return false;
      void toggleHidden(ctx, s.id);
      return true;
    }),
    app.input.bindKey('Delete', () => {
      const id = selected();
      const s = id === null ? null : subjectOf(ctx, id);
      if (!s) return false;
      void removeObject(ctx, s.id);
      return true;
    }),
    app.input.bindKey('Escape', () => {
      if (!headMenu && !ctx.ui.menu) return false;
      headMenu = null;
      ctx.ui.menu = null;
      ctx.refresh();
      return true;
    }, MENU_ESCAPE),
    app.input.bindKey('Escape', () => {
      if (ctx.ui.sheet === null) return false;
      ctx.ui.sheet = null;
      ctx.refresh();
      return true;
    }, SHEET_ESCAPE),
  ];

  // ── orphans, models, the card ───────────────────────────────────────────────
  let told = false;
  const orphans = (): number => sceneRows(table, sheets).filter((r) => r.orphan).length;
  const badge = (): void => {
    const n = store.phase() === 'ready' ? orphans() : 0;
    tab.setBadge(n > 0 ? String(n) : '');
  };
  const tellOrphans = (): void => {
    if (told || store.phase() !== 'ready') return;
    told = true;
    const n = orphans();
    if (n > 0) table.toast(t`Записей без пары в файле сцены: ${n}. Они на вкладке «Объекты»`);
  };
  const loadAssets = (): void => {
    if (store.phase() !== 'ready') return;
    const unknown = store.objects()
      .flatMap((o) => (o.body.kind === 'shape' && o.body.shape.kind === 'model' ? [o.body.shape.asset] : []))
      .filter((a) => !asked.has(a) && !ctx.assets?.has(a));
    if (unknown.length === 0) return;
    for (const a of unknown) asked.add(a);
    void store.wire.request<{ items: AssetMeta[] }>('asset:list', {}).then((res) => {
      if (!res.ok) return;
      ctx.assets = new Set(res.items.filter((a) => a.kind === 'model').map((a) => a.id));
      scene.refresh();
    });
  };

  /**
   * «На опоре» counts the figurines standing on a top, so a move of one redraws the block: at most once per MOVES_MS
   * while figurines are dragged, and only while a card is open, never on every frame of a drag.
   */
  let movesTimer: ReturnType<typeof setTimeout> | null = null;
  const afterMoves = () => {
    if (movesTimer !== null || layer.selected() === null) return;
    movesTimer = setTimeout(() => {
      movesTimer = null;
      if (layer.selected() !== null) layer.setExtra(block);
    }, MOVES_MS);
  };
  const offs: Array<() => void> = [
    () => {
      if (movesTimer !== null) clearTimeout(movesTimer);
      movesTimer = null;
    },
    store.on(['phase', 'objects'], () => {
      adoptCharged(table, sheets, charged);
      tellOrphans();
      badge();
      loadAssets();
    }),
    store.on(['turn', 'phase', 'tokens'], () => layer.setExtra(block)),
    store.on('moves', afterMoves),
    layer.onSelect(() => {
      if (ctx.ui.menu?.where !== 'card') return;
      ctx.ui.menu = null;
      layer.setExtra(block);
    }),
  ];
  adoptCharged(table, sheets, charged);
  // the scene's hint under the hover tip of an object: a record's own notes too when he wrote others
  layer.setTipExtra((id) => {
    const o = store.object(id);
    return objectHints(ctx, { id, gmNotes: o?.view === 'gm' ? o.gmNotes : '' }).join('\n');
  });
  tab.onShow(() => {
    visible = true;
    head.refresh();
    seg.refresh();
    scene.refresh();
    if (section === 'library') library.refresh();
  });
  tab.onHide(() => {
    visible = false;
    const modal = dialog !== null;
    headMenu = null;
    dialog = null;
    if (ctx.ui.menu?.where === 'row') ctx.ui.menu = null;
    // the shell keeps a hidden tab in the DOM and the view skips painting it, so a left [data-modal]
    // would keep blocking every key of the page; it goes now, past the view
    if (modal) render(headTemplate(), headHost);
  });
  layer.setExtra(block);
  tellOrphans();
  badge();
  loadAssets();

  return {
    showLibrary() {
      shell.show('objects');
      if (section !== 'library') setSection('library');
    },
    dispose() {
      for (const off of offs) off();
      for (const off of bindings) off();
      window.removeEventListener('keydown', onChord, true);
      document.removeEventListener('input', markTyped, true);
      document.removeEventListener('keydown', markSentByKey, true);
      document.removeEventListener('focusout', markSentByBlur, true);
      layer.setExtra(null);
      layer.setTipExtra(null);
      moving.dispose();
      notices.dispose();
      library.dispose();
      casts.dispose();
      scene.dispose();
      seg.dispose();
      head.dispose();
    },
  };
}
