// The level of a 3D scene made of a GLB file: a file on its way in from the GM's browser, and level.json with the model
// read from the scene's folder when a page asks, so that no level needs a build of its own.

import { createHash } from 'node:crypto';
import { open, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { Issue } from '../shared/issue.ts';
import { LEVEL_FILE, LEVEL_MODEL_PATH, LEVEL_MODEL_RE, placeLevel, playersLevel, readLevel } from '../shared/level.ts';
import type { Level, LevelGmPage, LevelPage, LevelRead } from '../shared/level.ts';
import { notMade, readLevelFile } from '../shared/level-file.ts';
import type { LevelSaid } from '../shared/level-guess.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Vec3 } from '../shared/model.ts';
import type { FileProblem } from '../shared/protocol.ts';
import { decodeJsonText } from '../shared/validate.ts';
import { markOf as mark } from './map2d.ts';
import { readSceneMeta } from './scene-data.ts';
import { readCapped } from './store/atomic.ts';

/** level.json at most, bytes: ten thousand nodes with their names. */
const LEVEL_JSON_BYTES = 4_000_000;
/** An upload aborts after this long without data. */
const IDLE_MS = 30_000;

const hash = (...parts: Array<string | Uint8Array>): string => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest('hex');
};

/** Of a file hashed before the table gets its turn, bytes: a game goes on while a level of 100 MB comes in. */
const HASH_STEP = 4_000_000;
async function hashOf(parts: readonly Uint8Array[]): Promise<string> {
  const h = createHash('sha256');
  for (const p of parts) {
    for (let at = 0; at < p.length; at += HASH_STEP) {
      h.update(p.subarray(at, at + HASH_STEP));
      await new Promise((next) => setImmediate(next));
    }
  }
  return h.digest('hex');
}

export type ReceivedLevel = { ok: true; level: Level } | { ok: false; code: number; error: string };

/** The body of an upload into `file`: null once it is whole, else why not. `most` and `idleMs`: for a test. */
export async function receiveModel(req: IncomingMessage, file: string, { most = LIMITS.sceneModel.upload, idleMs = IDLE_MS }: { most?: number; idleMs?: number } = {}): Promise<{ code: number; error: string } | null> {
  const tooBig = { code: 413, error: `Файл больше ${most / 1e6} МБ: сервер такой не принимает. Уменьшите текстуры или разделите уровень на два.` };
  const declared = Number(req.headers['content-length'] ?? NaN);
  if (declared > most) return tooBig;
  const out = await open(file, 'wx');
  const idle = setTimeout(() => req.destroy(), idleMs);
  let size = 0;
  try {
    // what is left of a body too long is read past by Node, so that the answer still finds its way
    for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      idle.refresh();
      size += chunk.length;
      if (size > most) return tooBig;
      await out.write(chunk);
    }
  } catch (e) {
    if (!req.destroyed || req.complete) throw e;
  } finally {
    clearTimeout(idle);
    await out.close();
  }
  return req.complete && !(size < declared) ? null : { code: 400, error: 'Файл пришёл не целиком. Загрузите его ещё раз.' };
}

/** Takes the uploaded file apart and writes the model the pages get beside it, into the folder of the new scene. `said`: what the GM's browser found in it. */
export async function levelOf(file: string, dir: string, source: string, said: LevelSaid = {}): Promise<ReceivedLevel> {
  const no = (why: string): ReceivedLevel => ({ ok: false, code: 400, error: notMade(why) });
  const read = await readCapped(file, LIMITS.sceneModel.upload);
  if (read.state !== 'ok') throw new Error(`${file}: ${read.state}`);
  const model = readLevelFile(read.bytes, said);
  if (!model.ok) return no(model.msg);
  const { parts, credits, tree: _, ...setup } = model.value;
  const name = `level-${(await hashOf(parts)).slice(0, 8)}.glb`;
  // what is written is what will be read
  const level = readLevel({ v: 1, file: name, turn: 0, ...setup, ...(source ? { source } : {}), ...(credits ? { credits } : {}) });
  if (!level.ok) return no(level.msg);
  await writeFile(path.join(dir, name), parts);
  return { ok: true, level: level.value };
}

/** level.json of a scene's folder, with its model there. */
export async function readSceneLevel(dir: string): Promise<LevelRead> {
  const r = await readCapped(path.join(dir, LEVEL_FILE), LEVEL_JSON_BYTES);
  if (r.state !== 'ok') return { ok: false, msg: r.state === 'missing' ? `у сцены нет ${LEVEL_FILE}` : r.state === 'busy' ? `${LEVEL_FILE} не прочитать: ${r.error}` : `${LEVEL_FILE} слишком большой` };
  const decoded = decodeJsonText(r.bytes, LEVEL_JSON_BYTES);
  if (!decoded.ok) return { ok: false, msg: `${LEVEL_FILE} не читается: ${decoded.issues[0]?.msg ?? 'не JSON'}` };
  const read = readLevel(decoded.value);
  if (!read.ok) return read;
  const model = await stat(path.join(dir, read.value.file)).catch(() => null);
  return model?.isFile() ? read : { ok: false, msg: `в папке сцены нет модели ${read.value.file}` };
}

