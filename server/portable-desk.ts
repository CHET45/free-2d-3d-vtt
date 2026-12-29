// The character archives of the workshop on their way into the campaign and out of it, and the things of «Созидание»
// that came with them. The GM's console («Архивы мастерской») and tools/portable.mjs share it. It works on the files:
// each is replaced only while it holds the bytes the plan was read from, its old bytes copied to backups first, and a
// running server picks the change up as it does any edit made outside.

import { createHash } from 'node:crypto';
import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { guideFile } from '../shared/ai-guide.ts';
import { withCursedEnergy } from '../shared/cursed-energy.ts';
import type { SchemaHooks } from '../shared/hooks.ts';
import { isId } from '../shared/ids.ts';
import type { Issue, Result } from '../shared/issue.ts';
import { defaultCharacter } from '../shared/model.ts';
import type { Character, Id, LibraryItem } from '../shared/model.ts';
import { parseLibraryFile, printLibraryItem } from '../shared/objects/library.ts';
import { makePortable, packPortable, portableAbilityIds, portableAssetBytes, portableAssetIds, PORTABLE_MIME, readPortableFile, unpackPortable } from '../shared/portable.ts';
import type { PortableAsset } from '../shared/portable.ts';
import { withFinalDefense } from '../shared/sheet-calc.ts';
import { printAbility, printCharacter } from '../shared/stable-json.ts';
import { parseAbilityFile, parseCharacterFile, parseSettingsFile } from '../shared/validate.ts';
import { exportThings, planImport } from './portable-import.ts';
import type { ImportPlan } from './portable-import.ts';
import { absent, makeFolder, removeGuarded, replaceGuarded, sha256 } from './store/atomic.ts';
import type { Backups } from './store/backups.ts';

/** What a person may read: why the desk did nothing, or how far it got. */
export class DeskError extends Error {}
const fail = (text: string): never => { throw new DeskError(text); };

const MOVED = 'его мог записать работающий сервер или другая программа';
const list = (issues: Issue[]): string => issues.map((i) => `  ${i.path || '/'}: ${i.msg}`).join('\n');

export interface Incoming {
  plan: ImportPlan;
  /** The campaign had no such character: the sheet is new and nobody's until the GM gives it to a player. */
  fresh: boolean;
  owner: string | null;
  /** The pictures and models the campaign does not hold yet. */
  assets: PortableAsset[];
  warnings: Issue[];
  /** Whether there is anything to write. */
  dirty: boolean;
  /** Names the plan: the GM accepts what he was shown, not what the campaign has made of the file since. */
  seen: string;
}

export interface Waiting {
  item: LibraryItem;
  /** The thing of the catalog it would replace. */
  replaces: LibraryItem | null;
}

export interface Desk {
  /** Why a file of the campaign was left out of the last reading. */
  skipped(): string[];
  characters(): Promise<Character[]>;
  /**
   * The archive for the player: without the abilities only the GM casts, neither their definitions nor their ids. `whole`: with them, for the
   * GM himself. `byItem`: an item's ability is in it, which a workshop older than this version does not open.
   */
  pack(id: Id, o?: { whole?: boolean }): Promise<{ name: string; bytes: Uint8Array; char: Character; abilities: number; assets: number; things: number; byItem: boolean }>;
  read(bytes: Uint8Array, o?: { vitals?: boolean }): Promise<Incoming>;
  write(inc: Incoming): Promise<void>;
  waiting(): Promise<Waiting[]>;
  /** The item a draft makes in the catalog. `undefined` keeps what the thing it replaces has, null takes it off. */
  judge(id: Id, gm: { dc?: number | null; defects?: string | null }): Promise<Waiting>;
  accept(w: Waiting): Promise<void>;
  /** The draft goes to backups. */
  reject(id: Id): Promise<void>;
}

