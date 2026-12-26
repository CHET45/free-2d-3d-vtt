import { syncAssigned } from '../../shared/bar.ts';
import { defaultLook } from '../../shared/figure.ts';
import { heard, t } from '../../shared/i18n.ts';
import { nameKey, newId, textTag } from '../../shared/ids.ts';
import type { Issue, Result } from '../../shared/issue.ts';
import { LIMITS } from '../../shared/limits.ts';
import { blankAbility, defaultCharacter, type Ability, type AssetId, type Character } from '../../shared/model.ts';
import { KINDS } from '../../shared/objects/traits/jjk/construct.ts';
import { readPortableThings, THINGS_MAX, type PortableThing } from '../../shared/portable-things.ts';
import { ARCHIVE_JSON, makePortable, packPortable, portableAssetBytes, readPortableFile, unpackPortable, type PortableCharacter } from '../../shared/portable.ts';
import type { CharSet } from '../../shared/protocol.ts';
import { settleDeathSaves } from '../../shared/rest.ts';
import { HOOKS } from '../../shared/schema.ts';
import { applySheetOps } from '../../shared/sheet-ops.ts';
import { withFinalDefense } from '../../shared/sheet-calc.ts';
import { setCounterTo, setPoints } from '../../shared/vitals.ts';
import { printCharacter } from '../../shared/stable-json.ts';
import { createReaders, decodeJsonText, parseAbilityFile, parseCharacterFile } from '../../shared/validate.ts';
import { safeZipName, writeZip, type ZipEntry } from '../../shared/zip.ts';

export const readers = createReaders(HOOKS);
export const localOwner = t('Игрок');
export { newId };
export const issuesText = (issues: Issue[]) => issues.map(i => [i.path, heard(i.msg), i.hint && heard(i.hint)].filter(Boolean).join(' · ')).join('\n');

/** What the toolbar tells about an opened file: missing references have their own line, and the ability editor shows
 * the animation hints of the ability being edited. */
export const openNotices = (warnings: Issue[]) =>
  warnings.filter(i => i.code !== 'ref' && !i.path.startsWith('/abilities/')).map(i => issuesText([i]));

export function checked<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(issuesText(result.issues));
  return result.value;
}

export function blankCharacter(): PortableCharacter {
  return makePortable(defaultCharacter(newId(), 'pc', t('Новый персонаж'), localOwner, defaultLook()), [], []);
}

export function newAbility(id = newId()): Ability {
  return blankAbility(id, t('Новая способность'));
}

function assigned(c: Character, ids: string[]): Character {
  return { ...c, abilities: ids, bar: syncAssigned(c.bar, c.abilities, ids) };
}

export function saveAbility(doc: PortableCharacter, draft: Ability): PortableCharacter {
  const ability = checked(parseAbilityFile(structuredClone(draft), draft.id, HOOKS));
  const c = doc.character;
  if (!c.abilities.includes(ability.id) && c.abilities.length >= LIMITS.abilitiesPerChar) throw new Error(t('Достигнут предел способностей листа'));
  const character = c.abilities.includes(ability.id) ? c : assigned(c, [...c.abilities, ability.id]);
  const abilities = doc.abilities.some(a => a.id === ability.id)
    ? doc.abilities.map(a => a.id === ability.id ? ability : a) : [...doc.abilities, ability];
  return { ...doc, character, abilities };
}

export function removeAbility(doc: PortableCharacter, id: string): PortableCharacter {
  return { ...doc, character: assigned(doc.character, doc.character.abilities.filter(a => a !== id)),
    abilities: doc.abilities.filter(a => a.id !== id) };
}

export function editCharacter(doc: PortableCharacter, raw: CharSet): PortableCharacter {
  const c = doc.character;
  const { set: p } = checked(readers['char:patch']({ id: c.id, set: raw }));
  if (p.notes && p.notes.base !== textTag(c.notes)) throw new Error(t('Текст заметки уже изменился'));
  if (p.owner !== undefined || p.kind !== undefined || p.unique !== undefined || p.gmNotes !== undefined) throw new Error(t('Это поле нельзя изменить в мастерской'));
  const { vitals, counters, notes, gmNotes: _gm, ops, defense, abilities, ...fields } = p;
  let next = { ...c, ...fields, notes: notes?.text ?? c.notes, vitals: { ...setPoints(c.vitals, vitals ?? {}), counters: [...c.vitals.counters] } };
  if (defense !== undefined) next.overrides = { ...next.overrides, defense };
  if (abilities) next = assigned(next, abilities);
  for (const op of counters ?? []) {
    const list = next.vitals.counters;
    if (op.op === 'add') list.push({ id: newId(), name: op.name, cur: op.cur, max: op.max, reset: 'none', pinned: true });
    else if (op.op === 'remove') next.vitals.counters = list.filter(entry => entry.id !== op.id);
    else if (op.op === 'set') {
      const index = list.findIndex(entry => entry.id === op.id);
      if (index < 0) throw new Error(t('Счётчик удалён'));
      list[index] = setCounterTo(list[index], op);
    } else {
      if (op.ids.length !== list.length || new Set(op.ids).size !== list.length) throw new Error(t('Неверный порядок счётчиков'));
      next.vitals.counters = op.ids.map(id => {
        const entry = list.find(c => c.id === id);
        if (!entry) throw new Error(t('Неизвестный счётчик'));
        return entry;
      });
    }
  }
  if (ops) {
    const result = applySheetOps(next, ops, nameKey(next.owner ?? localOwner), { newId, now: Date.now });
    if (!result.ok) throw new Error(heard(result.msg));
    next = result.next;
  }
  next = withFinalDefense(settleDeathSaves(next));
  if (new TextEncoder().encode(printCharacter(next)).length > LIMITS.sheetBytes) throw new Error(t('Превышен размер файла листа'));
  return { ...doc, character: checked(parseCharacterFile(next, c.id, HOOKS)) };
}

