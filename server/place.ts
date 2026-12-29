// The figurines of a 2D scene put on its table from the layout scenes/<scene>/tokens.json (shared/layout.ts), for
// `node tools/campaign.mjs place`. Characters the campaign lacks are made the way `seed` makes them (the portrait into
// assets by its hash, the file written like any outside editor writes it); the table file is written by the server's
// own store (server/store/owned.ts), so only while no server holds the campaign folder (server/store/lock.ts): a
// running server keeps the table in memory and would write over it.
//
// A second run moves no figurine the GM has moved: a figurine of the layout is found on the table by its character and
// label, and one found stays as it is; nothing is ever taken off. So a label the GM renamed gives a second figurine,
// and one the GM removed comes back. `reset` makes every found one anew on its place of the layout (its id kept; its
// facing, effects, conditions, states and the GM's hiding are gone, hit points of a template are the sheet's again),
// after a copy of the table in backups. `replace` is `reset` that also takes off the table every figurine the layout
// does not have, except those of players' characters and companions and those that hold a thing: for a layout whose characters got new ids, or another phase of the
// evening; the characters' files stay. Without it such figurines are counted in a warning. The run holds the server's lock of the campaign folder from the first read of
// the table to its write, so no server starts in between.

import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { SchemaHooks } from '../shared/hooks.ts';
import { isId, newId } from '../shared/ids.ts';
import type { Issue } from '../shared/issue.ts';
import { locate } from '../shared/json-locate.ts';
import { layoutKey, layoutPlace } from '../shared/layout.ts';
import type { LayoutChar, LayoutFile, MapSize } from '../shared/layout.ts';
import { LIMITS } from '../shared/limits.ts';
import { defaultCharacter } from '../shared/model.ts';
import type { Character, Id, TableFile, Token, Vitals } from '../shared/model.ts';
import { printCharacter, printTable } from '../shared/stable-json.ts';
import { decodeJsonText, parseCharacterFile, parseLayoutFile, parseObjectsFile, parseTableFile } from '../shared/validate.ts';
import type { CheckFile } from './check.ts';
import { picture, standee } from './seed.ts';
import { readCapped, replaceGuarded } from './store/atomic.ts';
import { openBackups } from './store/backups.ts';
import { parseStored } from './store/collection.ts';
import type { StoreEnv } from './store/collection.ts';
import { heldBy, takeLock } from './store/lock.ts';
import type { Lock, LockProbe } from './store/lock.ts';
import { openOwned } from './store/owned.ts';
import { readSceneMap } from './map2d.ts';

const SCENE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const LAYOUT_BYTES = 1_000_000;

export const LAYOUT_FILE = 'tokens.json';

type Read<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };
const fail = (msg: string, path = '', code: Issue['code'] = 'invariant'): { ok: false; issues: Issue[] } =>
  ({ ok: false, issues: [{ path, code, msg, level: 'error' }] });

/** Issues with the line and column of their pointer in the text. */
function placed(issues: Issue[], text: string): Issue[] {
  return issues.map((i) => {
    if (i.line !== undefined || i.path === '') return i;
    const at = locate(text, i.path);
    return at ? { ...i, line: at.line, col: at.col } : i;
  });
}

/** tokens.json of a scene folder, with its warnings. */
export async function readLayout(file: string): Promise<{ ok: true; value: LayoutFile; warnings: Issue[]; text: string } | { ok: false; issues: Issue[] }> {
  const r = await readCapped(file, LAYOUT_BYTES);
  if (r.state === 'missing') return fail('файла раскладки нет', '', 'missing');
  if (r.state === 'busy') return fail(`файл не прочитать: ${r.error}`, '', 'missing');
  if (r.state === 'too-big') return fail(`файл слишком большой: ${r.size} байт, можно не больше ${LAYOUT_BYTES}`, '', 'size');
  const decoded = decodeJsonText(r.bytes, LAYOUT_BYTES);
  if (!decoded.ok) return { ok: false, issues: decoded.issues };
  const parsed = parseLayoutFile(decoded.value);
  const text = new TextDecoder().decode(r.bytes);
  return parsed.ok ? { ok: true, value: parsed.value, warnings: placed(parsed.warnings, text), text } : { ok: false, issues: placed(parsed.issues, text) };
}

