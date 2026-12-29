// The abilities and things that come with the table, and the content kits beside them (kits/<id>/: kit.json, abilities/,
// library/). A campaign gets the starter set when it is made; a kit only when the GM takes it with a button (the first
// steps, «Способности» → «Наборы»). Every file given is remembered with its hash in one record (`starter.json` of the data
// folder, server/starter.json for a campaign inside the project), and a newer version of the table renews it the same way
// for both: what the campaign never had comes, what the GM has not changed is replaced, what the GM changed or deleted
// stays as the GM left it.
//
// A kit's own files never share a name with the starter set's; `also` names starter files the kit comes with as well
// (a barrel is a barrel in either). Node runs this file directly (tools/data-folder.mjs, before the server starts).

import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { KitInfo, KitsState } from '../shared/kits.ts';
import { reason, replaceGuardedSync, sha256 } from './store/atomic.ts';
import { openBackups } from './store/backups.ts';

/** The folders of a campaign the starter set and the kits fill. */
export const KIT_KINDS = ['abilities', 'library'] as const;
export type KitKind = (typeof KIT_KINDS)[number];

/** Keys of the record that are no file: which kits were taken, and whether the starter set was given up for one. */
const KITS_KEY = '#kits';
const BASE_KEY = '#base';

export interface KitManifest {
  name: string;
  about: string;
  also: Partial<Record<KitKind, string[]>>;
}

/** Where things lie. `base`: the starter set, null where it is the campaign itself (a copy without `starter/`). */
export interface KitPlaces {
  campaign: string;
  base: string | null;
  kits: string;
  /** The record of what was given. */
  record: string;
  /** The folders of the example scenes: a first start puts their people (`tokens.json`) into the campaign by itself. */
  examples?: readonly string[];
}

type Record_ = Record<string, unknown>;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const hash = (file: string): string => sha256(readFileSync(file));
const jsonNames = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json')).sort() : []);

function readRecord(file: string): Record_ {
  try {
    const v: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record_) : {};
  } catch {
    // none yet, or not readable: what lies there and differs counts as the GM's
    return {};
  }
}

const takenOf = (r: Record_): string[] => (Array.isArray(r[KITS_KEY]) ? (r[KITS_KEY] as unknown[]).filter((x): x is string => typeof x === 'string') : []);

/** The manifest of one kit; null when there is no such kit or its kit.json does not read. */
export function readKit(kits: string, id: string): KitManifest | null {
  if (!ID.test(id)) return null;
  try {
    const v = JSON.parse(readFileSync(path.join(kits, id, 'kit.json'), 'utf8')) as Record_;
    if (typeof v.name !== 'string' || typeof v.about !== 'string') return null;
    const also: Partial<Record<KitKind, string[]>> = {};
    const given = (v.also ?? {}) as Record_;
    for (const kind of KIT_KINDS) {
      const list = given[kind];
      if (Array.isArray(list)) also[kind] = list.filter((x): x is string => typeof x === 'string' && ID.test(x));
    }
    return { name: v.name, about: v.about, also };
  } catch {
    return null;
  }
}

/** The kits that lie beside the table, by id. */
export function kitIds(kits: string): string[] {
  if (!existsSync(kits)) return [];
  return readdirSync(kits, { withFileTypes: true }).filter((e) => e.isDirectory() && readKit(kits, e.name) !== null).map((e) => e.name).sort();
}

/** The files of a kit, `kind/name.json` → where it comes from: its own, then the starter files it names. */
export function kitFiles(p: Pick<KitPlaces, 'base' | 'kits'>, id: string): Map<string, string> {
  const out = new Map<string, string>();
  const kit = readKit(p.kits, id);
  if (!kit) return out;
  for (const kind of KIT_KINDS) {
    for (const name of jsonNames(path.join(p.kits, id, kind))) out.set(`${kind}/${name}`, path.join(p.kits, id, kind, name));
    if (p.base === null) continue;
    for (const thing of kit.also[kind] ?? []) {
      const from = path.join(p.base, kind, `${thing}.json`);
      if (existsSync(from)) out.set(`${kind}/${thing}.json`, from);
    }
  }
  return out;
}

/** The starter set's files, `kind/name.json` → path. */
function baseFiles(base: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (base === null) return out;
  for (const kind of KIT_KINDS) for (const name of jsonNames(path.join(base, kind))) out.set(`${kind}/${name}`, path.join(base, kind, name));
  return out;
}

/** Everything the campaign is to have from the table: the starter set unless given up, and each kit taken. */
function sources(p: KitPlaces, r: Record_): Map<string, string> {
  const out = r[BASE_KEY] === false ? new Map<string, string>() : baseFiles(p.base);
  for (const id of takenOf(r)) for (const [file, from] of kitFiles(p, id)) out.set(file, from);
  // an ability given out of a kit that was not taken whole (a ready hero's)
  for (const id of kitIds(p.kits)) for (const [file, from] of kitFiles(p, id)) if (!out.has(file) && typeof r[file] === 'string') out.set(file, from);
  // what was given once is renewed while it is untouched, even when nothing asks for it any more
  for (const [file, from] of baseFiles(p.base)) if (!out.has(file) && typeof r[file] === 'string') out.set(file, from);
  return out;
}

