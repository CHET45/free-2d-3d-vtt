// The scenes a session has been on: `.runtime/play-sessions/_scenes.json`, which no scene's own file is called (an id has no
// `_`). Every scene adds itself when the recording begins or goes on there, so the question before «Вернуть к началу» names
// all the others wherever it is asked: a file of one scene would know only of those the table was on before it. By id: what
// a scene is called is looked up when somebody asks.

import fs from 'node:fs';
import path from 'node:path';
import type { Id } from '../shared/model.ts';
import { makeFolderSync, replaceGuardedSync, sha256 } from './store/atomic.ts';

/** The sessions the file remembers, the newest last. */
const KEEP = 20;

interface Been { session: string; scenes: Id[] }

const fileOf = (dir: string): string => path.join(dir, '_scenes.json');

/** The sessions the file holds; none when there is no file or it does not read. */
function read(dir: string): { list: Been[]; tag: string | null } {
  let raw: Buffer;
  try {
    raw = fs.readFileSync(fileOf(dir));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    return { list: [], tag: null };
  }
  let list: unknown = null;
  try {
    list = (JSON.parse(raw.toString('utf8')) as { sessions?: unknown } | null)?.sessions;
  } catch {
    // written anew by the next scene
  }
  const isBeen = (x: unknown): x is Been => {
    const { session, scenes } = (x ?? {}) as Partial<Been>;
    return typeof session === 'string' && Array.isArray(scenes) && scenes.every((id) => typeof id === 'string');
  };
  return { list: Array.isArray(list) ? list.filter(isBeen) : [], tag: sha256(raw) };
}

/** The scenes of the session but `scene`, in the order the table came to them. */
export const otherScenes = (dir: string, session: string, scene: Id): Id[] => (read(dir).list.find((x) => x.session === session)?.scenes ?? []).filter((id) => id !== scene);

/** Adds the scene to the session. Throws when the file cannot be written. */
export function addScene(dir: string, session: string, scene: Id, tmpDir: string): void {
  const { list, tag } = read(dir);
  const been = list.find((x) => x.session === session) ?? { session, scenes: [] };
  if (been.scenes.includes(scene)) return;
  been.scenes.push(scene);
  const sessions = [...list.filter((x) => x !== been), been].slice(-KEEP);
  makeFolderSync(dir);
  const done = replaceGuardedSync(fileOf(dir), Buffer.from(JSON.stringify({ v: 1, sessions })), tag, tmpDir);
  if (done !== 'written') throw new Error(done === 'busy' ? 'файл занят' : 'файл меняется другой программой');
}
