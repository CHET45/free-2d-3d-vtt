// engine/shell/dock.ts
// The right dock: tabs that others register, one shown at a time, a width set by mouse, and windows for tabs that float.
// It knows no tab by name and keeps its sizes as numbers of its own. It lies over the scene: nothing it does moves the
// camera (the mockup's #R).

import { iconHtml, type IconId } from './icons.ts';
import { clampDock, DOCK_BASE, dockMax, sidewaysDock } from './layout.ts';
import type { FloatRect } from './prefs.ts';
import { uiScale } from './ui-scale.ts';
import { t } from '../../shared/i18n.ts';

export interface DockTabDef {
  id: string;
  label: string;
  /** Base width in px; DOCK_BASE when left out. */
  width?: number;
  /** Place of the tab's button: lower first, equal ones by registration, none after every numbered one.
   *  The table's own tabs: «Лист» 0, «Записи» 10, «Журнал» 20, the GM's console 30. */
  order?: number;
}
export interface DockTab {
  readonly id: string;
  readonly body: HTMLElement;
  setBadge(text: string): void;
  /** Shown in the dock, or floating with its window open. */
  visible(): boolean;
  onShow(fn: () => void): void;
  onHide(fn: () => void): void;
}
export interface DockDeps {
  /** Parent of the docked panel and of the floating windows. */
  host: HTMLElement;
  /** `height` is the height of the stage, when the caller knows it. */
  room(): { stage: number; hud: number; height?: number; /** A phone held sideways: one width for every tab. */ sideways?: boolean };
  /** Live records; the dock writes into them and calls `changed`. */
  widths: Record<string, number>;
  floats: Record<string, FloatRect>;
  /** Ids of the tabs that float, kept across page loads; a tab added while its id is here starts floating, closed.
   *  Left out, nothing is remembered. */
  floating?: string[];
  changed(): void;
}
export interface Dock {
  readonly root: HTMLElement;
  addTab(def: DockTabDef): DockTab;
  show(id: string): void;
  hide(): void;
  toggle(id: string): void;
  /** The tab shown in the docked panel; null while it is hidden. */
  current(): string | null;
  float(id: string): void;
  unfloat(id: string): void;
  floating(id: string): boolean;
  /** Shown in the docked panel, or floating with its window open. */
  visible(id: string): boolean;
  /** Width of the docked panel in px; 0 while hidden. */
  width(): number;
  /** Clamp the width again after the stage or the bottom panel changed size. */
  fit(): void;
}

interface Entry {
  def: DockTabDef;
  /** Registration number, which breaks ties of order. */
  seq: number;
  button: HTMLButtonElement;
  badge: HTMLElement;
  body: HTMLElement;
  win: HTMLElement | null;
  open: boolean;
  shown: Array<() => void>;
  hidden: Array<() => void>;
  seen: boolean;
}

const FLOAT_MIN_W = 320;
const FLOAT_MIN_H = 220;
/** Part of a window's title bar that always stays on the stage, px: across, and below the top edge. */
const KEEP_W = 80;
const KEEP_H = 40;

/** The rectangle moved so that its title bar can still be reached on the stage. */
function keepOnStage(r: FloatRect, room: { stage: number; height?: number }): FloatRect {
  const x = Math.min(Math.max(r.x, KEEP_W - r.w), room.stage - KEEP_W);
  const yMax = room.height === undefined ? Infinity : Math.max(0, room.height - KEEP_H);
  const y = Math.min(Math.max(r.y, 0), yMax);
  return { ...r, x, y };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function iconButton(act: string, label: string, id: IconId): HTMLButtonElement {
  const b = el('button', 'sh-ib sh-act');
  b.type = 'button';
  b.dataset.act = act;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = iconHtml(id);
  return b;
}

/** Order of a tab without one: after every numbered tab. */
const LAST = Number.MAX_SAFE_INTEGER;
const orderOf = (e: Entry): number => e.def.order ?? LAST;

/** Calls `move(dx, dy)`, in the pixels of the panels, while the pointer drags from `handle`. */
function drag(handle: HTMLElement, start: (e: PointerEvent) => ((dx: number, dy: number) => void) | null): void {
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const move = start(e);
    if (!move) return;
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const onMove = (ev: PointerEvent) => move((ev.clientX - x0) / uiScale(), (ev.clientY - y0) / uiScale());
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });
}

