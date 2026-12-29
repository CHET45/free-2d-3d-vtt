// The library folder, campaign/library/: what a new object starts from, one item per file. The GM's
// list is read from the disk each time; what the players' requests take from it is kept and read again when a file changed.

import type { Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { freeId, isId, newId, slugify } from '../shared/ids.ts';
import type { Issue, Result } from '../shared/issue.ts';
import { locate } from '../shared/json-locate.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Id, LibraryItem } from '../shared/model.ts';
import { parseLibraryFile, printLibraryItem } from '../shared/objects/library.ts';
import { mayEditObjects } from '../shared/permissions.ts';
import type { Ack, LibOp, LibraryListing, RemovedItem } from '../shared/protocol.ts';
import { decodeJsonText } from '../shared/validate.ts';
import type { Actor } from '../shared/view.ts';
import { fewAtOnce } from './few-at-once.ts';
import { readCapped, removeGuarded, replaceGuarded, sha256 } from './store/atomic.ts';
import type { Backups } from './store/backups.ts';

export interface Library {
  run(a: Actor, op: LibOp): Promise<Ack<LibraryListing>>;
  /**
   * Every item that reads, for anybody: «Созидание» takes its catalog from them (shared/objects/traits/jjk/construct.ts).
   * Shared between the callers: not to be changed. A file changed by hand counts within LOOK_MS.
   */
  items(): Promise<LibraryItem[]>;
  /** What `items` gave last, without the disk. */
  ready(): LibraryItem[];
}

type Listing = { items: LibraryItem[]; issues: Issue[] };

/** The library as the game master's list orders it: groups, then names within a group, as a Russian reader sorts them. */
const COLLATOR = new Intl.Collator('ru');

/** How often `items` looks whether a file of the folder changed. */
const LOOK_MS = 1_000;

/** Library files are small; a file this long is still read whole to have the hash that guards its replacement. */
const WHOLE_FILE = 64_000_000;

const NAME_RULE = 'имя файла должно быть id: строчные латинские буквы, цифры и дефис, например vending-machine.json';

/**
 * The bytes of one library file as an item: decoding, the parser, errors before warnings, and line and column for every
 * issue whose pointer is found in the text. `id` is the file name without `.json`.
 */
export function parseLibraryBytes(bytes: Uint8Array, id: Id): Result<LibraryItem> {
  const decoded = decodeJsonText(bytes, LIMITS.fileBytes.library);
  if (!decoded.ok) return decoded;
  const parsed = parseLibraryFile(decoded.value, id);
  let text: string | undefined;
  const placed = (issues: Issue[]) =>
    [...issues.filter((i) => i.level === 'error'), ...issues.filter((i) => i.level !== 'error')]
      .slice(0, LIMITS.issuesPerFile)
      .map((issue) => {
        if (issue.line !== undefined) return issue;
        text ??= new TextDecoder().decode(bytes);
        const at = locate(text, issue.path);
        return at ? { ...issue, line: at.line, col: at.col } : issue;
      });
  if (parsed.ok) return { ok: true, value: parsed.value, warnings: placed([...decoded.warnings, ...parsed.warnings]) };
  return { ok: false, issues: placed([...parsed.issues, ...decoded.warnings]) };
}

/** Only the members of an item: a hand-edited file keeps its unknown keys, and the answer must not carry them (AM 16). */
function known(i: LibraryItem): LibraryItem {
  return {
    id: i.id, group: i.group, name: i.name, note: i.note, body: i.body, hp: i.hp, tough: i.tough,
    solid: i.solid, walk: i.walk, shatter: i.shatter, hidden: i.hidden, aura: i.aura, rounds: i.rounds,
    ...(i.lists === undefined ? {} : { lists: i.lists }),
    ...(i.cost === undefined ? {} : { cost: i.cost }),
    ...(i.dc === undefined ? {} : { dc: i.dc }),
    ...(i.defects === undefined ? {} : { defects: i.defects }),
    ...(i.by === undefined ? {} : { by: i.by }),
    ...(i.mech === undefined ? {} : { mech: i.mech }),
    ...(i.traits === undefined || Object.keys(i.traits).length === 0 ? {} : { traits: i.traits }),
  };
}

/** A failure whose message is Russian and ready to show; it becomes the `internal` answer. */
class FolderError extends Error {}

function codeOf(e: unknown): string {
  return typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : '';
}

/** The `.json` file names of the folder in name order; a folder that does not exist is an empty library. */
async function jsonNames(dir: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (codeOf(e) === 'ENOENT') return [];
    throw new FolderError(`папка библиотеки не читается: ${codeOf(e) || (e instanceof Error ? e.message : String(e))}`);
  }
  return entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.json')).map((e) => e.name).sort();
}

