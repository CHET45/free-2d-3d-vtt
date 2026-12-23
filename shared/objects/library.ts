// The files of campaign/library/: one item a new object starts from per file. The folder is no Collection, so the
// version of its files lives here and not in SCHEMA.

import type { Issue, Result } from '../issue.ts';
import type { Id, LibraryItem, Traits } from '../model.ts';
import type { ObjectInit } from '../protocol.ts';
import { ORDER, printJson } from '../stable-json.ts';
import { isPlainObject, libraryItemFile } from '../validate.ts';
import { freshState, mechTraits } from './mech.ts';
import { copyTraits } from './traits/index.ts';

/** The version the code writes; a file with a higher one is listed as an issue and not offered. */
export const LIBRARY_VERSION = 1;

/**
 * Lenient as every file parser: a missing member takes its default, an unknown key is kept with a warning, a wrong value
 * is an issue with a JSON pointer, and the body goes through the readers a request goes through. `id` is the file name.
 */
export function parseLibraryFile(raw: unknown, id: Id): Result<LibraryItem> {
  if (!isPlainObject(raw)) return { ok: false, issues: [{ path: '', code: 'type', msg: 'в файле должен быть объект JSON: { … }', level: 'error' }] };
  const v = raw.v ?? 1;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    return { ok: false, issues: [{ path: '/v', code: 'version', msg: 'версия файла: целое число от 1', level: 'error' }] };
  }
  if (v > LIBRARY_VERSION) {
    return { ok: false, issues: [{ path: '/v', code: 'version', msg: `файл версии ${v}, а стол знает версию ${LIBRARY_VERSION}: обновите стол`, level: 'error' }] };
  }
  const out: Issue[] = [];
  const item = libraryItemFile(raw, id, out);
  const errors = out.filter((i) => i.level === 'error');
  if (item !== undefined && errors.length === 0) return { ok: true, value: item, warnings: out };
  if (errors.length === 0) errors.push({ path: '', code: 'invariant', msg: 'значение не прошло проверку', level: 'error' });
  return { ok: false, issues: [...errors, ...out.filter((i) => i.level !== 'error')] };
}

/** The canonical text of a library file. */
export function printLibraryItem(item: LibraryItem): string {
  return printJson({ v: LIBRARY_VERSION, ...item }, ORDER.library);
}

/**
 * What a new object of an item starts as, but where it stands: its body and sheet copied, `tpl` naming it, its door and
 * its behaviours (the server makes each fresh, `addObjects`); hidden when its file says so.
 */
export function itemObject(item: LibraryItem): Omit<ObjectInit, 'p'> {
  const init: Omit<ObjectInit, 'p'> = {
    body: item.body, tpl: item.id, name: item.name, note: item.note, solid: item.solid, walk: item.walk, traits: itemTraits(item),
  };
  // a placing that is not forced follows «Скрытно» of the device
  if (item.hidden) init.hidden = true;
  return init;
}

/**
 * The behaviours a new object of an item starts with: its hit points (full), its effect, its rounds (a zone), its door
 * (the server puts it in its first state) and the behaviours of its file.
 */
export function itemTraits(item: LibraryItem): Traits {
  const t: Traits = {};
  if (item.hp > 0 || item.tough > 0) t.hp = { cur: item.hp, max: item.hp, tough: item.tough, at0: item.shatter ? 'break' : 'stay' };
  if (item.aura !== null) t.aura = copyTraits({ aura: item.aura }).aura;
  if (item.body.kind === 'zone' && item.rounds !== null) t.lasting = { left: item.rounds, of: item.rounds };
  if (item.mech !== undefined) Object.assign(t, mechTraits(item.mech, freshState(item.mech, 0)));
  if (item.traits !== undefined) Object.assign(t, copyTraits(item.traits));
  return t;
}
