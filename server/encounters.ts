// The prepared encounters of the campaign (shared/encounter.ts), campaign/encounters/<id>.json: kept, renamed, deleted for a
// while and brought back; and what each does to the table: the figurines as they stand become one, and one is put down.
// Only the GM's screens hear of any of it, and its figurines come hidden, so no page of a player gets a word.

import path from 'node:path';
import { arrangement, KEPT_DAYS, KEPT_GONE } from '../shared/encounter.ts';
import type { Encounter } from '../shared/encounter.ts';
import { freeId, newId, slugify } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Id, Token } from '../shared/model.ts';
import type { Verdict } from '../shared/permissions.ts';
import type { EncounterSpot, FileAction, FileProblem, Notice } from '../shared/protocol.ts';
import { printEncounter } from '../shared/stable-json.ts';
import { parseEncounterFile } from '../shared/validate.ts';
import { emptyTouched, mergeTouched, numbered, tokenAdd } from './ops.ts';
import type { OpEnv, OpResult, Touched } from './ops.ts';
import { openCollection } from './store/collection.ts';
import type { StoreEnv } from './store/collection.ts';
import type { World } from './world.ts';

export const ENCOUNTERS_DIR = 'encounters';
const DAY = 86_400_000;
const FULL = `Заготовок уже ${LIMITS.encounters}: удалите ненужные.`;
const UNSETTLED = 'Файл заготовки сейчас меняют или в нём ошибка: загляните в «Настройки» и попробуйте ещё раз.';

type Refused = Extract<OpResult<never>, { ok: false }>;
type Kept = { ok: true; id: Id; wait: Promise<unknown> } | Refused;

export interface Encounters {
  /** By name; the deleted ones that can be brought back among them. */
  list(): Encounter[];
  /** One in use. */
  get(id: Id): Encounter | undefined;
  /** The figurines as a new encounter, or in the place of those of `id`. */
  save(o: { id?: Id; name?: string; figures: Encounter['figures'] }): Kept;
  set(o: { id: Id; name?: string; gone?: boolean }): Kept;
  problems(): FileProblem[];
  onProblems(fn: () => void): void;
  /** null: the file is none of these. */
  resolve(file: string, action: FileAction): Promise<Verdict> | null;
  flushSync(): void;
  close(): Promise<void>;
}

const collator = new Intl.Collator('ru', { numeric: true });

/** `changed`: an encounter as it is now, null once it is no more. */
export async function openEncounters(
  env: StoreEnv, changed: (e: { id: Id; now: Encounter | null }) => void, onNotice: (n: Notice) => void,
): Promise<Encounters> {
  const { store } = await openCollection<Encounter>({
    name: 'encounters', dir: path.join(env.campaignDir, ENCOUNTERS_DIR), single: null, maxBytes: LIMITS.fileBytes.encounters,
    maxCount: LIMITS.encounters + KEPT_GONE, parse: (raw, id) => parseEncounterFile(raw, id), print: printEncounter, merge: {},
  }, env);
  const all = (): Encounter[] => store.ids().map((id) => store.get(id)!);
  const used = (id: Id | undefined): Encounter | undefined => {
    const e = id === undefined ? undefined : store.get(id);
    return e?.gone === undefined ? e : undefined;
  };
  const full = (): boolean => all().filter((e) => e.gone === undefined).length >= LIMITS.encounters;
  const put = (e: Encounter): Kept => {
    const wait = store.put(e.id, e);
    changed({ id: e.id, now: e });
    return { ok: true, id: e.id, wait };
  };
  /** The deleted ones past their days, or more than are kept, go; the last copy of each stays in the backups. */
  const sweep = (): void => {
    const old = all().filter((e) => e.gone !== undefined).sort((a, b) => b.gone! - a.gone!);
    for (const [i, e] of old.entries()) {
      if (i < KEPT_GONE && env.clock() - e.gone! < KEPT_DAYS * DAY) continue;
      void store.remove(e.id);
      changed({ id: e.id, now: null });
    }
  };
  sweep();
  store.on((id, _kind, _fields, notice) => {
    changed({ id, now: store.get(id) ?? null });
    if (notice) onNotice(notice);
  });

  return {
    list: () => all().sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1)),
    get: used,
    save({ id, name, figures }) {
      const was = used(id);
      if (id !== undefined && !was) return { ok: false, code: 'not-found' };
      if (was) {
        if (!store.settled(was.id)) return { ok: false, code: 'conflict', msg: UNSETTLED };
        return put({ ...was, name: name ?? was.name, figures });
      }
      if (name === undefined) return { ok: false, code: 'bad-input', msg: 'Назовите заготовку.' };
      if (full()) return { ok: false, code: 'limit', msg: FULL };
      const broken = new Set(store.problems().map((p) => p.entity?.id));
      const made = freeId(slugify(name), (x) => store.has(x) || broken.has(x), newId);
      return put({ id: made, name, figures });
    },
    set({ id, name, gone }) {
      const was = store.get(id);
      if (!was) return { ok: false, code: 'not-found' };
      if (!store.settled(id)) return { ok: false, code: 'conflict', msg: UNSETTLED };
      if (gone === false && was.gone !== undefined && full()) return { ok: false, code: 'limit', msg: FULL };
      const { gone: before, ...rest } = was;
      const at = gone === undefined ? before : gone ? before ?? Math.max(1, Math.floor(env.clock())) : undefined;
      const done = put({ ...rest, ...(name === undefined ? {} : { name }), ...(at === undefined ? {} : { gone: at }) });
      if (gone) sweep();
      return done;
    },
    problems: () => store.problems(),
    onProblems: (fn) => store.onProblems(fn),
    resolve(file, action) {
      const m = /^encounters\/([^/]+)\.json$/.exec(file);
      return m ? store.resolve(m[1], action) : null;
    },
    flushSync: () => store.flushSync(),
    async close() {
      await store.flush();
      store.close();
      await store.poller.tick();
    },
  };
}