export function openDesk(o: { campaignDir: string; hooks: SchemaHooks; backups: Backups }): Desk {
  const dir = (...at: string[]) => path.join(o.campaignDir, ...at);
  const tmpDir = dir('.runtime', 'tmp');
  /** `<folder>/<id>` → the hash of the bytes last read; absent: the file was not there or did not read. */
  const tags = new Map<string, string>();
  let left: string[] = [];

  const bytesOf = (file: string) => readFile(file).catch((e: unknown) => { if (absent(e)) return null; throw e; });
  const exists = (file: string) => stat(file).then(() => true, () => false);

  async function all<T>(folder: string, parse: (raw: Record<string, unknown>, id: Id) => Result<T>): Promise<T[]> {
    const names = (await readdir(dir(folder)).catch(() => [] as string[])).filter((n) => n.endsWith('.json')).sort();
    const read = await Promise.all(names.map(async (name): Promise<T[]> => {
      const id = name.slice(0, -5);
      const key = `${folder}/${id}`;
      tags.delete(key);
      const bytes = await bytesOf(dir(folder, name));
      if (bytes === null) return [];
      let r: Result<T> | null = null;
      try {
        r = parse(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>, id);
      } catch {
        // no JSON: left out like a file the parser refuses
      }
      if (!r?.ok) {
        left.push(`${folder}/${name}`);
        return [];
      }
      // a file left out is nothing a plan was made from: it is never written over
      tags.set(key, sha256(bytes));
      return [r.value];
    }));
    return read.flat();
  }
  const characters = async () => (await all('characters', (raw, id) => parseCharacterFile(raw, id, o.hooks))).map((c) => withFinalDefense(withCursedEnergy(c)));
  const abilities = () => all('abilities', (raw, id) => parseAbilityFile(raw, id, o.hooks));
  const library = () => all('library', parseLibraryFile);
  const drafts = () => all('library-drafts', parseLibraryFile);

  /** Whether the file still holds what was read, or is still absent. */
  async function unchanged(folder: string, id: Id): Promise<boolean> {
    const bytes = await bytesOf(dir(folder, `${id}.json`));
    const tag = tags.get(`${folder}/${id}`);
    return bytes === null ? tag === undefined : tag === sha256(bytes);
  }
  /** 'written', 'changed', or why it could not be written. */
  async function replace(folder: 'abilities' | 'characters' | 'library' | 'library-drafts', id: Id, text: string): Promise<string> {
    await makeFolder(dir(folder));
    const r = await replaceGuarded(dir(folder, `${id}.json`), Buffer.from(text, 'utf8'), tags.get(`${folder}/${id}`) ?? null, {
      tmpDir, onBefore: async (old) => { if (old) await o.backups.keep(folder, id, old, 'overridden'); },
    });
    return r.state === 'busy' ? r.error : r.state;
  }

  const desk: Desk = {
    skipped: () => left,
    characters() {
      left = [];
      return characters();
    },

    async pack(id, { whole = false } = {}) {
      left = [];
      const [chars, every, lib, wait, settings, index] = await Promise.all([characters(), abilities(), library(), drafts(), bytesOf(dir('settings.json')), bytesOf(dir('assets', 'index.json'))]);
      const char = chars.find((c) => c.id === id) ?? fail(`Нет персонажа «${id}»`);
      const labels = settings ? parseSettingsFile(JSON.parse(settings.toString('utf8')) as Record<string, unknown>) : null;
      const named = index ? (JSON.parse(index.toString('utf8')) as { items?: Record<string, { name?: string }> }).items ?? {} : {};
      const things = exportThings(char, lib, wait);
      const assets = (await Promise.all(portableAssetIds(char, undefined, things).map(async (a) => {
        const data = await bytesOf(dir('assets', a));
        if (data === null) {
          left.push(`assets/${a}`);
          return [];
        }
        return [{ id: a, name: named[a]?.name ?? a, mime: PORTABLE_MIME[a.slice(a.lastIndexOf('.') + 1) as keyof typeof PORTABLE_MIME], data: data.toString('base64') }];
      }))).flat();
      const own = new Set(portableAbilityIds(char));
      const secret = whole ? undefined : (x: Id): boolean => every.some((a) => a.id === x && a.castBy === 'gm');
      const bundle = makePortable(char, every.filter((a) => own.has(a.id)), assets, labels?.ok ? labels.value.statLabels : undefined, things, secret, labels?.ok === true && labels.value.statLabelsOwn === true);
      // the guide for the player's AI goes inside every archive, in the language of the table
      const guide = guideFile((labels?.ok && labels.value.lang) || 'ru');
      const bytes = packPortable(bundle, [{ name: guide.name, bytes: new TextEncoder().encode(guide.text) }]);
      const check = await unpackPortable(bytes);
      if (!check.ok) return fail(`${id}: архив не читается обратно\n${list(check.issues)}`);
      return { name: whole ? `${id}.gm.character.zip` : `${id}.character.zip`, bytes, char, abilities: check.value.abilities.length, assets: assets.length, things: things.length, byItem: portableAbilityIds(bundle.character).length > bundle.character.abilities.length };
    },

    async read(bytes, opt = {}) {
      left = [];
      const read = await readPortableFile(bytes);
      if (!read.ok) return fail(`Файл не принят:\n${list(read.issues)}`);
      const bundle = read.value;
      const { id } = bundle.character;
      const [chars, every, lib, wait] = await Promise.all([characters(), abilities(), library(), drafts()]);
      const known = chars.find((c) => c.id === id);
      if (!known && await exists(dir('characters', `${id}.json`))) return fail(`Лист characters/${id}.json есть в кампании, но не читается: исправьте его и повторите.`);
      // a character made in the workshop: a blank sheet of the same id takes everything from the file
      const current = known ?? defaultCharacter(id, 'pc', bundle.character.name, null, bundle.character.look);
      let plan: ImportPlan;
      try {
        plan = planImport({ current, bundle, abilities: every, chars, vitals: opt.vitals === true || !known, library: lib, drafts: wait });
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
      const sheet = parseCharacterFile(JSON.parse(printCharacter(plan.character)) as Record<string, unknown>, id, o.hooks);
      if (!sheet.ok) return fail(`Лист после импорта не проходит проверку:\n${list(sheet.issues)}`);
      for (const s of plan.abilities) {
        const r = parseAbilityFile(JSON.parse(printAbility(s.value, o.hooks)) as Record<string, unknown>, s.id, o.hooks);
        if (!r.ok) return fail(`Способность ${s.id} не проходит проверку:\n${list(r.issues)}`);
      }
      for (const s of plan.things) {
        const r = parseLibraryFile(JSON.parse(printLibraryItem(s.value)) as Record<string, unknown>, s.id);
        if (!r.ok) return fail(`Вещь ${s.id} не проходит проверку:\n${list(r.issues)}`);
      }
      const held = await Promise.all(plan.assets.map((a) => exists(dir('assets', a.id))));
      const assets = plan.assets.filter((_, i) => !held[i]);
      for (const a of assets) {
        const digest = createHash('sha256').update(portableAssetBytes(a)).digest('hex');
        if (a.id !== `${digest.slice(0, 20)}${a.id.slice(a.id.lastIndexOf('.'))}`) return fail(`Ресурс ${a.id} не совпадает со своим содержимым`);
      }
      const dirty = !known || plan.changes.length > 0 || assets.length > 0 || plan.abilities.some((s) => s.action !== 'same') || plan.things.some((s) => s.action !== 'same');
      // what is lost counts too: a field the file writes over reads the same afterwards, whatever the table has put there meanwhile
      const seen = sha256(Buffer.from(JSON.stringify([plan.changes, plan.character, plan.abilities, plan.things, assets.map((a) => a.id)])));
      return { plan, fresh: !known, owner: current.owner, assets, warnings: read.warnings, dirty, seen };
    },

    async write({ plan, fresh, assets }) {
      const { id } = plan.character;
      const sheet = fresh || plan.changes.length > 0;
      const steps = plan.abilities.filter((s) => s.action !== 'same');
      const things = plan.things.filter((s) => s.action !== 'same');
      // a new ability never takes the place of a file the campaign holds, a broken one included (the plan saw none there)
      const there = await Promise.all(steps.map(async (s) => ((s.action === 'new' || s.action === 'fork') && await exists(dir('abilities', `${s.id}.json`)) ? [`abilities/${s.id}.json`] : [])));
      if (there.flat().length > 0) {
        fail(`Файлы уже есть в кампании (с ошибками или появились во время импорта): ${there.flat().join(', ')}. Ничего не записано: исправьте или уберите их и повторите импорт.`);
      }
      // whatever changed since it was read is refused before anything is written
      const files: Array<[string, Id]> = [...steps.map((s): [string, Id] => ['abilities', s.id]), ...things.map((s): [string, Id] => ['library-drafts', s.id]), ...(sheet ? [['characters', id] as [string, Id]] : [])];
      const moved = (await Promise.all(files.map(async ([folder, x]) => (await unchanged(folder, x) ? [] : [`${folder}/${x}.json`])))).flat();
      if (moved.length > 0) fail(`Файлы изменились после чтения (${MOVED}): ${moved.join(', ')}. Ничего не записано: повторите импорт.`);
      await makeFolder(dir('assets'));
      for (const a of assets) {
        const file = dir('assets', a.id);
        await writeFile(`${file}.${process.pid}.tmp`, portableAssetBytes(a));
        await rename(`${file}.${process.pid}.tmp`, file);
      }
      const put = async (folder: 'abilities' | 'characters' | 'library-drafts', x: Id, text: string, rest: string) => {
        const r = await replace(folder, x, text);
        if (r === 'changed') fail(`Файл ${folder}/${x}.json изменился во время записи (${MOVED}). ${rest}`);
        if (r !== 'written') fail(`Файл ${folder}/${x}.json не записан: ${r}. ${rest}`);
      };
      const after = 'Он и всё после него не записаны, повторите импорт.';
      for (const s of steps) await put('abilities', s.id, printAbility(s.value, o.hooks), after);
      for (const s of things) await put('library-drafts', s.id, printLibraryItem(s.value), after);
      if (sheet) await put('characters', id, printCharacter(plan.character), 'Способности, вещи и картинки уже записаны; повторите импорт, чтобы записать лист.');
    },

    async waiting() {
      left = [];
      const [lib, wait] = await Promise.all([library(), drafts()]);
      const accepted = new Map(lib.map((i) => [i.id, i]));
      return wait.map((item) => ({ item, replaces: accepted.get(item.id) ?? null }));
    },

    async judge(id, gm) {
      const found = isId(id) ? (await desk.waiting()).find((w) => w.item.id === id) : undefined;
      if (!found) return fail(`Нет черновика «${id}» в campaign/library-drafts, или он с ошибками.`);
      if (found.replaces === null && await exists(dir('library', `${id}.json`))) return fail(`Файл library/${id}.json с ошибками: исправьте его и повторите.`);
      // who sent the draft matters only while it waits
      const { submitter: _, dc: _dc, defects: _defects, ...item } = found.item;
      // a new version of an accepted thing keeps the GM's DC and defect table unless told otherwise
      const was = found.replaces ?? found.item;
      const dc = gm.dc === undefined ? was.dc : gm.dc ?? undefined;
      const defects = gm.defects === undefined ? was.defects : gm.defects || undefined;
      const made: LibraryItem = { ...item, ...(dc === undefined ? {} : { dc }), ...(defects === undefined ? {} : { defects }) };
      const check = parseLibraryFile(JSON.parse(printLibraryItem(made)) as Record<string, unknown>, id);
      if (!check.ok) return fail(`Вещь не проходит проверку:\n${list(check.issues)}`);
      const shape = made.body.kind === 'shape' ? made.body.shape : null;
      if (shape?.kind === 'model' && !(await exists(dir('assets', shape.asset)))) return fail(`Нет модели ${shape.asset} в campaign/assets: примите архив игрока ещё раз.`);
      return { item: made, replaces: found.replaces };
    },

    async accept({ item }) {
      const { id } = item;
      const r = await replace('library', id, printLibraryItem(item));
      if (r === 'changed') fail(`Файл library/${id}.json изменился после чтения (${MOVED}). Ничего не записано: повторите.`);
      if (r !== 'written') fail(`Файл library/${id}.json не записан: ${r}. Черновик остался в campaign/library-drafts.`);
      await desk.reject(id);
    },

    async reject(id) {
      const file = dir('library-drafts', `${id}.json`);
      const bytes = isId(id) ? await bytesOf(file) : null;
      if (bytes === null) return fail(`Нет черновика «${id}».`);
      await o.backups.keep('library-drafts', id, bytes, 'deleted');
      const gone = await removeGuarded(file, sha256(bytes));
      if (gone.state !== 'removed') fail(`Черновик library-drafts/${id}.json остался на месте: ${gone.state === 'busy' ? gone.error : 'его изменили'}.`);
    },
  };
  return desk;
}