/** The archive <id>.character.zip, read back once so that a file the workshop gives always opens again. */
export async function exportDocument(doc: PortableCharacter, extra: ZipEntry[] = []): Promise<Uint8Array<ArrayBuffer>> {
  const zip = packPortable(doc, extra);
  checked(await unpackPortable(zip));
  return zip;
}

/** The members of a character.json of version 2, or null for anything else. */
function jsonV2(bytes: Uint8Array): Record<string, unknown> | null {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return null;
  const decoded = decodeJsonText(bytes, bytes.length + 1);
  return decoded.ok && decoded.value.format === 'jjk-character' && decoded.value.version === 2 ? decoded.value : null;
}

/**
 * What «Открыть файл» opens: the archive, the old .jjk.json, or a character.json taken out of the archive (what a
 * player's AI gives back), whose pictures and models come from the character open now.
 */
export async function openFile(bytes: Uint8Array, current?: PortableCharacter): ReturnType<typeof readPortableFile> {
  const raw = jsonV2(bytes);
  if (raw === null) return readPortableFile(bytes);
  if (!current) {
    return { ok: false, issues: [{ path: '', code: 'missing', level: 'error',
      msg: t('Это character.json без картинок и моделей. Откройте весь архив .character.zip, а если компьютер сам распаковал его в папку (так делает Safari на Маке), нажмите «Открыть папку» и выберите эту папку целиком.') }] };
  }
  const listed = new Set(Array.isArray(raw.media) ? raw.media.map((m: { id?: unknown } | null) => m?.id) : []);
  const media = current.assets.filter(a => listed.has(a.id)).map(a => ({ name: 'media/' + a.id, bytes: portableAssetBytes(a) }));
  return unpackPortable(writeZip([{ name: ARCHIVE_JSON, bytes }, ...media]));
}

/**
 * «Открыть папку»: the archive unpacked into a folder (Safari on a Mac does it to every download), its files with their
 * paths inside the chosen folder, read as the archive itself. Files of names an archive may not hold are left out.
 */
export function openFolder(files: { path: string; bytes: Uint8Array }[]): ReturnType<typeof unpackPortable> {
  return unpackPortable(writeZip(files.filter(f => safeZipName(f.path)).map(f => ({ name: f.path, bytes: f.bytes }))));
}

/** A thing for «Созидание» as the editor starts it: no model yet, so it does not save until one is chosen. */
export function newThing(): PortableThing {
  return { id: newId(), name: t('Новая вещь'), kind: KINDS[0], note: '', model: '' as AssetId, height: 1, yaw: 0, hp: 5, tough: 0, tier: 1 };
}

/** What is wrong with one thing, paths relative to it ('/model', '/tier'). */
export function thingIssues(thing: PortableThing): Issue[] {
  const out: Issue[] = [];
  readPortableThings([thing], out);
  return out.map(i => ({ ...i, path: i.path.replace(/^\/things\/0/, '') }));
}

export function saveThing(doc: PortableCharacter, thing: PortableThing): PortableCharacter {
  const errors = thingIssues(thing).filter(i => i.level === 'error');
  if (errors.length) throw new Error(issuesText(errors));
  const known = doc.things.some(t => t.id === thing.id);
  if (!known && doc.things.length >= THINGS_MAX) throw new Error(t`Вещей для Созидания в одном файле не больше ${THINGS_MAX}`);
  const copy = { ...thing };
  return { ...doc, things: known ? doc.things.map(t => t.id === thing.id ? copy : t) : [...doc.things, copy] };
}

export function removeThing(doc: PortableCharacter, id: string): PortableCharacter {
  return { ...doc, things: doc.things.filter(t => t.id !== id) };
}