/** Beside the campaign's other files on their way (server/session.ts): a rename does not cross drives. */
const tmpOf = (p: KitPlaces): string => path.join(p.campaign, '.runtime', 'tmp');

interface Given {
  added: string[];
  updated: string[];
  /** Files of the GM's own under a name of the kit: they stay. */
  kept: string[];
}

/**
 * Writes the files into the campaign, each whole or not at all, and remembers it in `r` once it is there. `taking`: the
 * GM has just asked for them, so one that was given once and is gone comes back too. Throws what the disk says; `out` and
 * `r` then hold what was done up to it.
 */
function give(p: KitPlaces, r: Record_, files: Map<string, string>, taking = false, out: Given = { added: [], updated: [], kept: [] }): Given {
  // read before the first write: a kit that does not read whole changes nothing
  const all = [...files].map(([file, from]) => ({ file, from, bytes: readFileSync(from) }));
  for (const { file, from, bytes } of all) {
    const fresh = sha256(bytes);
    const known = typeof r[file] === 'string' ? (r[file] as string) : null;
    if (known === fresh && !taking) continue;
    const mine = path.join(p.campaign, file);
    const there = path.resolve(mine) === path.resolve(from) ? fresh : existsSync(mine) ? hash(mine) : null;
    // changed by the GM, or never given: the GM's own file of that name
    const own = there !== null && there !== fresh && there !== known;
    if (own) out.kept.push(file);
    else if (there === null ? known === null || taking : there !== fresh) {
      const done = replaceGuardedSync(mine, bytes, there, tmpOf(p));
      if (done !== 'written') throw new Error(`${file}: ${done}`);
      (there === null ? out.added : out.updated).push(file);
    }
    r[file] = fresh;
  }
  return out;
}

const printed = (r: Record_): string => `${JSON.stringify(r, null, 2)}\n`;

/** The record is replaced whole: a torn one would read as «nothing was ever given», and the starter set would come back. */
function save(p: KitPlaces, r: Record_): void {
  const text = printed(r);
  const old = existsSync(p.record) ? readFileSync(p.record) : null;
  if (old?.toString('utf8') === text) return;
  const done = replaceGuardedSync(p.record, Buffer.from(text, 'utf8'), old && sha256(old), path.dirname(p.record));
  if (done !== 'written') throw new Error(`${path.basename(p.record)}: ${done}`);
}

/**
 * The record of a campaign that came without one, out of an archive of an older version: what it lacks of the starter set
 * counts as given and thrown away, so nothing its GM never asked for comes into it by itself.
 */
export function recordOf(p: Pick<KitPlaces, 'campaign' | 'base'>): string {
  const r: Record_ = {};
  for (const [file, from] of baseFiles(p.base)) if (!existsSync(path.join(p.campaign, file))) r[file] = hash(from);
  return printed(r);
}

/** Brings what came with a newer version of the table into the campaign: the starter set and the kits it took. */
export function refreshCampaign(p: KitPlaces): { added: number; updated: number } {
  const r = readRecord(p.record);
  const out: Given = { added: [], updated: [], kept: [] };
  try {
    give(p, r, sources(p, r), false, out);
  } finally {
    // of a disk that stopped halfway too: what was renewed must not look changed by the GM the next time
    save(p, r);
  }
  return { added: out.added.length, updated: out.updated.length };
}

/** The files of the characters the layouts of these scenes bring. */
function layoutFiles(scenes: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const dir of scenes) {
    const { characters } = readRecord(path.join(dir, 'tokens.json'));
    if (Array.isArray(characters)) for (const c of characters as Record_[]) if (typeof c?.id === 'string') out.add(`${c.id}.json`);
  }
  return out;
}

/** Whether somebody has already played in this campaign: it has characters of its own. */
export const played = (campaign: string, examples: readonly string[] = []): boolean => ownCharacters(campaign, examples).length > 0;

/**
 * The files of the characters somebody made in this campaign. Those of the `examples` count only once the GM has given
 * them to a player or taught them an ability.
 */
export function ownCharacters(campaign: string, examples: readonly string[] = []): string[] {
  const theirs = layoutFiles(examples);
  return jsonNames(path.join(campaign, 'characters')).filter((n) => {
    if (!theirs.has(n)) return true;
    const { owner, abilities } = readRecord(path.join(campaign, 'characters', n));
    return typeof owner === 'string' || !Array.isArray(abilities) || abilities.length > 0;
  });
}

/**
 * Whether the kit may still take the place of the starter set: nobody has played, the set was not given up already, and no
 * other kit was taken. The kit itself may lie beside the set by now, added by the wrong button.
 */
function mayReplace(p: KitPlaces, id: string): boolean {
  const r = readRecord(p.record);
  return p.base !== null && r[BASE_KEY] !== false && takenOf(r).every((k) => k === id) && !played(p.campaign, p.examples);
}