/**
 * `dir` is campaign/library. The file a save replaces is kept in backups/library/<id>/ as the collections keep theirs
 * (a timed copy, at most one in ten minutes), the file a remove deletes always.
 */
export function openLibrary(o: { dir: string; tmpDir: string; backups: Pick<Backups, 'keep' | 'removed' | 'removedOne' | 'returned' | 'cameBack'>; log(line: string): void; clock?(): number }): Library {
  const { dir } = o;
  const fileOf = (id: Id) => path.join(dir, `${id}.json`);

  /** The last listing read, the names, sizes and times of the files it was read from, and when they were looked at. */
  let kept: { items: LibraryItem[]; print: string; at: number } | null = null;
  let ready: LibraryItem[] = [];
  const clock = o.clock ?? (() => performance.now());

  /** What tells one state of the folder from another without reading its files. */
  async function printOf(): Promise<string> {
    const names = await jsonNames(dir);
    return JSON.stringify(await fewAtOnce(names, async (name) => {
      const s = await stat(path.join(dir, name)).catch(() => null);
      return s === null ? [name] : [name, s.size, s.mtimeMs];
    }));
  }

  async function keptItems(): Promise<LibraryItem[]> {
    const now = clock();
    if (kept !== null && now >= kept.at && now - kept.at < LOOK_MS) return kept.items;
    // before the files: one written meanwhile looks changed the next time
    const print = await printOf();
    if (kept?.print === print) kept.at = now;
    else kept = { items: (await list()).items, print, at: now };
    return kept.items;
  }

  async function list(): Promise<Listing> {
    const items: LibraryItem[] = [];
    const issues: Issue[] = [];
    const names = await jsonNames(dir);
    const read = await fewAtOnce(names, async (name) => (isId(name.slice(0, -'.json'.length)) ? readCapped(path.join(dir, name), LIMITS.fileBytes.library) : null));
    for (const [i, name] of names.entries()) {
      const id = name.slice(0, -'.json'.length);
      // Issue has no member for the file, and its path stays the pointer inside it
      const one = (issue: Issue) => issues.push({ ...issue, msg: `${name}: ${issue.msg}` });
      const r = read[i];
      if (r === null) {
        one({ path: '', code: 'name', msg: NAME_RULE, level: 'error' });
        continue;
      }
      // removed between the listing and the read: it is no longer part of the library
      if (r.state === 'missing') continue;
      if (r.state === 'busy') {
        one({ path: '', code: 'missing', msg: `файл не прочитать: ${r.error}`, level: 'error' });
        continue;
      }
      if (r.state === 'too-big') {
        one({ path: '', code: 'size', msg: `файл слишком большой: ${r.size} байт, можно не больше ${LIMITS.fileBytes.library}`, level: 'error' });
        continue;
      }
      const parsed = parseLibraryBytes(r.bytes, id);
      if (parsed.ok) items.push(known(parsed.value));
      else one(parsed.issues[0]);
    }
    items.sort((a, b) => COLLATOR.compare(a.group, b.group) || COLLATOR.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { items, issues };
  }

  /** The whole current file, or null when there is none. */
  async function current(id: Id): Promise<Buffer | null> {
    const r = await readCapped(fileOf(id), WHOLE_FILE);
    if (r.state === 'ok') return r.bytes;
    if (r.state === 'missing') return null;
    throw new FolderError(r.state === 'busy' ? `файл ${id}.json не прочитать: ${r.error}` : `файл ${id}.json слишком большой`);
  }

  async function save(item: LibraryItem): Promise<Ack> {
    const names = await jsonNames(dir);
    const taken = new Set(names.map((n) => n.slice(0, -'.json'.length).toLowerCase()));
    const id = item.id === '' ? freeId(slugify(item.name), (x) => taken.has(x), newId) : item.id;
    if (!taken.has(id) && names.length >= LIMITS.library) {
      return { ok: false, code: 'limit', msg: `в библиотеке уже ${names.length} файлов, больше нельзя: удалите ненужные` };
    }
    const text = printLibraryItem(known({ ...item, id }));
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length > LIMITS.fileBytes.library) {
      return { ok: false, code: 'limit', msg: `предмет слишком большой: ${bytes.length} байт, можно не больше ${LIMITS.fileBytes.library}` };
    }
    const old = await current(id);
    const w = await replaceGuarded(fileOf(id), bytes, old === null ? null : sha256(old), {
      tmpDir: o.tmpDir,
      // a copy that cannot be made does not stop the GM's edit, as with a sheet: the console is told
      onBefore: async (was) => {
        if (!was) return;
        try {
          await o.backups.keep('library', id, was);
        } catch (e) {
          o.log(`Библиотека: не удалось сохранить копию ${id}.json в backups: ${e instanceof Error ? e.message : String(e)}`);
        }
      },
    });
    if (w.state === 'busy') throw new FolderError(`файл ${id}.json не записан: ${w.error}`);
    if (w.state === 'changed') throw new FolderError(`файл ${id}.json изменился, пока его записывали: попробуйте ещё раз`);
    return { ok: true };
  }

  async function remove(id: Id): Promise<Ack> {
    const old = await current(id);
    if (old === null) return { ok: false, code: 'not-found', msg: 'такого предмета в библиотеке нет' };
    // without its copy a removed item could not come back: nothing is removed then
    try {
      await o.backups.keep('library', id, old, 'deleted');
    } catch (e) {
      throw new FolderError(`файл ${id}.json не удалён: не сохранить копию в backups (${codeOf(e) || (e instanceof Error ? e.message : String(e))})`);
    }
    const r = await removeGuarded(fileOf(id), sha256(old));
    // it stays: its copy is not offered among what was removed
    if (r.state !== 'removed') await o.backups.cameBack('library', id, () => true).catch(() => {});
    if (r.state === 'busy') throw new FolderError(`файл ${id}.json не удалён: ${r.error}`);
    if (r.state === 'changed') throw new FolderError(`файл ${id}.json изменился, пока его удаляли: попробуйте ещё раз`);
    return { ok: true };
  }

  /** What the GM removed and can bring back; not a copy that does not read, nor a thing whose file was put back by hand. */
  async function removed(): Promise<RemovedItem[]> {
    const out: RemovedItem[] = [];
    for (const r of await o.backups.removed('library', LIMITS.removedList)) {
      const parsed = isId(r.id) ? parseLibraryBytes(r.bytes, r.id) : null;
      if (!parsed?.ok) continue;
      const now = await current(r.id).catch(() => null);
      if (now?.equals(r.bytes)) await o.backups.cameBack('library', r.id, (b) => b.equals(now)).catch(() => {});
      else out.push({ id: r.id, copy: r.copy, name: parsed.value.name, at: r.at });
    }
    return out;
  }

  async function restore(was: Id, copy: string): Promise<Ack> {
    const found = await o.backups.removedOne('library', was, copy);
    const parsed = found && parseLibraryBytes(found.bytes, was);
    if (!parsed?.ok) return { ok: false, code: 'not-found', msg: 'этой вещи среди удалённых уже нет' };
    const names = await jsonNames(dir);
    if (names.length >= LIMITS.library) return { ok: false, code: 'limit', msg: `в библиотеке уже ${names.length} файлов, больше нельзя: удалите ненужные` };
    // its file name may belong to another thing by now, which stays as it is
    const taken = new Set(names.map((n) => n.slice(0, -'.json'.length).toLowerCase()));
    const id = taken.has(was) ? freeId(slugify(parsed.value.name), (x) => taken.has(x), newId) : was;
    const bytes = id === was ? found!.bytes : Buffer.from(printLibraryItem({ ...parsed.value, id }), 'utf8');
    const w = await replaceGuarded(fileOf(id), bytes, null, { tmpDir: o.tmpDir });
    if (w.state === 'busy') throw new FolderError(`файл ${id}.json не записан: ${w.error}`);
    if (w.state === 'changed') throw new FolderError(`файл ${id}.json изменился, пока его записывали: попробуйте ещё раз`);
    await o.backups.returned('library', was, copy).catch((e: unknown) => o.log(`Копия library/${was}/${copy} не помечена возвращённой: ${e instanceof Error ? e.message : String(e)}`));
    return { ok: true };
  }

  async function perform(op: LibOp): Promise<Ack<LibraryListing>> {
    if (op.kind !== 'list') kept = null;
    try {
      const done = op.kind === 'save' ? await save(op.item) : op.kind === 'remove' ? await remove(op.id)
        : op.kind === 'restore' ? await restore(op.id, op.copy) : ({ ok: true } as const);
      if (!done.ok) return done;
      return { ok: true, ...(await list()), // the library itself is of use without this list
        removed: await removed().catch(() => []) };
    } catch (e) {
      const msg = e instanceof FolderError ? e.message : `сбой библиотеки: ${e instanceof Error ? e.message : String(e)}`;
      o.log(`Библиотека: ${msg}`);
      return { ok: false, code: 'internal', msg };
    }
  }

  // two screens of the game master must not interleave a write and a read
  let tail: Promise<unknown> = Promise.resolve();

  return {
    run(a, op) {
      const verdict = mayEditObjects(a);
      if (!verdict.ok) return Promise.resolve({ ok: false, code: verdict.code });
      const next = tail.then(() => perform(op));
      tail = next;
      return next;
    },
    items() {
      const next = tail.then(async () => (ready = await keptItems().catch(() => [])));
      tail = next;
      return next;
    },
    ready: () => ready,
  };
}
