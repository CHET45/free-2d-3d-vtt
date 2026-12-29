// The campaign check and the canonical form, for the command line. Every file is read with exactly the functions
// and hooks the server reads it with; the report is one line per issue, `file:line:col pointer [code] msg`, with a
// hint on an indented second line (VL4).

import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { effectiveStatus } from '../shared/approval.ts';
import { isPlainObject } from '../shared/checkers.ts';
import type { Encounter } from '../shared/encounter.ts';
import type { SchemaHooks } from '../shared/hooks.ts';
import { ASSET_RE, assetKind, isId, nameKey } from '../shared/ids.ts';
import type { Issue, Result } from '../shared/issue.ts';
import { locate } from '../shared/json-locate.ts';
import { LIMITS } from '../shared/limits.ts';
import { SCHEMA } from '../shared/migrate.ts';
import type { Ability, AssetId, Character, Collection, LibraryItem } from '../shared/model.ts';
import { printLibraryItem } from '../shared/objects/library.ts';
import { ORDER, printAbility, printCharacter, printEncounter, printJson, printPlayers, printSettings, printTable } from '../shared/stable-json.ts';
import {
  decodeJsonText, parseAbilityFile, parseAssetIndex, parseCharacterFile, parseEncounterFile, parseObjectsFile, parsePlayersFile, parseSettingsFile, parseTableFile,
} from '../shared/validate.ts';
import type { RefCtx } from '../shared/validate.ts';
import { parseLibraryBytes } from './library.ts';
import { readCapped, replaceGuarded, sha256 } from './store/atomic.ts';
import { parseStored } from './store/collection.ts';

export interface CheckFile { file: string; issues: Issue[] }
export interface CheckReport { files: CheckFile[]; checked: number; errors: number; warnings: number }

type Kind = 'settings' | 'players' | 'characters' | 'abilities' | 'tables' | 'objects' | 'library' | 'encounters' | 'assetIndex';

interface Target { file: string; kind: Kind; id: string }

/** The folders of the campaign that hold one file per id or per scene, in the order the check reads them. */
const FOLDERS = ['characters', 'abilities', 'tables', 'objects', 'library', 'encounters'] as const;

const CAP: Record<Kind, number> = {
  settings: LIMITS.fileBytes.settings,
  players: LIMITS.fileBytes.players,
  characters: LIMITS.fileBytes.characters,
  abilities: LIMITS.fileBytes.abilities,
  tables: LIMITS.fileBytes.table,
  objects: LIMITS.fileBytes.objects,
  library: LIMITS.fileBytes.library,
  encounters: LIMITS.fileBytes.encounters,
  assetIndex: LIMITS.fileBytes.assetIndex,
};
// the library is no collection: it has its own version and its own reader
const COLLECTION: Record<Exclude<Kind, 'library'>, Collection> = {
  settings: 'settings', players: 'players', characters: 'characters', abilities: 'abilities', tables: 'tables', objects: 'objects', encounters: 'encounters', assetIndex: 'assets',
};

const error = (path: string, code: Issue['code'], msg: string): Issue => ({ path, code, msg, level: 'error' });
const NAME_RULE = 'имя файла должно быть id: строчные латинские буквы, цифры и дефис, например bolotnik-2.json';

/** What a path inside the campaign folder is; null for anything else. */
function classify(dir: string, file: string): Target | null {
  const rel = path.relative(dir, file).split(path.sep);
  if (rel.length === 1 && rel[0] === 'settings.json') return { file, kind: 'settings', id: 'settings' };
  if (rel.length === 1 && rel[0] === 'players.json') return { file, kind: 'players', id: 'players' };
  if (rel.length === 2 && rel[0] === 'assets' && rel[1] === 'index.json') return { file, kind: 'assetIndex', id: 'index' };
  const folder = FOLDERS.find((f) => f === rel[0]);
  if (rel.length === 2 && folder !== undefined && rel[1].toLowerCase().endsWith('.json')) {
    return { file, kind: folder, id: rel[1].slice(0, -'.json'.length) };
  }
  return null;
}

