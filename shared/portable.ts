// A self-contained, versioned character file for the standalone workshop.
// Version 2 is a zip archive <id>.character.zip: character.json (no media inside), media/<asset id>, the guide for a player's
// AI. Version 1 is the old .jjk.json with media as base64; it still opens. In memory media stay base64 either way.

import { isPlainObject } from './checkers.ts';
import { isId, nameKey, slugify } from './ids.ts';
import type { Issue, Result } from './issue.ts';
import { knownAbilities } from './item-abilities.ts';
import { LIMITS } from './limits.ts';
import { migrate, SCHEMA } from './migrate.ts';
import { defaultSettings } from './model.ts';
import type { Ability, AssetId, Character, Collection, Id } from './model.ts';
import { PORTABLE_LIMITS, portableAssetBytes, readMediaFiles, readPortableAssets, SHEET_ASSETS_MAX } from './portable-assets.ts';
import type { PortableAsset } from './portable-assets.ts';
import { abilityForPortable, characterForPortable } from './portable-fields.ts';
import { readPortableThings, THINGS_MAX } from './portable-things.ts';
import type { PortableThing } from './portable-things.ts';
import { HOOKS } from './schema.ts';
import { readsVis } from './sheet.ts';
import { decodeJsonText, parseAbilityFile, parseCharacterFile, parseSettingsFile } from './validate.ts';
import { readZip, writeZip } from './zip.ts';
import type { ZipEntry } from './zip.ts';

export { PORTABLE_LIMITS, PORTABLE_MIME, portableAssetBytes } from './portable-assets.ts';
export type { PortableAsset } from './portable-assets.ts';
export { abilityForPortable, characterForPortable } from './portable-fields.ts';
export { thingItem, THINGS_MAX } from './portable-things.ts';
export type { PortableThing } from './portable-things.ts';

/** The file name of the guide for a player's AI, in the archive and next to exports. */
export const AI_GUIDE_NAME = 'ИНСТРУКЦИЯ-ДЛЯ-ИИ.md'; // lang: as is
/** The same of the guide in English; an archive may hold either. */
export const AI_GUIDE_NAME_EN = 'GUIDE-FOR-AI.md';
/** The character's file inside the archive. */
export const ARCHIVE_JSON = 'character.json';

export interface PortableCharacter {
  format: 'jjk-character';
  version: 2;
  character: Character;
  abilities: Ability[];
  assets: PortableAsset[];
  statLabels: string[];
  /** The GM of the table typed these names (CampaignSettings.statLabelsOwn): every page shows them as typed. */
  statLabelsOwn?: true;
  /** The things for «Созидание»: the catalog for a character with the technique and the player's own; only the archive carries them. */
  things: PortableThing[];
}

const FORMAT = 'jjk-character' as const;
const VERSION = 2 as const;
const ENCODER = new TextEncoder();
const ENVELOPE_V1 = new Set(['format', 'version', 'character', 'abilities', 'assets', 'statLabels', 'statLabelsOwn']);
const ENVELOPE_V2 = new Set(['format', 'version', 'character', 'abilities', 'media', 'statLabels', 'statLabelsOwn', 'things']);
/** Files of an archive: the JSON, the guide, the media of a sheet and of every thing, and a few stray ones to report. */
const ARCHIVE_ENTRIES = 2 + SHEET_ASSETS_MAX + THINGS_MAX + 16;
type Ref<T> = { id: T; path: string };

function assetRefs(character: Character, things: PortableThing[] = []): Ref<AssetId>[] {
  const refs: Ref<AssetId>[] = [];
  const add = (id: AssetId | null, path: string) => {
    if (id !== null) refs.push({ id, path: '/character' + path });
  };
  add(character.portrait, '/portrait');
  add(character.look.image, '/look/image');
  add(character.look.model, '/look/model');
  const owner = character.owner === null ? null : nameKey(character.owner);
  character.records.people.forEach((person, i) => {
    if (readsVis(person, 'sheet', owner)) add(person.portrait, '/records/people/' + i + '/portrait');
  });
  things.forEach((thing, i) => { if (thing.model !== undefined) refs.push({ id: thing.model, path: '/things/' + i + '/model' }); });
  return refs;
}

/** The workshop's FX catalogue has no media parameters, so asset references come from the sheet and the things. */
export function portableAssetIds(character: Character, _abilities?: Ability[], things: PortableThing[] = []): AssetId[] {
  return [...new Set(assetRefs(character, things).map(({ id }) => id))];
}

