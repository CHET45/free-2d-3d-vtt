// «Прежняя расстановка» of the scene on the table: its figurines and things as the backups remember them, put back while
// the server runs. The way is the one of «Вернуть к началу» (session-checkpoint.ts); what stood there goes to the
// backups first, so a return can be returned. The sheets of unique characters, the fog and the reveals stay as they are.

import { isPlainObject } from '../shared/checkers.ts';
import type { SchemaHooks } from '../shared/hooks.ts';
import type { Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { ObjectsFile, TableFile } from '../shared/model.ts';
import type { LayoutVersion } from '../shared/protocol.ts';
import type { FrameSource } from '../shared/sight/occluders.ts';
import { printTable } from '../shared/stable-json.ts';
import { parseObjectsFile, parseTableFile } from '../shared/validate.ts';
import { clearConditionHistory } from './conditions.ts';
import { clearEffectHistory } from './effects.ts';
import { objectsText } from './objects.ts';
import type { RelayCheckpoint } from './relay.ts';
import { captureCheckpoint, prepareRestore, putLayout, shiftClock } from './session-checkpoint.ts';
import type { SessionCheckpoint } from './session-checkpoint.ts';
import { fallsBack } from './store/backups.ts';
import type { Backups } from './store/backups.ts';
import { parseStored } from './store/collection.ts';
import type { World } from './world.ts';

export interface Layouts {
  /** Newest first, each once; what stands on the table now is not among them. */
  list(): Promise<LayoutVersion[]>;
  /** Puts back the version of this moment; false when there is none. Throws when the table cannot take it. */
  restore(at: number): Promise<boolean>;
  /** The map got another size and the table went with it: the versions before that stand by the old one and are offered no more. */
  fitted(): Promise<void>;
}

/** Two files saved together get copies seconds apart: they are one moment. */
const TOGETHER_MS = 60_000;

interface Copy<T> { at: number; value: T }
/** `also`: other moments with the same arrangement; one of them may have been the newest when the page asked. */
interface Version extends LayoutVersion { also: number[]; table: Copy<TableFile> | null; objects: Copy<ObjectsFile> | null }

export function openLayouts(o: {
  scene: string; world: World; hooks: SchemaHooks; backups: Backups; clock(): number;
  frames(): FrameSource | null; relay(): RelayCheckpoint;
  /** Stops casts and flights. */
  clearRuntime(): void;
  /** Every page gets the table anew. */
  /** The table stands as it did `at`. */
  resync(at: number): void;
  /** For the record of the session: the table is another one from here on; `was`: the things that stood there. */
  restored(now: SessionCheckpoint, was: ObjectsFile): void;
}): Layouts {
  const { world: w, scene } = o;
  // .pending: the last state of an evening the server could not write into the files when it stopped
  const kept = (reason: string | null) => fallsBack(reason) || reason === 'replaced' || reason === 'pending';

  async function copies<T>(folder: 'tables' | 'objects', max: number, parse: (raw: Record<string, unknown>) => Result<T>): Promise<Array<Copy<T>>> {
    const out: Array<Copy<T>> = [];
    for (const { at, bytes, reason } of await o.backups.copies(folder, scene, kept)) {
      const r = parseStored(bytes, max, folder, parse);
      if (r.ok) out.push({ at, value: r.value });
      if (reason === 'fit') break;
    }
    return out.sort((a, b) => a.at - b.at);
  }

  async function versions(): Promise<Version[]> {
    const [tables, things] = await Promise.all([
      copies('tables', LIMITS.fileBytes.table, (raw) => parseTableFile(raw, scene)),
      copies('objects', LIMITS.fileBytes.objects, (raw) => parseObjectsFile(raw, scene)),
    ]);
    // a copy holds the file as it stood until that moment: at T a file was what its first copy from T on says, or what it is now
    const at = <T>(list: Array<Copy<T>>, t: number) => list.find((c) => c.at >= t - TOGETHER_MS) ?? null;
    // a return moves the clocks of effects and mechanisms, and that alone does not make another arrangement
    const look = (t: Pick<TableFile, 'tokens' | 'turn'>, objects: ObjectsFile['objects']) =>
      JSON.stringify([t.tokens, t.turn ?? null, objects], (key, v: unknown) => (key === 'since' || key === 't0' ? undefined
        // a file has its keys in an order of its own
        : isPlainObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
    const now: Pick<TableFile, 'tokens' | 'turn'> = { tokens: [...w.tokens()].map(({ path: _, ...t }) => t), ...(w.turn ? { turn: w.turn } : {}) };
    const seen = new Map<string, Version | null>([[look(now, w.env.objects), null]]);
    const out: Version[] = [];
    let last = Infinity;
    for (const t of [...new Set([...tables, ...things].map((c) => c.at))].sort((a, b) => b - a)) {
      if (last - t <= TOGETHER_MS) continue;
      const table = at(tables, t), objects = at(things, t);
      const [tokens, stand] = [table?.value ?? now, objects?.value.objects ?? w.env.objects];
      const key = look(tokens, stand);
      const same = seen.get(key);
      if (same !== undefined) {
        same?.also.push(t);
        continue;
      }
      last = t;
      // a figurine of a removed character does not come back
      const v: Version = { at: t, also: [], figurines: tokens.tokens.filter((k) => w.char(k.char)).length, things: stand.length, table, objects };
      seen.set(key, v);
      out.push(v);
    }
    return out;
  }

  /** What stands on the table, as its two files. */
  const files = (cp: Pick<SessionCheckpoint, 'tokens' | 'turn' | 'objects'>) => ({
    tables: printTable({ scene, tokens: cp.tokens, ...(cp.turn ? { turn: cp.turn } : {}) }), objects: objectsText(cp.objects),
  });
  const keep = (f: ReturnType<typeof files>, reason: 'replaced' | 'fit') =>
    Promise.all((['tables', 'objects'] as const).map((folder) => o.backups.keep(folder, scene, Buffer.from(f[folder], 'utf8'), reason)));

  /** The table as it is this moment, with the figurines or the things of a version, or both, in their place. */
  function returned(v: Version): { cp: SessionCheckpoint; was: ReturnType<typeof files>; now: number } {
    const now = o.clock();
    const cp = captureCheckpoint(w, o.relay(), now, o.frames());
    const was = files(cp);
    cp.chars = [];
    if (v.table) {
      cp.tokens = structuredClone(v.table.value.tokens);
      cp.turn = v.table.value.turn ?? null;
      shiftClock(cp.tokens, [], now - v.table.at);
    }
    if (v.objects) {
      cp.objects = structuredClone(v.objects.value);
      shiftClock([], cp.objects.objects, now - v.objects.at);
    }
    return { cp, was, now };
  }

  return {
    async fitted() {
      await w.durable();
      await keep(files(captureCheckpoint(w, o.relay(), o.clock(), o.frames())), 'fit');
    },
    list: async () => (await versions()).map(({ at, figurines, things }) => ({ at, figurines, things })),
    async restore(at) {
      const v = (await versions()).find((x) => x.at === at || x.also.includes(at));
      if (!v) return false;
      await w.durable();
      // checked and kept before the first change
      const first = returned(v);
      prepareRestore(w, first.cp, first.now, o.hooks);
      await keep(first.was, 'replaced');
      // taken anew: a figurine may have been moved while the copies were written
      const { cp, now } = returned(v);
      const fresh = prepareRestore(w, cp, now, o.hooks);
      const things = w.env;
      clearConditionHistory(w);
      clearEffectHistory(w);
      o.clearRuntime();
      putLayout(w, fresh);
      o.restored(captureCheckpoint(w, o.relay(), now, o.frames()), things);
      await w.durable();
      o.resync(v.at);
      return true;
    },
  };
}