/**
 * The size of a 2D scene's map on the floor: `width` of map.json, metres, and the height the proportions of its
 * picture `image` (beside map.json) give. `missing`: the scene has no map.json.
 */
export async function readMapSize(sceneDir: string): Promise<Read<MapSize> | { ok: false; missing: true; issues: Issue[] }> {
  const r = await readSceneMap(sceneDir);
  if (r.ok) return { ok: true, value: { width: r.value.map.width, height: r.value.height } };
  return r.missing ? { ok: false, missing: true, issues: r.issues } : { ok: false, issues: r.issues };
}

/** The checks of `campaign.mjs check` for one tokens.json: the file, its pictures, its places on the map. */
export async function checkLayout(file: string): Promise<CheckFile> {
  const read = await readLayout(file);
  if (!read.ok) return { file, issues: read.issues };
  const issues = [...read.warnings];
  const sceneDir = path.dirname(file);
  for (const [i, c] of read.value.characters.entries()) {
    if (c.image === null) continue;
    const pic = await picture(path.join(sceneDir, c.image));
    if (!pic.ok) issues.push({ path: `/characters/${i}/image`, code: 'ref', msg: `${c.image}: ${pic.msg}`, level: 'error' });
  }
  const map = await readMapSize(sceneDir);
  const uv = read.value.tokens.findIndex((t) => t.uv !== undefined);
  if (!map.ok && uv >= 0) {
    issues.push('missing' in map
      ? { path: `/tokens/${uv}/uv`, code: 'ref', msg: 'у сцены нет map.json: места uv в метры переведёт place, когда карта появится', level: 'warn' }
      : { ...map.issues[0], path: `/tokens/${uv}/uv` });
  }
  if (map.ok) {
    read.value.tokens.forEach((t, i) => {
      if (t.at && (t.at[0] > map.value.width || t.at[1] > map.value.height)) {
        issues.push({ path: `/tokens/${i}/at`, code: 'range', msg: `за краем карты ${map.value.width} × ${map.value.height} м`, level: 'warn' });
      }
    });
  }
  return { file, issues: placed(issues, read.text) };
}