async function namesIn(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

/** Every file the server would read, in a fixed order. */
async function allTargets(dir: string): Promise<Target[]> {
  const out: Target[] = [];
  const top = await namesIn(dir);
  if (top.includes('settings.json')) out.push({ file: path.join(dir, 'settings.json'), kind: 'settings', id: 'settings' });
  if (top.includes('players.json')) out.push({ file: path.join(dir, 'players.json'), kind: 'players', id: 'players' });
  for (const kind of FOLDERS) {
    for (const name of await namesIn(path.join(dir, kind))) {
      if (name.toLowerCase().endsWith('.json')) out.push({ file: path.join(dir, kind, name), kind, id: name.slice(0, -'.json'.length) });
    }
  }
  if ((await namesIn(path.join(dir, 'assets'))).includes('index.json')) out.push({ file: path.join(dir, 'assets', 'index.json'), kind: 'assetIndex', id: 'index' });
  return out;
}

/** What other files say: which ids have a file, which asset files exist, what every character is called. */
interface Context { refs: RefCtx; characters: Set<string>; names: Map<string, string[]> }

async function contextOf(dir: string): Promise<Context> {
  const ids = async (kind: string) =>
    new Set((await namesIn(path.join(dir, kind))).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter(isId));
  const abilities = await ids('abilities');
  const characters = await ids('characters');
  const assets = new Set((await namesIn(path.join(dir, 'assets'))).filter((n) => ASSET_RE.test(n)));
  const names = new Map<string, string[]>();
  for (const id of characters) {
    const r = await readCapped(path.join(dir, 'characters', `${id}.json`), LIMITS.fileBytes.characters);
    if (r.state !== 'ok') continue;
    const decoded = decodeJsonText(r.bytes, LIMITS.fileBytes.characters);
    const name = decoded.ok && typeof decoded.value.name === 'string' ? nameKey(decoded.value.name) : '';
    if (name !== '') names.set(name, [...(names.get(name) ?? []), id]);
  }
  return {
    refs: {
      asset: (id: AssetId) => (assets.has(id) ? assetKind(id) : null),
      ability: (id) => abilities.has(id),
      character: (id) => characters.has(id),
    },
    characters,
    names,
  };
}

/** `old`: the file is of an older version than the code writes (read migrated). */
type Parsed = { ok: true; value: unknown; text: string; bytes: Buffer; issues: Issue[]; old: boolean } | { ok: false; issues: Issue[] };

/** One file as the server reads it, with the warnings only the check adds. */
async function read(t: Target, hooks: SchemaHooks, ctx: Context): Promise<Parsed> {
  if ((t.kind === 'characters' || t.kind === 'abilities' || t.kind === 'library' || t.kind === 'encounters') && !isId(t.id)) return { ok: false, issues: [error('', 'name', NAME_RULE)] };
  const r = await readCapped(t.file, CAP[t.kind]);
  if (r.state === 'missing') return { ok: false, issues: [error('', 'missing', `файла нет: ${t.file}`)] };
  if (r.state === 'busy') return { ok: false, issues: [error('', 'missing', `файл не прочитать: ${r.error}`)] };
  if (r.state === 'too-big') return { ok: false, issues: [error('', 'size', `файл слишком большой: ${r.size} байт, можно не больше ${CAP[t.kind]}`)] };
  const parse = (raw: Record<string, unknown>): Result<unknown> => {
    switch (t.kind) {
      case 'settings': return parseSettingsFile(raw);
      case 'players': return parsePlayersFile(raw);
      case 'characters': return parseCharacterFile(raw, t.id, hooks, ctx.refs);
      case 'abilities': return parseAbilityFile(raw, t.id, hooks, ctx.refs);
      case 'tables': return parseTableFile(raw, t.id, ctx.refs);
      case 'objects': return parseObjectsFile(raw, t.id, ctx.refs);
      case 'encounters': return parseEncounterFile(raw, t.id, ctx.refs);
      default: return parseAssetIndex(raw);
    }
  };
  const stored = t.kind === 'library' ? parseLibraryBytes(r.bytes, t.id) : parseStored(r.bytes, CAP[t.kind], COLLECTION[t.kind], parse);
  const text = new TextDecoder().decode(r.bytes);
  if (!stored.ok) {
    // a file refused before its fields were read, a newer version say, still shows where the pointer is
    return {
      ok: false,
      issues: stored.issues.map((i) => {
        if (i.line !== undefined || i.path === '') return i;
        const at = locate(text, i.path);
        return at ? { ...i, line: at.line, col: at.col } : i;
      }),
    };
  }
  const issues = [...stored.warnings];
  const extra = (pointer: string, msg: string) => {
    const at = locate(text, pointer);
    issues.push({ path: pointer, code: 'invariant', msg, level: 'warn', ...(at ? { line: at.line, col: at.col } : {}) });
  };
  if (t.kind === 'characters') {
    const c = stored.value as Character;
    const same = (ctx.names.get(nameKey(c.name)) ?? []).filter((id) => id !== t.id);
    if (same.length > 0) extra('/name', `то же имя у персонажа ${same.join(', ')}`);
  }
  if (t.kind === 'abilities' && effectiveStatus(stored.value as Ability) === 'changed') extra('/approvedTag', 'изменена после проверки');
  const old = t.kind !== 'library' && 'from' in stored && stored.from < SCHEMA[COLLECTION[t.kind]];
  return { ok: true, value: stored.value, text, bytes: r.bytes, issues, old };
}

function targetsOf(dir: string, paths: string[]): Array<Target | CheckFile> {
  return paths.map((p) => {
    // from the current folder first; a relative path that does not land in the campaign is tried from the campaign
    const fromHere = path.resolve(p);
    // the guides say campaign/abilities/x.json wherever the campaign lies
    const fromCampaign = path.isAbsolute(p) ? null : path.resolve(dir, p.replace(/^campaign[\\/]/, ''));
    const file = classify(dir, fromHere) || fromCampaign === null || !classify(dir, fromCampaign) ? fromHere : fromCampaign;
    return classify(dir, file) ?? { file, issues: [error('', 'name', 'этот файл не из папки кампании: settings.json, players.json, characters/, abilities/, tables/, objects/, library/, encounters/ или assets/index.json')] };
  });
}

const isTarget = (t: Target | CheckFile): t is Target => 'kind' in t;

export async function checkCampaign(dir: string, hooks: SchemaHooks, paths?: string[]): Promise<CheckReport> {
  const root = path.resolve(dir);
  const ctx = await contextOf(root);
  const list = paths && paths.length > 0 ? targetsOf(root, paths) : await allTargets(root);
  const files: CheckFile[] = [];
  for (const t of list) {
    const issues = isTarget(t) ? (await read(t, hooks, ctx)).issues : t.issues;
    if (issues.length > 0) files.push({ file: t.file, issues });
  }
  const all = files.flatMap((f) => f.issues);
  return {
    files,
    checked: list.length,
    errors: all.filter((i) => i.level === 'error').length,
    warnings: all.filter((i) => i.level !== 'error').length,
  };
}

export function formatReport(r: CheckReport, cwd: string): string {
  const lines: string[] = [];
  for (const f of r.files) {
    const rel = path.relative(cwd, f.file).split(path.sep).join('/');
    for (const i of f.issues) {
      const at = i.line !== undefined ? `:${i.line}:${i.col ?? 1}` : '';
      lines.push(`${rel}${at}${i.path === '' ? '' : ` ${i.path}`} [${i.code}] ${i.msg}`);
      if (i.hint !== undefined) lines.push(`    ${i.hint}`);
    }
  }
  lines.push(`Проверено файлов: ${r.checked}. Ошибок: ${r.errors}. Предупреждений: ${r.warnings}.`);
  return lines.join('\n');
}

function canonical(kind: Kind, value: unknown, hooks: SchemaHooks): string {
  switch (kind) {
    case 'settings': return printSettings(value as Parameters<typeof printSettings>[0]);
    case 'players': return printPlayers(value as Parameters<typeof printPlayers>[0]);
    case 'characters': return printCharacter(value as Character);
    case 'abilities': return printAbility(value as Ability, hooks);
    case 'tables': return printTable(value as Parameters<typeof printTable>[0]);
    case 'encounters': return printEncounter(value as Encounter);
    case 'library': return printLibraryItem(value as LibraryItem);
    default: return printJson({ v: SCHEMA.assets, ...(isPlainObject(value) ? value : {}) }, ORDER.assetIndex);
  }
}

/**
 * Rewrites valid files in canonical form, the only way a file is reformatted without a change of meaning.
 * `check`: only names the files that are not canonical. It writes like any outside editor, so it works while
 * the server runs: a temporary file in .runtime/tmp, renamed over the file only if nobody changed it meanwhile.
 */
export async function formatFiles(
  dir: string, hooks: SchemaHooks, paths: string[], o: { check?: boolean; older?: string[] } = {},
): Promise<{ rewritten: string[]; failed: CheckFile[] }> {
  const root = path.resolve(dir);
  const ctx = await contextOf(root);
  const list = paths.length > 0 ? targetsOf(root, paths) : await allTargets(root);
  const rewritten: string[] = [];
  const failed: CheckFile[] = [];
  for (const t of list) {
    if (!isTarget(t)) {
      failed.push(t);
      continue;
    }
    // the state file of the objects is the server's own: its layout follows the journal, never a reformat
    if (t.kind === 'objects') continue;
    const r = await read(t, hooks, ctx);
    if (!r.ok) {
      failed.push({ file: t.file, issues: r.issues.filter((i) => i.level === 'error') });
      continue;
    }
    // a file of an older version is moved to the new one by `migrate`, which keeps the old bytes and reports the numbers;
    // `o.older` collects them
    if (r.old) {
      o.older?.push(t.file);
      continue;
    }
    const text = canonical(t.kind, r.value, hooks);
    if (text === r.text && r.bytes.length === Buffer.byteLength(text)) continue;
    if (o.check) {
      rewritten.push(t.file);
      continue;
    }
    const w = await replaceGuarded(t.file, Buffer.from(text, 'utf8'), sha256(r.bytes), { tmpDir: path.join(root, '.runtime', 'tmp') });
    if (w.state === 'written') rewritten.push(t.file);
    else failed.push({ file: t.file, issues: [error('', 'missing', w.state === 'busy' ? `файл не записан: ${w.error}` : 'файл изменился, пока его читали: запустите ещё раз')] });
  }
  return { rewritten, failed };
}