/**
 * The figurines as the figures of an encounter, in the order of their labels, and the tokens they are. A player's character
 * goes with the party and a summoned one with its ability: they are left out, and so is a second figurine of a unique one.
 */
export function gathered(w: World, ids: readonly Id[]): { figures: Encounter['figures']; tokens: Token[] } {
  const seen = new Set<Id>();
  const list = ids.flatMap((id) => {
    const t = w.token(id);
    const c = t && w.char(t.char);
    if (!t || !c || c.owner !== null || t.summon !== undefined || (c.unique && seen.has(c.id))) return [];
    seen.add(c.id);
    // a number the server gave is given anew each time; a word of the GM's stays
    const n = c.unique ? null : /\d+$/.exec(t.label ?? '');
    const label = n && t.label === numbered(c.name, Number(n[0])) ? null : t.label;
    return [{ t, p: t.p, label, by: t.label ?? c.name }];
  }).sort((a, b) => collator.compare(a.by, b.by));
  return { figures: arrangement(list).map(({ t, at, label }) => ({ char: t.char, at, ry: t.ry, label })), tokens: list.map((x) => x.t) };
}

/** The figurines are of this encounter from now on: «Убрать» takes them off with the rest of it. */
export function mark(w: World, tokens: readonly Token[], id: Id): Touched {
  const touched = emptyTouched();
  for (const { id: token } of tokens) {
    const t = w.token(token);
    if (!t || t.encounter === id) continue;
    w.putToken({ ...t, encounter: id });
    touched.tokens.add(token);
  }
  return touched;
}

/** Puts the figures down, hidden, each as a fresh figurine of its character; all of them or, when the scene is full, none. */
export function putDown(w: World, id: Id, spots: readonly EncounterSpot[], env: OpEnv): OpResult<{ ids: Id[]; left: Id[] }> {
  const left: Id[] = [];
  const once = new Set<Id>();
  const go = spots.filter(({ char }) => {
    const c = w.char(char);
    const there = c?.unique && (once.has(char) || [...w.tokensOf(char)].length > 0);
    once.add(char);
    if (c && c.owner === null && !there) return true;
    left.push(char);
    return false;
  });
  const room = LIMITS.tokens - [...w.tokens()].length;
  if (go.length > room) return { ok: false, code: 'limit', msg: `На сцене не больше ${LIMITS.tokens} фигурок, свободно мест: ${Math.max(0, room)}.` };
  const ids: Id[] = [];
  const touched = emptyTouched();
  for (const { char, p, ry, label } of go) {
    const r = tokenAdd(w, { role: 'gm' }, { char, at: [p], ry, hidden: true, ...(label === null ? {} : { label }) }, env);
    if (!r.ok) return r;
    ids.push(...r.data.ids);
    mergeTouched(touched, r.touched);
  }
  mergeTouched(touched, mark(w, ids.map((x) => w.token(x)!), id));
  return { ok: true, data: { ids, left }, touched };
}
