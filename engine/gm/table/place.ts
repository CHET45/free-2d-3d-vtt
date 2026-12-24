// Placing figurines, the client-neutral part: the request a section hands over, the title of a group, «Скрытно», and
// the placer of this page. The mode that follows the pointer is the client's own (3D: place-mode.ts) and is given to
// the table with `setPlacer`; «Фигурки» and the library of characters call `placeTokens` without knowing which.

import type { Look, Vec3 } from '../../../shared/model.ts';
import type { TableHost } from '../../table/host.ts';
import type { Table } from '../../table/table.ts';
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

/** «Скрытно»: whether the GM's new figurines start hidden from players. Remembered on this device. */
export function placeHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPlaceHidden(on: boolean): void {
  try {
    localStorage.setItem(HIDDEN_KEY, on ? '1' : '0');
  } catch {
    // private mode: the box starts unticked next time
  }
}

/** Enters the client's placing mode (`PLACE_TOKEN_MODE`) for one request. */
export type Placer = (req: PlaceRequest) => void;

const placers = new WeakMap<Table<TableHost>, Placer>();

/** The page gives its table the placing mode of its client, once, before the GM's sections are used. */
export function setPlacer(table: Table<TableHost>, placer: Placer): void {
  placers.set(table, placer);
}

/** Starts placing on this page; a page that gave no placer says so instead. */
export function placeTokens(table: Table<TableHost>, req: PlaceRequest): void {
  const placer = placers.get(table);
  if (placer) placer(req);
  else table.toast(t('На этой странице фигурку на сцену не поставить'));
}