/** The abilities on the sheet and those the owner's items give. Lasting-effect targets keep their IDs. */
export function portableAbilityIds(character: Character, _abilities?: Ability[]): Id[] {
  return knownAbilities(character);
}

export function makePortable(
  character: Character,
  abilities: Ability[],
  assets: PortableAsset[],
  statLabels = defaultSettings().statLabels,
  things: PortableThing[] = [],
  gmOnly?: (id: Id) => boolean,
  statLabelsOwn = false,
): PortableCharacter {
  const sheet = characterForPortable(character, gmOnly);
  const wantedAbilities = new Set(portableAbilityIds(sheet));
  const wantedAssets = new Set(portableAssetIds(sheet, undefined, things));
  return {
    format: FORMAT,
    version: VERSION,
    character: sheet,
    abilities: abilities.filter((a) => wantedAbilities.has(a.id)).map(abilityForPortable),
    assets: assets.filter((a) => wantedAssets.has(a.id)).map(({ id, name, mime, data }) => ({ id, name, mime, data })),
    statLabels: [...statLabels],
    ...(statLabelsOwn ? { statLabelsOwn: true as const } : {}),
    things: things.map((t) => ({ ...t })),
  };
}

/** The character and its abilities as a file carries them: required in-memory GM defaults are left out. */
function wireBody(bundle: PortableCharacter) {
  const made = makePortable(bundle.character, bundle.abilities, bundle.assets, bundle.statLabels, bundle.things, undefined, bundle.statLabelsOwn === true);
  const { gmNotes: _gmNotes, ...sheet } = made.character;
  return {
    made,
    character: { v: SCHEMA.characters, ...sheet },
    abilities: made.abilities.map(({ source: _source, gmNotes: _notes, status: _status, remarks: _remarks, ...a }) => ({ v: SCHEMA.abilities, ...a })),
  };
}

/** The old file .jjk.json (version 1, media as base64). It cannot carry things of «Созидание». */
export function printPortable(bundle: PortableCharacter): string {
  if (bundle.things.length > 0) throw new Error('Вещи для Созидания сохраняются только в архиве .character.zip');
  const { made, character, abilities } = wireBody(bundle);
  const text = JSON.stringify({
    format: FORMAT, version: 1, character, abilities, assets: made.assets, statLabels: made.statLabels,
    ...(made.statLabelsOwn ? { statLabelsOwn: true } : {}),
  }) + '\n';
  if (text.length > PORTABLE_LIMITS.file || ENCODER.encode(text).length > PORTABLE_LIMITS.file) {
    throw new Error('Файл персонажа больше 96 МиБ');
  }
  return text;
}

/** The archive <id>.character.zip; `extra` adds files beside character.json, such as the guide. */
export function packPortable(bundle: PortableCharacter, extra: ZipEntry[] = []): Uint8Array<ArrayBuffer> {
  const { made, character, abilities } = wireBody(bundle);
  const json = JSON.stringify({
    format: FORMAT, version: VERSION, character, abilities,
    media: made.assets.map(({ id, name }) => ({ id, name })),
    statLabels: made.statLabels,
    ...(made.statLabelsOwn ? { statLabelsOwn: true } : {}),
    ...(made.things.length > 0 ? { things: made.things } : {}),
  }, null, 1) + '\n';
  const zip = writeZip([
    { name: ARCHIVE_JSON, bytes: ENCODER.encode(json) },
    ...made.assets.map((asset) => ({ name: 'media/' + asset.id, bytes: portableAssetBytes(asset) })),
    ...extra,
  ]);
  if (zip.length > PORTABLE_LIMITS.file) throw new Error('Архив персонажа больше 96 МиБ');
  return zip;
}

function fail(out: Issue[], path: string, code: Issue['code'], msg: string): void {
  out.push({ path, code, msg, level: 'error' });
}

function collect<T>(result: Result<T>, path: string, out: Issue[]): T | null {
  for (const issue of result.ok ? result.warnings : result.issues) {
    const msg = issue.code === 'unknown-key' && issue.level === 'warn' ? 'неизвестное поле пропущено' : issue.msg;
    out.push({ ...issue, path: path + issue.path, msg });
  }
  return result.ok ? result.value : null;
}