/** Every scenes/<scene>/tokens.json, in the order of the scene names. */
export async function layoutFiles(scenesDir: string): Promise<string[]> {
  let names: string[];
  try {
    names = (await readdir(scenesDir, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith('_')).map((e) => e.name).sort();
  } catch {
    return [];
  }
  return names.map((name) => path.join(scenesDir, name, LAYOUT_FILE)).filter((file) => existsSync(file));
}

/** The known members only, as a template's figurine takes them in server/ops.ts. */
function copyVitals(v: Vitals): Vitals {
  return {
    hp: v.hp, hpMax: v.hpMax, hpTemp: v.hpTemp,
    counters: v.counters.map((c) => ({ id: c.id, name: c.name, cur: c.cur, max: c.max, reset: c.reset, pinned: c.pinned, ...(c.resource === undefined ? {} : { resource: c.resource }) })),
  };
}

export interface PlaceOptions {
  scene: string;
  /** The folder of the scene folders (scenes/). */
  scenesDir: string;
  /** The campaign folder. */
  dir: string;
  hooks: SchemaHooks;
  dry: boolean;
  reset: boolean;
  /** `reset`, and the figurines the layout does not have are taken off (those of players and those that hold a thing stay). */
  replace?: boolean;
  log(line: string): void;
  /** A number as the reader of these lines writes it; with a decimal comma when nothing is said. */
  number?(n: number): string;
  probe?: LockProbe;
  clock?: () => number;
}

export interface PlaceResult {
  ok: boolean;
  /** Characters made (or, dry, to be made). */
  created: Id[];
  /** Characters of the layout the campaign has already. */
  existing: Id[];
  /** Characters the layout takes only from the campaign (`existing`) that it lacks: their figurines were left out. */
  skipped: Id[];
  added: number;
  /** Found on the table and left where they are. */
  stayed: number;
  /** Found and put back on their place (reset). */
  reset: number;
  /** Taken off the table, not in the layout (replace). */
  removed: number;
  /** The copy of the table a reset kept. */
  backup: string | null;
  /** Characters of the layout that could not be read or made: their figurines were left out. */
  failed: Id[];
}

/** A new character of the layout as the server would read it; the issue when it would not read. */
function newCharacter(c: LayoutChar, portrait: string | null, hooks: SchemaHooks): Read<{ character: Character; text: string }> {
  const base = defaultCharacter(c.id, c.kind, c.name, null, standee(hooks));
  const character: Character = {
    ...base,
    unique: c.kind === 'pc' || !c.template,
    portrait,
    subtitle: c.subtitle,
    gmNotes: c.gmNotes,
    look: { ...base.look, scale: c.scale },
    vitals: c.hp === null ? base.vitals : { ...base.vitals, hp: c.hp, hpMax: c.hp },
  };
  const text = printCharacter(character);
  const sound = parseCharacterFile(JSON.parse(text), c.id, hooks);
  return sound.ok ? { ok: true, value: { character: sound.value, text } } : { ok: false, issues: sound.issues };
}

/** The figurines that hold a thing of the scene; null when the scene's objects do not read, empty without a file. */
async function carriers(dir: string, scene: string): Promise<Set<Id> | null> {
  const r = await readCapped(path.join(dir, 'objects', `${scene}.json`), LIMITS.fileBytes.objects);
  if (r.state === 'missing') return new Set();
  if (r.state !== 'ok') return null;
  const parsed = parseStored(r.bytes, LIMITS.fileBytes.objects, 'objects', (raw) => parseObjectsFile(raw, scene));
  if (!parsed.ok) return null;
  return new Set(parsed.value.objects.flatMap((x) => (x.carrier?.kind === 'token' ? [x.carrier.id] : [])));
}

/** A character of the campaign, read only; null when its file is missing or does not read. */
async function readCharacter(dir: string, id: Id, hooks: SchemaHooks): Promise<Character | null> {
  const r = await readCapped(path.join(dir, 'characters', `${id}.json`), LIMITS.fileBytes.characters);
  if (r.state !== 'ok') return null;
  const parsed = parseStored(r.bytes, LIMITS.fileBytes.characters, 'characters', (raw) => parseCharacterFile(raw, id, hooks));
  return parsed.ok ? parsed.value : null;
}

const nameOf = (t: { label: string | null }, c: Character | undefined) => t.label ?? c?.name ?? '';
const withComma = (n: number) => String(n).replace('.', ',');

export async function placeLayout(o: PlaceOptions): Promise<PlaceResult> {
  const result: PlaceResult = { ok: false, created: [], existing: [], skipped: [], added: 0, stayed: 0, reset: 0, removed: 0, backup: null, failed: [] };
  const say = (line: string) => o.log(line);
  const stop = (line: string): PlaceResult => {
    say(`ошибка: ${line}`);
    return result;
  };
  if (!SCENE_RE.test(o.scene)) return stop(`«${o.scene}» — не имя сцены`);
  const dir = path.resolve(o.dir);
  const sceneDir = path.join(path.resolve(o.scenesDir), o.scene);

  const layout = await readLayout(path.join(sceneDir, LAYOUT_FILE));
  if (!layout.ok) {
    for (const i of layout.issues) say(`ошибка: scenes/${o.scene}/${LAYOUT_FILE}${i.line !== undefined ? `:${i.line}:${i.col ?? 1}` : ''}${i.path ? ` ${i.path}` : ''} ${i.msg}`);
    return result;
  }
  for (const w of layout.warnings) say(`предупреждение: scenes/${o.scene}/${LAYOUT_FILE}${w.path ? ` ${w.path}` : ''} ${w.msg}`);

  let map: MapSize | null = null;
  if (layout.value.tokens.some((t) => t.uv !== undefined)) {
    const m = await readMapSize(sceneDir);
    if (!m.ok) return stop(`места uv переводятся в метры по карте сцены: ${m.issues[0].msg}`);
    map = m.value;
  }

  const server = await heldBy(dir, o.probe);
  if (server) {
    const who = `процесс ${server.pid}${server.port !== undefined ? `, порт ${server.port}` : ''}, сцена «${server.scene}»`;
    if (!o.dry) return stop(`кампанию держит запущенный сервер (${who}): он держит стол в памяти и запишет его поверх. Остановите сервер и повторите`);
    say(`предупреждение: кампанию держит запущенный сервер (${who}); пробный запуск ничего не пишет, а настоящий откажется, пока сервер не остановлен`);
  }
  // the server's own lock for the whole run: a server started meanwhile is refused instead of writing over the table
  let lock: Lock | null = null;
  if (!o.dry) {
    try {
      lock = await takeLock(dir, { scene: `campaign.mjs place ${o.scene}`, waiting: say }, o.probe);
    } catch (e) {
      return stop(e instanceof Error ? e.message : String(e));
    }
  }
  try {
    return await placeHeld(o, { dir, sceneDir, layout: layout.value, map, result, say, stop });
  } finally {
    lock?.release();
  }
}

interface Held {
  dir: string;
  sceneDir: string;
  layout: LayoutFile;
  map: MapSize | null;
  result: PlaceResult;
  say(line: string): void;
  stop(line: string): PlaceResult;
}

/** A character of the layout the campaign lacks: what will be written for it. */
interface Pending { c: LayoutChar; character: Character; text: string; portrait: { id: string; bytes: Buffer } | null }

async function placeHeld(o: PlaceOptions, h: Held): Promise<PlaceResult> {
  const { dir, sceneDir, map, result, say, stop } = h;
  const reset = o.reset || o.replace === true;
  const tmpDir = path.join(dir, '.runtime', 'tmp');
  const shown = o.number ?? withComma;

  // the table as it is on disk: a file that does not read is the GM's to restore, never replaced
  const tableFile = path.join(dir, 'tables', `${o.scene}.json`);
  const disk = await readCapped(tableFile, LIMITS.fileBytes.table);
  if (disk.state === 'busy') return stop(`файл tables/${o.scene}.json не прочитать: ${disk.error}`);
  if (disk.state === 'too-big') return stop(`файл tables/${o.scene}.json слишком большой`);
  let table: TableFile = { scene: o.scene, tokens: [] };
  if (disk.state === 'ok') {
    const parsed = parseStored(disk.bytes, LIMITS.fileBytes.table, 'tables', (raw) => parseTableFile(raw, o.scene));
    if (!parsed.ok) {
      return stop(`стол tables/${o.scene}.json не читается (${parsed.issues[0].msg}): верните копию (node tools/campaign.mjs restore tables/${o.scene}) или исправьте файл`);
    }
    table = parsed.value;
  }

  // characters, read only: the one on disk as it is, else one to make (unless the layout takes it only when it is there)
  const chars = new Map<Id, Character>();
  const pending: Pending[] = [];
  for (const c of h.layout.characters) {
    const file = path.join(dir, 'characters', `${c.id}.json`);
    const r = await readCapped(file, LIMITS.fileBytes.characters);
    if (r.state === 'busy' || r.state === 'too-big') {
      say(`ошибка: characters/${c.id}.json не прочитан: ${r.state === 'busy' ? r.error : 'слишком большой'}; его фишки пропущены`);
      result.failed.push(c.id);
      continue;
    }
    if (r.state === 'ok') {
      const parsed = parseStored(r.bytes, LIMITS.fileBytes.characters, 'characters', (raw) => parseCharacterFile(raw, c.id, o.hooks));
      if (!parsed.ok) {
        say(`ошибка: characters/${c.id}.json не читается (${parsed.issues[0].msg}); его фишки пропущены`);
        result.failed.push(c.id);
        continue;
      }
      chars.set(c.id, parsed.value);
      result.existing.push(c.id);
      if (!c.existing && parsed.value.unique === c.template) {
        say(`предупреждение: «${parsed.value.name}» (characters/${c.id}.json) уже есть и ${parsed.value.unique ? 'не шаблон' : 'шаблон'}, а в раскладке ${c.template ? 'шаблон' : 'не шаблон'}: беру как есть`);
      }
      continue;
    }
    if (c.existing) {
      say(`предупреждение: «${c.name}»: в раскладке он только из кампании, а файла characters/${c.id}.json нет; его фишки пропущены`);
      result.skipped.push(c.id);
      continue;
    }
    let portrait: Pending['portrait'] = null;
    if (c.image !== null) {
      const pic = await picture(path.join(sceneDir, c.image));
      if (!pic.ok) {
        say(`ошибка: «${c.name}»: картинка ${c.image}: ${pic.msg}; персонаж не создан, его фишки пропущены`);
        result.failed.push(c.id);
        continue;
      }
      portrait = { id: pic.id, bytes: pic.bytes };
    }
    const made = newCharacter(c, portrait?.id ?? null, o.hooks);
    if (!made.ok) {
      say(`ошибка: «${c.name}»: ${made.issues[0].path} ${made.issues[0].msg}; персонаж не создан, его фишки пропущены`);
      result.failed.push(c.id);
      continue;
    }
    chars.set(c.id, made.value.character);
    pending.push({ c, character: made.value.character, text: made.value.text, portrait });
  }

  // the figurines: found by character and label, else new
  const found = new Map<string, number>();
  table.tokens.forEach((t, i) => {
    const key = layoutKey(t.char, t.label);
    if (!found.has(key)) found.set(key, i);
  });
  let next: Token[] = table.tokens.slice();
  /** The figurines of the table the layout has. */
  const ofLayout = new Set<Id>();
  const ids = new Set(next.map((t) => t.id));
  /** The figurines this run adds. */
  const fresh = new Set<Id>();
  const lines: Array<{ char: Id; line: string }> = [];
  for (const t of h.layout.tokens) {
    const c = chars.get(t.char);
    if (!c) continue;
    const p = layoutPlace(t, map)!;
    const made = (id: Id): Token => ({
      id, char: c.id, p: [p[0], 0, p[1]], ry: 0, hidden: t.hidden, label: t.label, vitals: c.unique ? null : copyVitals(c.vitals),
    });
    const where = `«${nameOf(t, c)}»${t.hidden ? ' (скрыта)' : ''} — ${shown(p[0])}; ${shown(p[1])} м`;
    const at = found.get(layoutKey(t.char, t.label));
    if (at !== undefined) ofLayout.add(next[at].id);
    if (at === undefined) {
      let id = newId();
      while (ids.has(id)) id = newId();
      ids.add(id);
      next.push(made(id));
      fresh.add(id);
      result.added++;
      lines.push({ char: c.id, line: o.dry ? `будет поставлена: ${where}` : `поставлена: ${where}` });
    } else if (reset) {
      next[at] = made(next[at].id);
      result.reset++;
      lines.push({ char: c.id, line: o.dry ? `будет поставлена заново: ${where}` : `поставлена заново: ${where}` });
    } else {
      result.stayed++;
    }
  }

  // the figurines the layout does not have: an earlier layout's, or the GM's own
  const strangers = new Map<Id, string>();
  const holding = await carriers(dir, o.scene);
  if (holding === null && o.replace === true) return stop(`объекты objects/${o.scene}.json не читаются: не понять, у каких фишек что-то в руках; ничего не записано`);
  const party = new Map<Id, boolean>();
  const unread = new Set<Id>(result.failed);
  for (const t of table.tokens) {
    if (ofLayout.has(t.id)) continue;
    let pc = party.get(t.char);
    if (pc === undefined) {
      const known = chars.get(t.char) ?? await readCharacter(dir, t.char, o.hooks);
      // a player's character or companion; one that does not read may be such: its figurine stays
      pc = known === null || known.kind === 'pc' || known.owner !== null;
      if (known !== null && !chars.has(t.char)) chars.set(t.char, known);
      party.set(t.char, pc);
    }
    if (pc || t.summon !== undefined || unread.has(t.char)) continue;
    if (o.replace === true && holding?.has(t.id)) {
      say(`предупреждение: «${nameOf(t, chars.get(t.char))}» остаётся на столе: у неё в руках предмет`);
      continue;
    }
    strangers.set(t.id, nameOf(t, chars.get(t.char)));
  }
  if (strangers.size > 0 && o.replace === true) {
    next = next.filter((t) => !strangers.has(t.id));
    result.removed = strangers.size;
    for (const name of strangers.values()) say(o.dry ? `будет убрана со стола: «${name}» — её нет в раскладке` : `убрана со стола: «${name}» — её нет в раскладке`);
  } else if (strangers.size > 0) {
    say(`предупреждение: на столе есть фишки не из этой раскладки: ${strangers.size}; они остаются (сделать стол как в раскладке: --replace)`);
  }

  // the caps of the server, before anything is written
  if (next.length > LIMITS.tokens) return stop(`на столе было бы ${next.length} фигурок, а можно не больше ${LIMITS.tokens}; ничего не записано`);
  if (pending.length > 0) {
    let names: string[] = [];
    try {
      names = await readdir(path.join(dir, 'characters'));
    } catch {
      // no folder yet: no characters
    }
    const have = names.filter((n) => n.toLowerCase().endsWith('.json') && isId(n.slice(0, -5))).length;
    if (have + pending.length > LIMITS.characters) {
      return stop(`персонажей стало бы ${have + pending.length}, а сервер читает не больше ${LIMITS.characters}; ничего не записано`);
    }
  }

  // characters, written as `seed` writes them
  const lost = new Set<Id>();
  for (const { c, text, portrait } of pending) {
    const what = `«${c.name}» → characters/${c.id}.json${c.template ? ', шаблон' : ''}${portrait ? `, портрет ${portrait.id}` : ''}`;
    if (!o.dry) {
      let failure: string | null = null;
      if (portrait !== null) {
        // content-addressed: a file of that name holds these very bytes, whoever put it there
        const copy = await replaceGuarded(path.join(dir, 'assets', portrait.id), portrait.bytes, null, { tmpDir });
        if (copy.state === 'busy') failure = `портрет не скопирован: ${copy.error}`;
      }
      if (failure === null) {
        const w = await replaceGuarded(path.join(dir, 'characters', `${c.id}.json`), Buffer.from(text, 'utf8'), null, { tmpDir });
        if (w.state === 'changed') failure = `файл characters/${c.id}.json появился, пока шла работа`;
        else if (w.state === 'busy') failure = `файл не записан: ${w.error}`;
      }
      if (failure !== null) {
        say(`ошибка: «${c.name}»: ${failure}; его фишки пропущены, запустите ещё раз`);
        result.failed.push(c.id);
        lost.add(c.id);
        continue;
      }
    }
    result.created.push(c.id);
    say(o.dry ? `будет создан: ${what}` : `создан: ${what}`);
  }
  // a character that could not be written takes the figurines this run would add along
  const written = next.filter((t) => !(fresh.has(t.id) && lost.has(t.char)));
  result.added -= next.length - written.length;
  for (const l of lines) if (!lost.has(l.char)) say(l.line);
  if (result.stayed > 0) say(`на столе уже есть и не тронуты: ${result.stayed} (заново по раскладке: --reset)`);

  if (o.dry || (result.added === 0 && result.reset === 0 && result.removed === 0)) {
    result.ok = result.failed.length === 0;
    return result;
  }

  // the table, written as the server writes it
  const clock = o.clock ?? Date.now;
  let rev = 0;
  const env: StoreEnv = {
    campaignDir: dir, tmpDir, backups: openBackups(path.join(dir, 'backups'), clock), clock, nextRev: () => ++rev, log: say, pollMs: 0,
  };
  if (reset && disk.state === 'ok') {
    try {
      result.backup = await env.backups.keep('tables', o.scene, disk.bytes, 'replaced');
    } catch (e) {
      return stop(`копия стола не сохранена (${e instanceof Error ? e.message : String(e)}): стол не тронут`);
    }
  }
  let owned;
  try {
    owned = await openOwned<TableFile>({
      file: tableFile, maxBytes: LIMITS.fileBytes.table, collection: 'tables', id: o.scene, backups: true,
      parse: (raw) => parseTableFile(raw, o.scene), print: printTable, empty: () => ({ scene: o.scene, tokens: [] }), minGapMs: 1000,
    }, env, () => {});
  } catch (e) {
    return stop(e instanceof Error ? e.message : String(e));
  }
  if (owned.corrupt) return stop(`стол tables/${o.scene}.json не читается: он не тронут`);
  const now = owned.file.get();
  if (printTable(now) !== printTable(table)) return stop(`стол tables/${o.scene}.json изменился, пока шла работа: запустите ещё раз`);
  const value: TableFile = { scene: o.scene, tokens: written };
  if (now.turn !== undefined && now.turn !== null) value.turn = now.turn;
  await owned.file.set(value, { soon: true });
  await owned.file.flush();
  const text = printTable(value);
  const after = await readCapped(tableFile, LIMITS.fileBytes.table);
  if (after.state !== 'ok' || after.bytes.toString('utf8') !== text) {
    return stop(`стол tables/${o.scene}.json не записан${after.state === 'busy' ? `: ${after.error}` : ''}: файл занят другой программой? Запустите ещё раз`);
  }
  result.ok = result.failed.length === 0;
  return result;
}

/** The names of the .json files of a folder; none when there is no such folder. */
const jsonIn = async (dir: string): Promise<string[]> => (await readdir(dir).catch((): string[] => [])).filter((n) => n.endsWith('.json'));

/**
 * The example scene of a fresh copy opens with its figurines and the drawing beside its map (sketch.json), before the
 * server takes the campaign. Only while the campaign has no character and the scene never had a table: a table the GM
 * has cleared is a file without figurines and stays as he left it. True when they were put.
 */
export async function firstLayout(o: Pick<PlaceOptions, 'scene' | 'scenesDir' | 'dir' | 'hooks' | 'log' | 'probe'>): Promise<boolean> {
  const sceneDir = path.join(o.scenesDir, o.scene);
  if (!existsSync(path.join(sceneDir, LAYOUT_FILE)) || existsSync(path.join(o.dir, 'tables', `${o.scene}.json`))) return false;
  if ((await jsonIn(path.join(o.dir, 'characters'))).length > 0) return false;
  const lines: string[] = [];
  const r = await placeLayout({ ...o, dry: false, reset: false, log: (line) => lines.push(line) });
  if (!r.ok) for (const line of lines) o.log(line);
  const drawn = path.join(o.dir, 'sketches', `${o.scene}.json`);
  if (r.ok && existsSync(path.join(sceneDir, 'sketch.json')) && !existsSync(drawn)) {
    await mkdir(path.dirname(drawn), { recursive: true });
    await copyFile(path.join(sceneDir, 'sketch.json'), drawn);
  }
  return r.ok;
}
