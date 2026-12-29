// Placing figurines, the client-neutral part: the request a section hands over, the title of a group, «Скрытно», and
// the placer of this page. The mode that follows the pointer is the client's own (3D: place-mode.ts) and is given to
// the table with `setPlacer`; «Фигурки» and the library of characters call `placeTokens` without knowing which.

import { html } from 'lit-html';
import type { Look, Vec3 } from '../../../shared/model.ts';
import type { TableHost } from '../../table/host.ts';
import type { Table } from '../../table/table.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { takePlace } from './place-here.ts';
import { t } from '../../../shared/i18n.ts';

export interface PlaceRequest {
  /** Shown at the pointer and in the hint: "Гоблин ×3". */
  title: string;
  color: string;
  /** For the ghost preview, when the client has one. */
  look?: Look;
  count: number;
  /**
   * Figurines that keep their places among themselves (a prepared encounter) in place of `count` alike: `at` from the spot
   * under the pointer, metres.
   */
  figures?: ReadonlyArray<{ look?: Look; at: Vec3 }>;
  /** Whether what is put down now would be hidden from the players: asked at every click and for the words at the pointer. */
  hidden?(): boolean;
  /** One feet position per figurine; called once per click. */
  commit(points: Vec3[]): void | Promise<void>;
}

/** The input mode of placing; the tools menu's row «Поставить фигурку» shows it (tools.ts). */
export const PLACE_TOKEN_MODE = 'place-token';
/** The input mode of placing an object or a zone; the row «Объект или зона» shows it (3D: engine/gm/objects/place.ts). */
export const PLACE_OBJECT_MODE = 'place-object';
const HIDDEN_KEY = 'dnd3d-gm-place-hidden';

/** The title of a group being placed: "Гоблин ×3", a single figurine by its name alone. */
export function groupTitle(name: string, count: number): string {
  return count > 1 ? `${name} ×${count}` : name;
}

/** What the hint and the pointer call the group: «Гоблин ×3, скрытно». */
export const placeTitle = (req: PlaceRequest): string => (req.hidden?.() ? t`${req.title}, скрытно` : req.title);

/** «Скрытно» of this page, read from the device once: every box and every click on the map ask the same one, with a storage or without. */
let ticked: boolean | null = null;
const heard = new Set<() => void>();

/** «Скрытно»: whether the GM's new figurines start hidden from players. Remembered on this device. */
export function placeHidden(): boolean {
  if (ticked === null) {
    try {
      ticked = localStorage.getItem(HIDDEN_KEY) === '1';
    } catch {
      ticked = false;
    }
  }
  return ticked;
}

export function setPlaceHidden(on: boolean): void {
  ticked = on;
  for (const fn of heard) fn();
  try {
    localStorage.setItem(HIDDEN_KEY, on ? '1' : '0');
  } catch {
    // private mode: the box starts unticked next time
  }
}

/** Told when «Скрытно» is ticked or cleared in any of its places; returns the removal. */
export function onPlaceHidden(fn: () => void): () => void {
  heard.add(fn);
  return () => heard.delete(fn);
}

/** The box «Скрытно», the same one wherever it stands: the attribute for the form's reset, the property for the others. */
export const hiddenBox = (off: boolean, title = t('Игроки не увидят фигурки, пока вы их не покажете')): Tpl => html`<label class="gm-check" title=${title}>
        <input type="checkbox" ?checked=${placeHidden()} .checked=${placeHidden()} ?disabled=${off} @change=${(e: Event) => {
          setPlaceHidden((e.target as HTMLInputElement).checked);
        }}> ${t('Скрытно')}</label>`;

/** Enters the client's placing mode (`PLACE_TOKEN_MODE`) for one request; `at`: the spot is chosen already, and the group goes there at once. */
export type Placer = (req: PlaceRequest, at?: Vec3) => void;

const placers = new WeakMap<Table<TableHost>, Placer>();

/** The page gives its table the placing mode of its client, once, before the GM's sections are used. */
export function setPlacer(table: Table<TableHost>, placer: Placer): void {
  placers.set(table, placer);
}

/** Starts placing on this page; a page that gave no placer says so instead. */
export const placeTokens = (table: Table<TableHost>, req: PlaceRequest): void => placeTokensAt(table, req, takePlace(table));

/** The same at a spot known already, where they stand at once. */
export function placeTokensAt(table: Table<TableHost>, req: PlaceRequest, at: Vec3 | undefined): void {
  const placer = placers.get(table);
  if (placer) placer(req, at);
  else table.toast(t('На этой странице фигурку на сцену не поставить'));
}