export function createDock(deps: DockDeps): Dock {
  const tabs = new Map<string, Entry>();
  const floating = deps.floating ?? [];
  let current: string | null = null;
  let width = 0;

  const root = el('section', 'sh-glass sh-dock');
  root.hidden = true;
  const head = el('header', 'sh-dock-head');
  // the tabs take the free width, so the buttons stand at the right end (the mockup's spacer)
  const bar = el('div', 'sh-tabs');
  bar.setAttribute('role', 'tablist');
  const base = iconButton('base', t('Обычная ширина'), 'def');
  const floatBtn = iconButton('float', t('Отцепить в плавающее окно или вернуть к краю'), 'float');
  // «в отдельное окно браузера» (the mockup's #i-pop) waits for the browser-window page
  const hideBtn = iconButton('hide', t('Скрыть (Esc)'), 'x');
  head.append(bar, base, floatBtn, hideBtn);
  const pages = el('div', 'sh-pages');
  const edge = el('div', 'sh-rz sh-rz-w');
  edge.title = t('Тяни: ширина. Двойной клик: обычная ширина');
  root.append(edge, head, pages);
  deps.host.appendChild(root);

  const baseOf = (e: Entry): number => e.def.width ?? DOCK_BASE;
  const want = (e: Entry): number => deps.widths[e.def.id] ?? baseOf(e);
  /** The width the dock takes for `px` of the tab, in the room there is now. */
  const clampFor = (e: Entry, px: number): number => {
    const room = deps.room();
    return clampDock(px, room.stage, room.hud, baseOf(e));
  };

  function isVisible(e: Entry): boolean {
    return e.win ? e.open : current === e.def.id;
  }

  /** Tell the listeners of every tab whose visibility changed since the last call. */
  function announce(): void {
    for (const e of tabs.values()) {
      const now = isVisible(e);
      if (now === e.seen) continue;
      e.seen = now;
      for (const fn of now ? e.shown : e.hidden) fn();
    }
  }

  function layout(): void {
    const cur = current === null ? undefined : tabs.get(current);
    root.hidden = !cur;
    if (cur) {
      const room = deps.room();
      width = room.sideways ? sidewaysDock(room.stage) : clampDock(want(cur), room.stage, room.hud, baseOf(cur));
      root.style.width = `${width}px`;
      root.dataset.tab = cur.def.id;
      // no room beyond the base (the console at 1300 px): the edge offers no resizing it cannot give
      edge.classList.toggle('sh-rz-fixed', Math.floor(dockMax(room.stage, room.hud, baseOf(cur))) <= baseOf(cur));
    } else {
      width = 0;
    }
    for (const e of tabs.values()) {
      const on = e === cur;
      e.button.hidden = e.win !== null;
      e.button.setAttribute('aria-selected', on ? 'true' : 'false');
      if (!e.win) e.body.hidden = !on;
    }
    announce();
    deps.changed();
  }

  /** Puts the window where its record says, pulled back onto the stage; says whether the record had to change. */
  function placeWindow(e: Entry): boolean {
    const stored = deps.floats[e.def.id];
    if (!e.win || !stored) return false;
    const r = keepOnStage(stored, deps.room());
    const moved = r.x !== stored.x || r.y !== stored.y;
    if (moved) deps.floats[e.def.id] = r;
    e.win.style.left = `${r.x}px`;
    e.win.style.top = `${r.y}px`;
    e.win.style.width = `${r.w}px`;
    e.win.style.height = `${r.h}px`;
    return moved;
  }

  function buildWindow(e: Entry): HTMLElement {
    const win = el('section', 'sh-glass sh-float');
    win.dataset.tab = e.def.id;
    const bar2 = el('header', 'sh-dock-head sh-float-head');
    // the mockup's one button floats the dock and brings it back; Escape leaves a floating window open
    const back = iconButton('dock', t('Вернуть к краю'), 'float');
    const close = iconButton('close', t('Закрыть'), 'x');
    bar2.append(el('span', 'sh-float-title', e.def.label), back, close);
    const right = el('div', 'sh-rz sh-rz-e');
    const bottom = el('div', 'sh-rz sh-rz-s');
    const corner = el('div', 'sh-rz sh-rz-se');
    win.append(bar2, right, bottom, corner);
    back.addEventListener('click', () => dock.unfloat(e.def.id));
    close.addEventListener('click', () => dock.toggle(e.def.id));
    drag(bar2, (ev) => {
      if (ev.target instanceof Element && ev.target.closest('button')) return null;
      const r0 = { ...deps.floats[e.def.id]! };
      return (dx, dy) => {
        deps.floats[e.def.id] = keepOnStage({ ...r0, x: r0.x + dx, y: r0.y + dy }, deps.room());
        placeWindow(e);
        deps.changed();
      };
    });
    const size = (dw: boolean, dh: boolean) => () => {
      const r0 = { ...deps.floats[e.def.id]! };
      return (dx: number, dy: number) => {
        deps.floats[e.def.id] = {
          ...r0,
          w: dw ? Math.max(FLOAT_MIN_W, r0.w + dx) : r0.w,
          h: dh ? Math.max(FLOAT_MIN_H, r0.h + dy) : r0.h,
        };
        placeWindow(e);
        deps.changed();
      };
    };
    drag(right, size(true, false));
    drag(bottom, size(false, true));
    drag(corner, size(true, true));
    return win;
  }

  /** Moves the tab's page into a window of its own, open or closed. */
  function detach(e: Entry, open: boolean): void {
    const id = e.def.id;
    deps.floats[id] ??= { x: 140, y: 90, w: want(e), h: Math.min(560, Math.max(240, (deps.room().height ?? 660) - 100)) };
    if (!floating.includes(id)) floating.push(id);
    e.win = buildWindow(e);
    e.open = open;
    e.win.hidden = !open;
    e.body.hidden = false;
    e.win.insertBefore(e.body, e.win.querySelector('.sh-rz'));
    deps.host.appendChild(e.win);
    placeWindow(e);
  }

  const dock: Dock = {
    root,
    addTab(def) {
      if (tabs.has(def.id)) throw new Error(`dock tab "${def.id}" exists already`);
      const button = el('button', 'sh-tab');
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', 'false');
      button.setAttribute('aria-label', def.label);
      const badge = el('span', 'sh-badge');
      badge.hidden = true;
      button.append(el('span', 'sh-tab-label', def.label), badge);
      const body = el('div', 'sh-page');
      body.setAttribute('role', 'tabpanel');
      body.dataset.tab = def.id;
      body.hidden = true;
      const entry: Entry = { def, seq: tabs.size, button, badge, body, win: null, open: false, shown: [], hidden: [], seen: false };
      // before the first tab that comes later by order; equal orders keep the order of registration
      const next = [...tabs.values()].filter((t) => orderOf(t) > orderOf(entry)).sort((a, b) => orderOf(a) - orderOf(b) || a.seq - b.seq)[0];
      bar.insertBefore(button, next ? next.button : null);
      pages.appendChild(body);
      tabs.set(def.id, entry);
      button.addEventListener('click', () => dock.show(def.id));
      if (floating.includes(def.id)) {
        detach(entry, false);
        layout();
      }
      return {
        id: def.id,
        body,
        setBadge(text) {
          badge.textContent = text;
          badge.hidden = text === '';
          button.setAttribute('aria-label', text === '' ? def.label : `${def.label}, ${text}`);
        },
        visible: () => isVisible(entry),
        onShow: (fn) => void entry.shown.push(fn),
        onHide: (fn) => void entry.hidden.push(fn),
      };
    },
    show(id) {
      const e = tabs.get(id);
      if (!e) return;
      if (e.win) {
        e.open = true;
        e.win.hidden = false;
        announce();
        deps.changed();
        return;
      }
      current = id;
      layout();
    },
    hide() {
      if (current === null) return;
      current = null;
      layout();
    },
    toggle(id) {
      const e = tabs.get(id);
      if (!e) return;
      if (e.win) {
        e.open = !e.open;
        e.win.hidden = !e.open;
        announce();
        deps.changed();
        return;
      }
      if (current === id) dock.hide();
      else dock.show(id);
    },
    current: () => current,
    float(id) {
      const e = tabs.get(id);
      if (!e || e.win) return;
      detach(e, true);
      if (current === id) current = null;
      layout();
    },
    unfloat(id) {
      const e = tabs.get(id);
      if (!e || !e.win) return;
      pages.appendChild(e.body);
      e.win.remove();
      e.win = null;
      e.open = false;
      const at = floating.indexOf(id);
      if (at >= 0) floating.splice(at, 1);
      current = id;
      layout();
    },
    floating: (id) => tabs.get(id)?.win != null,
    visible(id) {
      const e = tabs.get(id);
      return e !== undefined && isVisible(e);
    },
    width: () => width,
    fit() {
      let moved = false;
      for (const e of tabs.values()) if (placeWindow(e)) moved = true;
      if (current !== null) layout();
      else if (moved) deps.changed();
    },
  };

  base.addEventListener('click', () => {
    if (current === null) return;
    delete deps.widths[current];
    layout();
  });
  floatBtn.addEventListener('click', () => current !== null && dock.float(current));
  hideBtn.addEventListener('click', () => dock.hide());
  edge.addEventListener('dblclick', () => base.click());
  drag(edge, () => {
    if (current === null) return null;
    const e = tabs.get(current)!;
    const w0 = width;
    return (dx) => {
      // the dock is on the right: dragging its left edge to the left widens it. The width kept is the one the dock
      // can have, so that a later screen never opens it at a width it never showed
      deps.widths[e.def.id] = clampFor(e, w0 - dx);
      layout();
    };
  });

  return dock;
}
