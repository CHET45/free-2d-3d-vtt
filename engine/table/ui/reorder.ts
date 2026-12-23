// Reordering the rows of the sheet in «Правка» (the mockup's line :408 «добавляй, перетаскивай и удаляй строки и разделы»;
// spec «Правка»: «состав и порядок разделов»): a handle on each row of a list — attacks, features, the sections of one's
// own and their rows, the blocks of «О себе». A drag of the handle with a mouse or a finger drops the row where the pointer
// lets go; the row under it is found by position (elementFromPoint), as the panel's cells find theirs, since a touch
// pointer stays captured by the element it went down on. ↑/↓ on the focused handle move the row by one place. The caller
// sends the new order: the sheet's `order` op for a list (the server keeps the places of what this viewer does not get),
// a `patch` of `rows` for the rows of a section.

import { html, type TemplateResult } from 'lit-html';
import type { Id } from '../../../shared/model.ts';
import { t } from '../../../shared/i18n.ts';

/** A pointer travels this far before a press becomes a drag, px. */
const DRAG_PX = 4;

/** `ids` with `id` moved to the place of `to` (the dropped-on row); the same list when nothing moves. */
export function moveTo(ids: readonly Id[], id: Id, to: Id): Id[] {
  const from = ids.indexOf(id);
  const at = ids.indexOf(to);
  if (from < 0 || at < 0 || from === at) return [...ids];
  const next = ids.filter((x) => x !== id);
  next.splice(at, 0, id);
  return next;
}

/** `ids` with `id` moved one place up (−1) or down (+1); the same list at an end. */
export function moveBy(ids: readonly Id[], id: Id, by: -1 | 1): Id[] {
  const from = ids.indexOf(id);
  const at = from + by;
  if (from < 0 || at < 0 || at >= ids.length) return [...ids];
  const next = [...ids];
  [next[from], next[at]] = [next[at] as Id, next[from] as Id];
  return next;
}

export interface ReorderOptions {
  /** The list's name: rows carry `data-reorder-item` with it, so a drop finds a row of the same list only. */
  list: string;
  id: Id;
  /** The row as a person names it, for the handle's label. */
  label: string;
  /** The ids of the list as this page shows them now. */
  ids(): Id[];
  /** Sends the new order (called only when it differs). */
  commit(ids: Id[]): void;
}

type Drag = { list: string; id: Id; x: number; y: number; moved: boolean; over: Element | null };
/** The drags in progress, one per pointer: two fingers on two handles drag apart. */
const drags = new Map<number, Drag>();

const rowAt = (list: string, x: number, y: number, fallback: EventTarget | null): Element | null => {
  const el = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : (fallback as Element | null);
  const row = el && typeof el.closest === 'function' ? el.closest('[data-reorder-item]') : null;
  return row && row.getAttribute('data-reorder-item') === list ? row : null;
};

function mark(d: Drag, over: Element | null): void {
  if (d.over && d.over !== over) d.over.classList.remove('drop-over');
  d.over = over;
  over?.classList.add('drop-over');
}

/**
 * The moved row's handle takes the focus back after the draw: the rows are keyed, and a browser drops the focus of a node
 * lit-html moves (↓ on the upper of two rows moves that row's own node). The draw is a frame of the view, so this runs in
 * the frame after it. A key is a list name and an id: letters, digits, «-» and «:», safe inside the quoted selector.
 */
function refocus(key: string): void {
  if (typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() => {
    const el = document.querySelector(`.sheet-drag[data-handle="${key}"]`) as HTMLElement | null;
    if (el && document.activeElement !== el) el.focus();
  });
}

/** The handle of a row: «⋮⋮», dragged with a pointer or moved by ↑/↓. */
export function reorderHandle(o: ReorderOptions): TemplateResult {
  const key = `${o.list}:${o.id}`;
  const send = (next: Id[]) => {
    const now = o.ids();
    if (next.length !== now.length || next.every((x, i) => x === now[i])) return;
    o.commit(next);
    refocus(key);
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drags.set(e.pointerId, { list: o.list, id: o.id, x: e.clientX, y: e.clientY, moved: false, over: null });
    const el = e.currentTarget as Element & { setPointerCapture?(id: number): void };
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      // a pointer the page no longer knows: the drag still ends on its release
    }
  };
  const mine = (e: PointerEvent): Drag | null => {
    const d = drags.get(e.pointerId);
    return d && d.list === o.list && d.id === o.id ? d : null;
  };
  const move = (e: PointerEvent) => {
    const d = mine(e);
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < DRAG_PX) return;
    d.moved = true;
    const over = rowAt(o.list, e.clientX, e.clientY, e.target);
    mark(d, over && over.getAttribute('data-id') !== o.id ? over : null);
  };
  const up = (e: PointerEvent) => {
    const d = mine(e);
    if (!d) return;
    const over = d.moved ? rowAt(o.list, e.clientX, e.clientY, e.target) : null;
    mark(d, null);
    drags.delete(e.pointerId);
    const to = over?.getAttribute('data-id');
    if (to && to !== o.id) send(moveTo(o.ids(), o.id, to));
  };
  const cancel = (e: PointerEvent) => {
    const d = mine(e);
    if (!d) return;
    mark(d, null);
    drags.delete(e.pointerId);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    send(moveBy(o.ids(), o.id, e.key === 'ArrowUp' ? -1 : 1));
  };
  return html`<button class="sheet-drag" type="button" data-handle=${key} aria-label=${t`Переставить: ${o.label}`} title=${t('Перетащить на другое место; ↑ и ↓ — на место выше или ниже')}
    @pointerdown=${down} @pointermove=${move} @pointerup=${up} @pointercancel=${cancel} @keydown=${keys}
    @click=${(e: Event) => e.stopPropagation()}>⋮⋮</button>`;
}
