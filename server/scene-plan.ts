// What the GM adds to the list of scenes as he prepares an evening, in the campaign and never in the folder of a scene, since
// a page of the players is built out of that: `campaign/scenes.json`, the scenes he lists (`shown`) and their order, and
// `campaign/scene-notes/<scene>.json`, a note for himself. Only /gm/api/scenes* tells of them (scenes.ts).

import { readFileSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { LIMITS } from '../shared/limits.ts';
import { absent, replaceGuarded, sha256 } from './store/atomic.ts';
import type { Backups } from './store/backups.ts';

export const SCENE_NOTES = 'scene-notes';
/** In the backups: a `campaign/scenes.json` that could not be read, before the first change of the list replaced it. */
export const SCENE_LIST = 'scene-list';

type Obj = Record<string, unknown>;

export interface ScenePlan {
  /** The scenes the GM chose to see in the short list; null when he has not. */
  shown(): string[] | null;
  /** In the GM's order; what it does not know yet stands at the end as it came. */
  inOrder(ids: readonly string[]): string[];
  /** The file is there and is no list: the scenes stand as if there were none. 'kept': a change has replaced it since the start, it is in the backups. */
  broken(): 'now' | 'kept' | null;
  /** Changes the file; what it does not name stays. Throws what the disk throws, in words. */
  save(change: { shown?: string[]; order?: string[] }): Promise<void>;
  note(id: string): string;
  /** `was`: the note the GM began from. Null: written; else the note as it is now, which another page of his has changed. */
  setNote(id: string, text: string, was: string): Promise<{ now: string } | null>;
  /** A copy of a scene comes with its note. */
  copyNote(from: string, to: string): Promise<void>;
}

const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null);

const objOf = (bytes: Buffer): Obj | null => {
  try {
    const v: unknown = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Obj : null;
  } catch {
    return null;
  }
};
const read = (file: string): Buffer | null => {
  try {
    return readFileSync(file);
  } catch (e) {
    if (absent(e)) return null;
    throw e;
  }
};
const listIn = (campaignDir: string): string => path.join(campaignDir, 'scenes.json');
const objIn = (file: string): Obj => {
  try {
    return objOf(readFileSync(file)) ?? {};
  } catch {
    return {};
  }
};
/** `ids` in the order the GM gave the scenes of this campaign; what it does not know stands at the end as it came. */
export function inOrder(campaignDir: string, ids: readonly string[]): string[] {
  const saved = strings(objIn(listIn(campaignDir)).order) ?? [];
  const at = new Map(saved.map((id, i) => [id, i]));
  return [...ids].sort((a, b) => (at.get(a) ?? saved.length) - (at.get(b) ?? saved.length));
}
/** The new order of `all` when some of its scenes, `moved`, change places among themselves: the others stay where they are. */
export function reordered(all: readonly string[], moved: readonly string[]): string[] {
  const mine = [...new Set(moved)].filter((id) => all.includes(id));
  let n = 0;
  return all.map((id) => (mine.includes(id) ? mine[n++] : id));
}
/** As a text field gives it, and no line with nothing on it at the end. */
export const noteText = (v: unknown): string | null => {
  const text = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trimEnd() : null;
  return text === null || text.length > LIMITS.notes ? null : text;
};

export function openScenePlan(o: { campaignDir: string; tmpDir: string; backups: Backups }): ScenePlan {
  const listFile = listIn(o.campaignDir);
  let kept = false;
  const noteFile = (id: string): string => path.join(o.campaignDir, SCENE_NOTES, `${id}.json`);
  async function write(file: string, value: Obj, keep?: (was: Buffer) => Promise<unknown>): Promise<void> {
    const old = await readFile(file).catch(() => null);
    const w = await replaceGuarded(file, Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8'), old ? sha256(old) : null, {
      tmpDir: o.tmpDir, onBefore: async (was) => { if (was) await keep?.(was); },
    });
    if (w.state !== 'written') throw new Error(`${path.relative(o.campaignDir, file)}: ${w.state === 'busy' ? w.error : 'файл изменился в эту же минуту'}`);
  }
  const note = (id: string): string => noteText(objIn(noteFile(id)).text) ?? '';
  const putNote = async (id: string, text: string): Promise<void> => {
    await mkdir(path.dirname(noteFile(id)), { recursive: true });
    await write(noteFile(id), { v: 1, scene: id, text }, (was) => o.backups.keep(SCENE_NOTES, id, was, 'replaced'));
  };
  return {
    shown: () => strings(objIn(listFile).shown),
    inOrder: (ids) => inOrder(o.campaignDir, ids),
    broken() {
      try {
        const bytes = read(listFile);
        return bytes !== null && objOf(bytes) === null ? 'now' : kept ? 'kept' : null;
      } catch {
        return 'now';
      }
    },
    async save(change) {
      // one that another program holds is not taken for an empty one: this throws, and nothing is lost
      const bytes = read(listFile);
      const now = bytes === null ? {} : objOf(bytes);
      await write(listFile, { ...now, ...change }, now ? undefined : async (was) => {
        await o.backups.keep(SCENE_LIST, 'scenes', was, 'corrupt');
        kept = true;
      });
    },
    note,
    async setNote(id, text, was) {
      const now = note(id);
      if (now !== was && now !== text) return { now };
      if (now === text) return null;
      if (text !== '') await putNote(id, text);
      else {
        await o.backups.keep(SCENE_NOTES, id, await readFile(noteFile(id)), 'replaced');
        await rm(noteFile(id), { force: true });
      }
      return null;
    },
    async copyNote(from, to) {
      const text = note(from);
      if (text !== '') await putNote(to, text);
    },
  };
}