function readFile<T>(
  kind: Extract<Collection, 'characters' | 'abilities'>,
  source: unknown,
  path: string,
  out: Issue[],
  parse: (raw: unknown, id: Id, hooks: typeof HOOKS) => Result<T>,
  legacy = false,
): T | null {
  if (!isPlainObject(source)) {
    fail(out, path, 'type', 'ожидался объект');
    return null;
  }
  let id = source.id;
  if (legacy && id === undefined && typeof source.name === 'string') {
    const suggested = slugify(source.name);
    id = isId(suggested) ? suggested : 'character';
    out.push({ path: path + '/id', code: 'missing', msg: `в старом листе нет id, выбран ${id}`, level: 'warn' });
  }
  if (!isId(id)) {
    fail(out, path + '/id', 'format', 'недопустимый id');
    return null;
  }
  let size: number;
  try {
    size = ENCODER.encode(JSON.stringify(source)).length;
  } catch {
    fail(out, path, 'format', 'слишком глубокая вложенность JSON');
    return null;
  }
  if (size > LIMITS.fileBytes[kind]) {
    fail(out, path, 'size', `определение больше ${LIMITS.fileBytes[kind]} байт`);
    return null;
  }
  const migrated = migrate(kind, source);
  if (!migrated.ok) {
    out.push({ ...migrated.issue, path: path + migrated.issue.path });
    return null;
  }
  return collect(parse(migrated.raw, id, HOOKS), path, out);
}

function checkRefs<T extends { id: Id }>(
  refs: Ref<Id>[], definitions: T[], path: string, noun: string, out: Issue[], legacy: boolean, allowed: readonly Id[] = [],
): void {
  const given = new Set(definitions.map(({ id }) => id));
  const wanted = new Set([...refs.map(({ id }) => id), ...allowed]);
  for (const ref of refs) {
    if (given.has(ref.id)) continue;
    const msg = `отсутствует ${noun} ${ref.id}`;
    out.push({
      path: ref.path, code: 'ref', level: legacy ? 'warn' : 'error',
      msg: legacy ? `${msg} — нужен новый экспорт из игрового стола` : msg,
    });
  }
  definitions.forEach(({ id }, i) => {
    if (!wanted.has(id)) fail(out, path + '/' + i + '/id', 'ref', `на этот ресурс нет ссылки: ${id}`);
  });
}