export function kitsState(p: KitPlaces): KitsState {
  const taken = new Set(takenOf(readRecord(p.record)));
  const kits = kitIds(p.kits).map((id): KitInfo => {
    const kit = readKit(p.kits, id) as KitManifest;
    const files = [...kitFiles(p, id).keys()];
    return {
      id, name: kit.name, about: kit.about, taken: taken.has(id), instead: mayReplace(p, id),
      abilities: files.filter((f) => f.startsWith('abilities/')).length,
      library: files.filter((f) => f.startsWith('library/')).length,
    };
  });
  return { kits, fresh: kits.some((k) => k.instead) };
}

/** `files`: what was written or taken away, `kind/name.json`; `kept`: how many of the GM's own files bear a name of the kit. */
export type TakeResult =
  | { ok: true; added: number; updated: number; removed: number; kept: number; files: string[] }
  /** `why`: for the log. */
  | { ok: false; error: string; why?: string };

/** Moves the untouched starter files the kit does not have into the backups; one that is in use stays where it is. */
function removeStarter(p: KitPlaces, r: Record_, files: ReadonlyMap<string, string>): string[] {
  const backups = openBackups(path.join(p.campaign, 'backups'), Date.now);
  const gone: string[] = [];
  for (const kind of KIT_KINDS) {
    for (const name of p.base === null ? [] : jsonNames(path.join(p.base, kind))) {
      const file = `${kind}/${name}`;
      const mine = path.join(p.campaign, file);
      if (files.has(file) || typeof r[file] !== 'string' || !existsSync(mine)) continue;
      try {
        const bytes = readFileSync(mine);
        if (sha256(bytes) !== r[file]) continue;
        backups.keepSync(kind, name.slice(0, -'.json'.length), bytes, 'deleted');
        rmSync(mine);
        gone.push(file);
      } catch {
        // without a copy, or held by another program: it stays, and can be deleted by hand
      }
    }
  }
  return gone;
}

/**
 * Takes a kit into the campaign: its files, then the record, and only then, with `instead`, the starter files the GM has
 * not changed and the kit does not have go away (a newer version does not bring them back). A disk that refuses on the
 * way leaves the campaign as it was.
 */
export function takeKit(p: KitPlaces, id: string, instead = false): TakeResult {
  if (readKit(p.kits, id) === null) return { ok: false, error: 'Такого набора нет.' };
  if (instead && !mayReplace(p, id)) return { ok: false, error: 'Стартовые способности и вещи уже в игре: набор можно только добавить к ним.' };
  const r = readRecord(p.record);
  const taken = takenOf(r);
  const files = kitFiles(p, id);
  const out = giveOrNothing(p, r, files, !taken.includes(id),
    () => ({ ...r, [KITS_KEY]: [...new Set([...taken, id])].sort(), ...(instead ? { [BASE_KEY]: false } : {}) }),
    'Набор не записан: файл не читается, занят или на диске нет места. На столе всё осталось как было.');
  if (!('added' in out)) return out;
  const removed = instead ? removeStarter(p, r, files) : [];
  return { ok: true, added: out.added.length, updated: out.updated.length, removed: removed.length, kept: out.kept.length, files: [...out.added, ...out.updated, ...removed] };
}

/**
 * Some abilities of a kit without the rest of it, for a ready hero who casts them: whichever the campaign has under these
 * names stay as they are, the others come. The kit does not count as taken.
 */
export function giveAbilities(p: KitPlaces, id: string, abilities: readonly string[]): TakeResult {
  const all = kitFiles(p, id);
  const files = new Map<string, string>();
  for (const name of abilities) {
    const from = all.get(`abilities/${name}.json`);
    if (from === undefined) return { ok: false, error: 'Таких способностей в наборе нет.' };
    files.set(`abilities/${name}.json`, from);
  }
  const r = readRecord(p.record);
  const out = giveOrNothing(p, r, files, true, () => r, 'Способности не записаны: файл не читается, занят или на диске нет места. На столе всё осталось как было.');
  if (!('added' in out)) return out;
  return { ok: true, added: out.added.length, updated: out.updated.length, removed: 0, kept: out.kept.length, files: [...out.added, ...out.updated] };
}

/** `give` and then the record (`record()`), or neither: a disk that refuses on the way leaves the campaign as it was. */
function giveOrNothing(p: KitPlaces, r: Record_, files: Map<string, string>, taking: boolean, record: () => Record_, error: string): Given | (TakeResult & { ok: false }) {
  const before = { ...r };
  const out: Given = { added: [], updated: [], kept: [] };
  try {
    give(p, r, files, taking, out);
    save(p, record());
    return out;
  } catch (e) {
    try {
      for (const file of out.added) {
        rmSync(path.join(p.campaign, file), { force: true });
        if (before[file] === undefined) delete r[file];
        else r[file] = before[file];
      }
      save(p, r);
    } catch {
      // what is left lies there untouched and is taken as the kit's own the next time
    }
    return { ok: false, error, why: reason(e, 'записи') };
  }
}