export interface LevelData {
  /** The level as it is now, or the last valid one; null when the scene never had a valid one. */
  forGm(): Promise<LevelGmPage | null>;
  /** The same for a player's page: what only the GM may read is not in it, nor does its `rev` tell of a change there. */
  forPlayers(): Promise<LevelPage | null>;
  /** The build id the sight geometry of this scene goes by: a level that stands otherwise makes the old geometry stale. */
  sightBuild(): Promise<string | null>;
  /** Where the GM set the entrance, world metres; null: it is for the pages to find. */
  entrance(): Vec3 | null;
  /** The file of a model by the name in the address a page asks; null for anything else of the folder. */
  model(name: string): string | null;
  problems(): FileProblem[];
}

/** @param o.build the build of the GM page every level shares (tools/build-id.mjs) */
export function openLevelData(o: { dir: string; id: string; build(): Promise<string | null>; log(line: string): void; changed?(): void }): LevelData {
  /** `all`: the hash of everything the level says, the GM's part too; `model`: the mark of its model's file, which may be replaced under its name. */
  let good: { level: Level; all: string; model: string } | null = null;
  /** The files as they were when they were read: the pages ask often, and level.json may be of megabytes. */
  let seen = '';
  let wrong: string | null = null;
  let reading: Promise<void> | null = null;
  /** The build id read last: a page of it may be half written while a new one is built. */
  let built: string | null = null;
  const build = async (): Promise<string | null> => (built = await o.build());

  const marks = async (file = ''): Promise<string> => (await Promise.all([mark(path.join(o.dir, LEVEL_FILE)), file && mark(path.join(o.dir, file))])).join('|');
  const read = async (): Promise<void> => {
    // taken before the reading: a file replaced while it is read has another mark at the next ask
    const now = await marks(good?.level.file);
    if (good && now === seen) return;
    const read = await readSceneLevel(o.dir);
    const was = wrong;
    wrong = read.ok ? null : read.msg;
    const same = read.ok && read.value.file === good?.level.file;
    if (read.ok) good = { level: read.value, all: hash(JSON.stringify(read.value)), model: hash(await mark(path.join(o.dir, read.value.file))).slice(0, 8) };
    // one that does not read, or names another model, is read again at the next ask
    seen = same ? now : '';
    if (!read.ok && wrong !== was) o.log(`Уровень сцены «${o.id}» не читается${good ? ', на столе остаётся прежний' : ''}: ${read.msg}`);
    if (read.ok && was !== null) o.log(`Уровень сцены «${o.id}» снова читается.`);
    if (wrong !== was) o.changed?.();
  };
  const refresh = async (): Promise<typeof good> => {
    await (reading ??= read().finally(() => { reading = null; }));
    return good;
  };
  const page = async ({ level, model }: NonNullable<typeof good>): Promise<LevelPage> => {
    const [meta, setup] = [await readSceneMeta(o.dir), playersLevel(level)];
    // a browser keeps the model for good, so another file has another address
    const url = `${LEVEL_MODEL_PATH}${level.file}?v=${model}`;
    return { id: o.id, rev: hash(JSON.stringify([meta, setup, url])).slice(0, 12), url, meta, level: setup };
  };
  /** What stands in the scene and how: neither the words of the GM nor the places are in it, which stop no eye. */
  const stamp = ({ level, model }: NonNullable<typeof good>, build: string | null): string | null => {
    const { places: _, ...stands } = playersLevel(level);
    return build === null ? null : hash(build, '\0', JSON.stringify([level.file, model, stands])).slice(0, 16);
  };
  const issue = (msg: string): Issue => ({ path: '', code: 'invariant', msg, level: 'error' });

  return {
    async forGm() {
      const now = await refresh();
      if (!now) return null;
      const { nodes, source, credits, guessed } = now.level;
      const open = await page(now);
      // the names of the storeys the players do not read and the places they do not know of are the GM's to set
      const { floors, places } = now.level;
      return { ...open, level: { ...open.level, ...(floors ? { floors } : {}), ...(places ? { places } : {}) }, rev: hash(open.rev, now.all).slice(0, 12), build: stamp(now, await build().catch(() => built)), nodes, ...(source ? { source } : {}), ...(credits ? { credits } : {}), ...(guessed ? { guessed } : {}) };
    },
    async forPlayers() {
      const now = await refresh();
      return now && page(now);
    },
    async sightBuild() {
      const now = await refresh();
      return now && stamp(now, await build());
    },
    entrance: () => (good?.level.entry ? placeLevel(good.level).at(good.level.entry) : null),
    model: (name) => (good && LEVEL_MODEL_RE.test(name) && name === good.level.file ? path.join(o.dir, name) : null),
    problems: () => (wrong === null ? [] : [{
      file: `scenes/${o.id}/${LEVEL_FILE}`, kind: 'schema', level: 'error', issues: [issue(wrong)], at: Date.now(), entity: null,
      serving: good ? 'last-good' : 'nothing', pending: false, actions: [],
    }]),
  };
}