/** The members both versions share, read after the envelope. `assetsAt` is where the version keeps its media list. */
function readBody(
  raw: Record<string, unknown>, legacy: boolean, assets: PortableAsset[], things: PortableThing[],
  envelope: Set<string> | null, assetsAt: string, out: Issue[],
): Result<PortableCharacter> {
  const c = readFile('characters', legacy ? raw : raw.character, '/character', out, parseCharacterFile, legacy);
  const character = c === null ? null : characterForPortable(c);
  const abilities: Ability[] = [];
  let statLabels = defaultSettings().statLabels;
  if (!legacy) {
    const ids = new Set<Id>();
    if (!Array.isArray(raw.abilities)) fail(out, '/abilities', 'type', 'ожидался список способностей');
    else if (raw.abilities.length > LIMITS.abilitiesPerChar + LIMITS.items) fail(out, '/abilities', 'count', 'слишком много определений способностей');
    else for (const [i, entry] of raw.abilities.entries()) {
      const path = '/abilities/' + i;
      const a = readFile('abilities', entry, path, out, parseAbilityFile);
      if (a === null) continue;
      if (ids.has(a.id)) fail(out, path + '/id', 'id', 'id способности встречается дважды');
      ids.add(a.id);
      abilities.push(abilityForPortable(a));
    }
    if (!Object.hasOwn(raw, 'statLabels')) fail(out, '/statLabels', 'missing', 'нет названий характеристик');
    else statLabels = collect(parseSettingsFile({ statLabels: raw.statLabels }), '', out)?.statLabels ?? statLabels;
    // the mark is `true` or absent; anything else is a spoiled file, and the names are read as nobody's own
    if (Object.hasOwn(raw, 'statLabelsOwn') && raw.statLabelsOwn !== true) {
      out.push({ path: '/statLabelsOwn', code: 'type', msg: 'поле пропущено: ожидалось true', level: 'warn' });
    }
  }
  if (envelope !== null) {
    for (const key of Object.keys(raw)) {
      if (!envelope.has(key)) {
        out.push({ path: '/' + key.replace(/~/g, '~0').replace(/\//g, '~1'), code: 'unknown-key',
          msg: 'неизвестное поле пропущено', level: 'warn' });
      }
    }
  }
  if (character !== null && !out.some((i) => i.level === 'error')) {
    checkRefs(assetRefs(character, things), assets, assetsAt, 'файл', out, legacy);
    const assigned = character.abilities.map((id, i) => ({ id, path: '/character/abilities/' + i }));
    // the definition an item needs may be missing: older archives never carried one
    checkRefs(assigned, abilities, '/abilities', 'способность', out, legacy, portableAbilityIds(character));
  }
  if (character === null || out.some((i) => i.level === 'error')) return { ok: false, issues: out };
  return { ok: true, value: { format: FORMAT, version: VERSION, character, abilities, assets, statLabels, ...(!legacy && raw.statLabelsOwn === true ? { statLabelsOwn: true as const } : {}), things }, warnings: out };
}

/** The old file .jjk.json, or a sheet file of the table without an envelope. */
export function readPortable(text: string): Result<PortableCharacter> {
  if (text.length > PORTABLE_LIMITS.file) {
    return { ok: false, issues: [{ path: '', code: 'size', level: 'error', msg: 'Файл персонажа больше 96 МиБ' }] };
  }
  const decoded = decodeJsonText(ENCODER.encode(text), PORTABLE_LIMITS.file);
  if (!decoded.ok) return decoded;
  const raw = decoded.value;
  const out: Issue[] = [];
  const legacy = !Object.hasOwn(raw, 'format') && !Object.hasOwn(raw, 'character');
  if (!legacy && raw.format !== FORMAT) fail(out, '/format', 'format', 'неизвестный формат файла персонажа');
  else if (!legacy && raw.version === VERSION) fail(out, '/version', 'version', 'это character.json из архива: откройте весь архив .character.zip');
  else if (!legacy && raw.version !== 1) fail(out, '/version', 'version', 'эта мастерская читает файлы персонажа версий 1 и 2');
  if (out.length > 0) return { ok: false, issues: out };
  const assets = legacy ? [] : readPortableAssets(raw.assets, out);
  return readBody(raw, legacy, assets, [], legacy ? null : ENVELOPE_V1, '/assets', out);
}

/** What a Mac adds when it packs a folder: not the player's, nothing to tell. */
const macJunk = (name: string) => name.startsWith('__MACOSX/') || /(^|\/)(\.DS_Store|\._[^/]*)$/.test(name);

/** The member `format` and `version` of a JSON file, or null when it is not a character file. */
function characterKind(bytes: Uint8Array): number | null {
  const decoded = decodeJsonText(bytes, PORTABLE_LIMITS.file);
  if (!decoded.ok || decoded.value.format !== FORMAT) return null;
  return typeof decoded.value.version === 'number' ? decoded.value.version : 0;
}

/** «media/ (12 файлов), character (1).json, Инструкция.md» — what the player sees of an archive with no character. */
function contents(files: Map<string, Uint8Array>): string {
  const shown = new Map<string, number>();
  for (const name of files.keys()) {
    if (macJunk(name)) continue;
    const key = name.includes('/') ? name.slice(0, name.indexOf('/') + 1) : name;
    shown.set(key, (shown.get(key) ?? 0) + 1);
  }
  if (shown.size === 0) return 'архив пустой';
  const list = [...shown].map(([key, n]) => (key.endsWith('/') ? `папка ${key} (файлов: ${n})` : key));
  // several stand each on a line of its own, where a page in another language finds them (shared/i18n.ts `heard`)
  if (list.length > 10) list.splice(10, list.length, `и ещё ${list.length - 10}`);
  const names = list.length > 1 ? `\n${list.join('\n')}` : list[0];
  return `в архиве лежат: ${names}`;
}

type Home = { files: Map<string, Uint8Array> } | { old: Uint8Array } | { inner: Uint8Array } | { error: string };

/**
 * Where the character of the archive lies. The archive of the workshop has character.json at its top; a player may
 * have packed the unpacked folder again (every file one folder deeper), renamed the file (his AI gives back
 * «character (1).json»), packed the old .jjk.json, or packed the archive itself into another. The character is
 * found by its content: the one JSON file of format jjk-character, whose folder is read as the archive's top.
 */
function findHome(files: Map<string, Uint8Array>): Home {
  if (files.has(ARCHIVE_JSON)) return { files };
  const found: { name: string; version: number }[] = [];
  for (const [name, bytes] of files) {
    if (macJunk(name) || !name.toLowerCase().endsWith('.json')) continue;
    const version = characterKind(bytes);
    if (version !== null) found.push({ name, version });
  }
  const current = found.filter((f) => f.version === VERSION);
  if (current.length > 1) {
    return { error: `в архиве несколько персонажей: ${current.map((f) => f.name).join(', ')}. Оставьте в архиве одного` };
  }
  if (current.length === 1) {
    const home = current[0].name;
    const folder = home.slice(0, home.lastIndexOf('/') + 1);
    const inner = new Map<string, Uint8Array>();
    for (const [name, bytes] of files) {
      if (!name.startsWith(folder)) continue;
      inner.set(name === home ? ARCHIVE_JSON : name.slice(folder.length), bytes);
    }
    return { files: inner };
  }
  if (found.length === 1) return { old: files.get(found[0].name)! };
  const zips = [...files.keys()].filter((name) => !macJunk(name) && name.toLowerCase().endsWith('.zip'));
  if (zips.length === 1) return { inner: files.get(zips[0])! };
  return { error: `в архиве нет персонажа (файла ${ARCHIVE_JSON}); ${contents(files)}` };
}

/** The archive <id>.character.zip. */
export async function unpackPortable(bytes: Uint8Array, depth = 0): Promise<Result<PortableCharacter>> {
  const zip = await readZip(bytes, { entries: ARCHIVE_ENTRIES, bytes: PORTABLE_LIMITS.file });
  if (!zip.ok) return zip;
  const home = findHome(zip.value);
  if ('error' in home) return { ok: false, issues: [{ path: '', code: 'missing', level: 'error', msg: home.error }] };
  if ('old' in home) return readPortable(new TextDecoder().decode(home.old));
  if ('inner' in home) {
    if (depth > 0) return { ok: false, issues: [{ path: '', code: 'missing', level: 'error', msg: 'в архиве нет персонажа, только архив в архиве' }] };
    return unpackPortable(home.inner, depth + 1);
  }
  const files = home.files;
  const json = files.get(ARCHIVE_JSON)!;
  const decoded = decodeJsonText(json, PORTABLE_LIMITS.file);
  if (!decoded.ok) return { ok: false, issues: decoded.issues.map((i) => ({ ...i, msg: ARCHIVE_JSON + ': ' + i.msg })) };
  const raw = decoded.value;
  const out: Issue[] = [];
  if (raw.format !== FORMAT) fail(out, '/format', 'format', 'неизвестный формат файла персонажа');
  else if (raw.version !== VERSION) fail(out, '/version', 'version', 'в архиве ожидается файл персонажа версии 2');
  if (Object.hasOwn(raw, 'assets')) fail(out, '/assets', 'format', 'в архиве картинки и модели лежат файлами в папке media, а не в поле assets');
  if (out.length > 0) return { ok: false, issues: out };

  const assets = readMediaFiles(raw.media, files, out, SHEET_ASSETS_MAX + THINGS_MAX);
  const listed = new Set(Array.isArray(raw.media) ? raw.media.map((m: unknown) => (isPlainObject(m) ? 'media/' + String(m.id) : '')) : []);
  for (const name of files.keys()) {
    if (name === ARCHIVE_JSON || name === AI_GUIDE_NAME || name === AI_GUIDE_NAME_EN || listed.has(name)) continue;
    if (macJunk(name)) continue;
    if (name.startsWith('media/')) fail(out, '/' + name, 'ref', 'этого файла нет в списке media');
    else out.push({ path: '/' + name, code: 'unknown-key', level: 'warn', msg: 'файл в архиве пропущен' });
  }
  const things = readPortableThings(raw.things, out);
  return readBody(raw, false, assets, things, ENVELOPE_V2, '/media', out);
}

/** What the workshop's file picker and the import command open: the archive (it starts «PK») or the old .jjk.json. */
export function readPortableFile(bytes: Uint8Array): Promise<Result<PortableCharacter>> {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return unpackPortable(bytes);
  if (bytes.length > PORTABLE_LIMITS.file) {
    return Promise.resolve({ ok: false, issues: [{ path: '', code: 'size', level: 'error', msg: 'Файл персонажа больше 96 МиБ' }] });
  }
  return Promise.resolve(readPortable(new TextDecoder().decode(bytes)));
}
