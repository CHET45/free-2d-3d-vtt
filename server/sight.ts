// The sight geometry of the scene on the server: campaign/sight/<scene>.bin, read at start and kept until a GM page
// (or `node tools/sight.mjs`) brings a geometry with another hash; and the dynamic occluders of the objects' states,
// recomputed on every change of the objects. The server has no scene code of its own: without this file and without
// a GM page it holds no geometry, and `current()` is null. Fail closed: whoever decides what a character sees must
// then treat everything the fog could hide as hidden.
//
// Which page may change it: only a GM page of the build the server serves now (`build`, see tools/build-id.mjs). A tab
// of an older build may neither replace the geometry nor drop it. A page of the served build that cannot make its
// geometry (an error, over the limits, nothing blocks sight) drops it, and so does a refused upload of that build: the
// server then holds none, and the file is removed so a restart does not bring the old build back. A geometry without a
// single static triangle is no geometry: it is refused, and such a file is not read.
//
// Which geometry serves: only one stamped with the build served now (the SGT2 header, shared/sight/file.ts). The file
// may hold another (written before a rebuild, by the tool from other sources, by a second server on the same
// campaign/, or an SGT1 file of the engine before): it is held but `current()` stays null until a GM page of the served
// build checks in. When that page's geometry has the same hash, the server only restamps the file's build; otherwise
// the page uploads. The served build is cached: asked again on every check, put and drop, and on a timer when
// `buildEvery` is given (production: a rebuild while the server runs). A change of what serves is told as 'geometry'.
//
// A drop whose file cannot be removed (locked on Windows) leaves a tombstone: the stat of that file is remembered, it is
// never read again in this run, and the server tries to overwrite it with an empty file, which no run reads.
//
// The frames of the scene's things alone (pivots, boxes, states; no triangles) come apart from the geometry:
// campaign/sight/<scene>.frames.bin, an SGT2 file with an empty mesh that every GM page of the served build sends on
// connect (`putFrames`). Carrying and the mechanisms read `frames()`: the frames of the serving geometry, else these.
// They never make the fog ready: `current()` stays null without a real geometry, so a scene whose geometry is over the
// limits still carries its passengers while the fog (off for such a scene) would hide everything.

import { rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { LIMITS } from '../shared/limits.ts';
import type { SceneObject } from '../shared/model.ts';
import type { SightBox } from '../shared/sight/boxes.ts';
import { decodeSight, sightBuildOf, sightHash, stampBuild } from '../shared/sight/file.ts';
import type { SightFrame, SightGeometry } from '../shared/sight/file.ts';
import type { FrameSource } from '../shared/sight/occluders.ts';
import { occludersOf, splittersOf } from '../shared/sight/occluders.ts';
import { trianglesOf } from '../shared/sight/solids.ts';
import { makeFolder, readCapped, replaceGuarded } from './store/atomic.ts';

export interface SightScene {
  /** Names the geometry (shared/sight/file.ts); the same for the same geometry from any build. */
  hash: string;
  geometry: SightGeometry;
  /** Nine floats per triangle: the input of `createSight` / `indexTriangles`; never empty. */
  triangles: Float32Array;
  frames: ReadonlyMap<string, SightFrame>;
}

export interface Occluders {
  /** Counts up on every change of the boxes or the splitters. */
  rev: number;
  /** What hides now: one box per object whose state hides (shared/sight/occluders.ts). */
  boxes: SightBox[];
  /** Every door and hiding state in its closed pose, for the core's cells. */
  splitters: SightBox[];
}

export type PutResult =
  | { ok: true; hash: string; tris: number; written: boolean }
  /** `stale`: the page is of another build than the one served; nothing changed. Otherwise the held geometry was dropped. */
  | { ok: false; code: 'bad-input' | 'internal' | 'stale'; msg: string };

/** Why a page of the served build drops the geometry. */
export type DropWhy = 'failed' | 'over' | 'empty';

export interface SightStore {
  /** null while the server holds no geometry of the build it serves: fail closed. */
  current(): SightScene | null;
  /**
   * The geometry of the file, though it be of another build and not serve: what the characters explored before an update
   * was counted with it (server/fog.ts). null with none.
   */
  held(): SightScene | null;
  /** The bytes of the geometry that serves (`current()`), as on disk; null with none. */
  bytes(): Uint8Array | null;
  /**
   * Whether the server holds the geometry of this hash for `build` (`need` false) and whether `build` is the one served
   * (`stale` true: it is not, and the page must not send its bytes). A file changed on disk since it was read is read
   * again first; a held geometry of this hash stamped with another build is restamped for `build`.
   */
  check(hash: string, build: string): Promise<{ need: boolean; stale: boolean }>;
  /** Checks the bytes of a page of `build`, stamps them with it, writes them unless the same are held, and holds them. */
  put(bytes: Uint8Array, build: string): Promise<PutResult>;
  /** A page of `build` cannot give its geometry: the server holds none and removes the file. */
  drop(build: string, why: DropWhy): Promise<{ ok: true; dropped: boolean } | { ok: false; code: 'stale'; msg: string }>;
  /** The frames of the scene's things for carrying: those of `current()`, else the frames-only file of the served build; null with neither. */
  frames(): FrameSource | null;
  /** Holds the frames-only bytes (an empty mesh) of a page of `build`; refuses a stale build, bad bytes or any triangle. */
  putFrames(bytes: Uint8Array, build: string): Promise<{ ok: true; written: boolean; frames: number } | { ok: false; code: 'bad-input' | 'internal' | 'stale'; msg: string }>;
  occluders(): Occluders;
  /** Recomputes the occluders from the objects; true when they changed. */
  refresh(): boolean;
  /** Called after the geometry that serves or the occluders changed. Returns the removal. */
  onChange(fn: (what: 'geometry' | 'occluders') => void): () => void;
  /** Asks at once which build is served now: a geometry of another one serves no more. */
  look(): Promise<void>;
  /** Stops the timer of the served build. */
  close(): void;
}

const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const STALE_MSG = 'страница ведущего от другой сборки сцены: обновите её; геометрия обзора на сервере не тронута';

/** How long a look at the served build and a step of the store may take, ms. */
const BUILD_MS = 5_000;
const STEP_MS = 30_000;

/** `p`, or a rejection naming `what` once `ms` have passed. */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} за ${ms} мс (timed out)`)), ms);
    timer.unref?.();
    p.then((v) => {
      clearTimeout(timer);
      resolve(v);
    }, (e: unknown) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

interface Held { scene: SightScene; bytes: Uint8Array; tag: string; mtimeMs: number; size: number; build: string }

export async function openSight(o: {
  /** campaign/sight/<scene>.bin */
  file: string;
  /** Same volume as the file, outside the polled folders. */
  tmpDir: string;
  log(line: string): void;
  objects(): Iterable<SceneObject>;
  /**
   * The build id of the GM page the server serves now (tools/build-id.mjs); null when that page carries none, and then
   * no page may change the geometry and none serves. A rejection, or no answer in time, tells nothing: the build last
   * named stays, and none serves before one was. Left out (tests), every page counts as the served build and whatever
   * is held serves.
   */
  build?: () => Promise<string | null>;
  /** Milliseconds between two looks at the served build besides the requests (production); none without. */
  buildEvery?: number;
  /** Milliseconds a look at the served build may take before it is given up; default 5 s. */
  buildMs?: number;
  /** Milliseconds one step of the queue (check, put, drop, a look) may take before it is given up; default 30 s. */
  stepMs?: number;
  /** Tests only: thrown (or awaited) before the named step, as a locked or hung file would. */
  fault?(step: 'remove' | 'tombstone'): void | Promise<void>;
}): Promise<SightStore> {
  const rel = `${path.basename(path.dirname(o.file))}/${path.basename(o.file)}`;
  const framesFile = o.file.replace(/\.bin$/, '') + '.frames.bin';
  const framesRel = `${path.basename(path.dirname(framesFile))}/${path.basename(framesFile)}`;
  let held: Held | null = null;
  /** The frames-only file: what it holds and the build stamped on it. */
  let framesHeld: { src: FrameSource; hash: string; build: string } | null = null;
  /** The build served now, as last told; null before the first answer, undefined without `o.build` (every build serves). */
  let servedNow: string | null | undefined;
  /** The file a drop could not remove: never read again in this run. */
  let tomb: { mtimeMs: number; size: number } | null = null;
  let occ: Occluders = { rev: 0, boxes: [], splitters: [] };
  let occKey = '[[],[]]';
  /** The held build and served build last told to the log as not matching, so it is said once. */
  let toldStale = '';
  const listeners = new Set<(what: 'geometry' | 'occluders') => void>();
  const tell = (what: 'geometry' | 'occluders') => {
    for (const fn of listeners) fn(what);
  };

  const serves = (): boolean => held !== null && (o.build === undefined || (servedNow != null && held.build === servedNow));
  const current = (): SightScene | null => (serves() ? held!.scene : null);
  /** What `current()` and the occluders depend on. */
  const mark = () => ({ served: current()?.hash ?? null, held: held?.scene.hash ?? null });
  /**
   * What was last told: the geometry that served (listeners saw it) and the one held (the occluders follow it). A
   * change is told against this, never against a snapshot taken by the step that made it, so steps that end in any
   * order tell each change once.
   */
  let told = mark();
  const announce = () => {
    const now = mark();
    const was = told;
    told = now;
    if (now.served !== was.served) tell('geometry');
    if (now.held !== was.held) refresh();
    if (held !== null && !serves()) {
      const key = `${held.build}>${servedNow ?? ''}`;
      if (key !== toldStale) {
        toldStale = key;
        o.log(`Геометрия обзора ${rel} от другой сборки (${held.build || 'без сборки'}, сервер раздаёт ${servedNow ?? 'неизвестную'}): туман войны скроет всё, пока страница ведущего этой сборки не подключится`);
      }
    } else {
      toldStale = '';
    }
  };

  /** The geometry the bytes hold; throws on bytes that hold none, and on a geometry without a static triangle. */
  const sceneOf = (bytes: Uint8Array): SightScene => {
    const geometry = decodeSight(bytes);
    if (geometry.mesh.indices.length === 0) throw new RangeError('ни одного треугольника: в сцене ничего не закрывает обзор');
    return {
      hash: sightHash(bytes),
      geometry,
      triangles: trianglesOf(geometry.mesh),
      frames: new Map(geometry.frames.map((f) => [f.key, f])),
    };
  };

  const isTomb = (st: { mtimeMs: number; size: number }) => st.size === 0 || (tomb !== null && st.mtimeMs === tomb.mtimeMs && st.size === tomb.size);

  /** Reads the file; a missing, unreadable, broken, empty, tombstoned or SGT1 file leaves the server without geometry. */
  async function load(): Promise<void> {
    try {
      const st = await stat(o.file);
      if (isTomb(st)) {
        held = null;
        return;
      }
    } catch {
      // read below says what it is
    }
    const r = await readCapped(o.file, LIMITS.sight.bytes);
    if (r.state === 'missing') {
      held = null;
      return;
    }
    if (r.state !== 'ok') {
      held = null;
      o.log(`Геометрия обзора ${rel} не прочитана (${r.state === 'too-big' ? 'слишком большой файл' : r.error}); туман войны скроет всё, пока страница ведущего не пришлёт её снова`);
      return;
    }
    if (isTomb(r)) {
      held = null;
      return;
    }
    try {
      const bytes = new Uint8Array(r.bytes);
      held = { scene: sceneOf(bytes), bytes, tag: r.tag, mtimeMs: r.mtimeMs, size: r.size, build: sightBuildOf(bytes) ?? '' };
    } catch (e) {
      held = null;
      const text = textOf(e);
      o.log(/SGT1/.test(text)
        ? `Геометрия обзора ${rel} старого формата (SGT1, без сборки): туман войны скроет всё, пока страница ведущего не пришлёт её снова`
        : `Геометрия обзора ${rel} испорчена или пуста (${text}); туман войны скроет всё, пока страница ведущего не пришлёт её снова`);
    }
  }

  function refresh(): boolean {
    const scene = held?.scene;
    const src = { origin: scene?.geometry.origin ?? [0, 0, 0] as [number, number, number], frames: scene?.frames ?? new Map() };
    const objects = [...o.objects()];
    const boxes = occludersOf(objects, src);
    const splitters = splittersOf(objects, src);
    const key = JSON.stringify([boxes, splitters]);
    if (key === occKey) return false;
    occKey = key;
    occ = { rev: occ.rev + 1, boxes, splitters };
    tell('occluders');
    return true;
  }

  /** Asks the served build again and caches it. One failed read of a busy disk is no new build: the last one named stays. */
  async function askServed(): Promise<string | null | undefined> {
    if (o.build === undefined) return undefined;
    try {
      servedNow = await within(o.build(), o.buildMs ?? BUILD_MS, 'сборка сцены не названа');
    } catch {
      servedNow ??= null;
    }
    return servedNow;
  }

  /** Whether a page of `build` is of the build served now (asked again). */
  async function served(build: string): Promise<boolean> {
    const now = await askServed();
    return now === undefined || (now !== null && now === build);
  }

  /** Writes `bytes` over whatever the file holds (it is the server's own); the stat of what was written, or why not. */
  async function write(bytes: Uint8Array, file = o.file, name = rel): Promise<{ ok: true; tag: string; mtimeMs: number; size: number } | { ok: false; msg: string }> {
    try {
      await makeFolder(path.dirname(file));
    } catch (e) {
      return { ok: false, msg: `папка ${path.dirname(name)} не создана: ${textOf(e)}` };
    }
    const buf = Buffer.from(bytes);
    // a change from outside lost its race once: whatever is on disk now is replaced
    for (let attempt = 0; attempt < 2; attempt++) {
      const now = await readCapped(file, LIMITS.sight.bytes + 1);
      if (now.state === 'busy') return { ok: false, msg: `${name} не прочитан: ${now.error}` };
      if (now.state === 'too-big') {
        // a file over the cap is no geometry: it goes, and the valid bytes take its place
        try {
          await rm(file, { force: true });
        } catch (e) {
          return { ok: false, msg: `${name} слишком большой и не удалён: ${textOf(e)}` };
        }
        continue;
      }
      const expect = now.state === 'ok' ? now.tag : null;
      const w = await replaceGuarded(file, buf, expect, { tmpDir: o.tmpDir });
      if (w.state === 'busy') return { ok: false, msg: `${name} не записан: ${w.error}` };
      if (w.state === 'written') return { ok: true, tag: w.tag, mtimeMs: w.mtimeMs, size: w.size };
    }
    return { ok: false, msg: `${name} меняется другой программой` };
  }

  /** The frames of frames-only bytes; throws on bad bytes or any triangle. */
  const framesOf = (bytes: Uint8Array): { src: FrameSource; count: number } => {
    const g = decodeSight(bytes);
    if (g.mesh.indices.length > 0) throw new RangeError('ожидались кадры предметов без треугольников');
    return { src: { origin: g.origin, frames: new Map(g.frames.map((f) => [f.key, f])) }, count: g.frames.length };
  };

  /** Reads the frames-only file; anything wrong with it leaves none held (the next GM page sends it again). */
  async function loadFrames(): Promise<void> {
    const r = await readCapped(framesFile, LIMITS.sight.bytes);
    framesHeld = null;
    if (r.state !== 'ok') return;
    try {
      const bytes = new Uint8Array(r.bytes);
      framesHeld = { src: framesOf(bytes).src, hash: sightHash(bytes), build: sightBuildOf(bytes) ?? '' };
    } catch {
      o.log(`Кадры предметов ${framesRel} не прочитаны: их пришлёт страница ведущего`);
    }
  }

  /** The held geometry of this hash, stamped for `build` on disk too; false when the file could not be written. */
  async function restamp(build: string): Promise<boolean> {
    if (held === null) return false;
    const bytes = stampBuild(held.bytes, build);
    const w = await write(bytes);
    if (!w.ok) {
      o.log(`Геометрия обзора не перепечатана для сборки ${build}: ${w.msg}`);
      return false;
    }
    held = { ...held, bytes, tag: w.tag, mtimeMs: w.mtimeMs, size: w.size, build };
    tomb = null;
    o.log(`Геометрия обзора ${rel} подтверждена для сборки ${build || '(без сборки)'}: та же геометрия, файл перепечатан`);
    return true;
  }

  /** Holds no geometry and removes the file (or tombstones it); true when something was held or on disk. */
  async function dropHeld(why: string): Promise<boolean> {
    const had = held !== null;
    held = null;
    let onDisk: { mtimeMs: number; size: number } | null = null;
    try {
      const st = await stat(o.file);
      if (st.isFile() && !isTomb(st)) onDisk = { mtimeMs: st.mtimeMs, size: st.size };
    } catch {
      // no file
    }
    if (onDisk !== null) {
      try {
        await o.fault?.('remove');
        await rm(o.file, { force: true });
      } catch (e) {
        // the file stays: this run never reads it again, and an empty file in its place is read by no run
        tomb = onDisk;
        let blanked = false;
        try {
          await o.fault?.('tombstone');
          const now = await readCapped(o.file, LIMITS.sight.bytes + 1);
          const w = now.state === 'ok' ? await replaceGuarded(o.file, Buffer.alloc(0), now.tag, { tmpDir: o.tmpDir }) : null;
          blanked = w?.state === 'written';
        } catch {
          // left as it is
        }
        o.log(blanked
          ? `${rel} не удалён (${textOf(e)}), но очищен: сервер его больше не прочтёт`
          : `${rel} не удалён и не очищен (${textOf(e)}): до перезапуска сервер его не прочтёт, после перезапуска прочтёт снова`);
      }
    }
    if (!had && onDisk === null) return false;
    o.log(`Геометрия обзора убрана (${why}); туман войны скроет всё, пока страница ведущего не пришлёт годную`);
    announce();
    return true;
  }

  await askServed();
  await load();
  await loadFrames();
  refresh();
  // what listeners find when they subscribe; only the log line of a held file of another build is said now
  told = mark();
  announce();

  /**
   * One step at a time: check, put, drop and the timer's look each run alone, so a check cannot read back a file a drop
   * is removing and a look cannot land in the middle of a restamp.
   */
  let queue: Promise<unknown> = Promise.resolve();
  /** A step stuck in the file system is given up after `stepMs`: its caller is refused and the queue goes on. */
  const serial = <T>(step: () => Promise<T>): Promise<T> => {
    const run = queue.then(() => within(step(), o.stepMs ?? STEP_MS, 'хранилище геометрии обзора не успело'));
    queue = run.catch(() => {});
    return run;
  };
  /** A look of the timer waiting or running: the next tick skips, so a slow answer never piles looks up. */
  let looking = false;
  const look = () => serial(async () => {
    await askServed();
    announce();
  });
  const timer = o.build !== undefined && o.buildEvery !== undefined && o.buildEvery > 0
    ? setInterval(() => {
      if (looking) return;
      looking = true;
      void look().catch(() => {
        // a listener that threw, or a look given up: the next tick looks again
      }).finally(() => {
        looking = false;
      });
    }, o.buildEvery)
    : null;
  timer?.unref();

  return {
    current,
    held: () => held?.scene ?? null,
    look: () => look().catch((e: unknown) => o.log(`Сборка геометрии обзора не названа: ${textOf(e)}`)),
    frames() {
      const c = current();
      if (c !== null) return { origin: c.geometry.origin, frames: c.frames };
      if (framesHeld !== null && (o.build === undefined || (servedNow != null && framesHeld.build === servedNow))) return framesHeld.src;
      return null;
    },
    putFrames: (bytes, build) => serial(async () => {
      if (!(await served(build))) return { ok: false as const, code: 'stale' as const, msg: STALE_MSG };
      let got: { src: FrameSource; count: number };
      let stamped: Uint8Array;
      try {
        got = framesOf(bytes);
        stamped = stampBuild(bytes, build);
      } catch (e) {
        return { ok: false as const, code: 'bad-input' as const, msg: `кадры предметов не приняты: ${textOf(e)}` };
      }
      const hash = sightHash(stamped);
      if (framesHeld !== null && framesHeld.hash === hash && framesHeld.build === build) return { ok: true as const, written: false, frames: got.count };
      const w = await write(stamped, framesFile, framesRel);
      if (!w.ok) return { ok: false as const, code: 'internal' as const, msg: w.msg };
      framesHeld = { src: got.src, hash, build };
      o.log(`Кадры предметов записаны в ${framesRel}: ${got.count}`);
      return { ok: true as const, written: true, frames: got.count };
    }),
    bytes: () => (serves() ? held!.bytes : null),
    check: (hash, build) => serial(async () => {
      try {
        const st = await stat(o.file);
        if ((held === null && !isTomb(st)) || (held !== null && (st.mtimeMs !== held.mtimeMs || st.size !== held.size))) await load();
      } catch {
        // no file: what is held stays (it was written by this run or the file was removed under it)
      }
      const ok = await served(build);
      if (ok && held !== null && held.scene.hash === hash && held.build !== build) await restamp(build);
      announce();
      if (!ok) return { need: false, stale: true };
      return { need: !(held !== null && held.scene.hash === hash && held.build === build), stale: false };
    }),
    put: (bytes, build) => serial(async (): Promise<PutResult> => {
      if (!(await served(build))) return { ok: false, code: 'stale', msg: STALE_MSG };
      /** The page of the served build failed to give its geometry: the old one must not stay in force. */
      const refuse = async (code: 'bad-input' | 'internal', msg: string): Promise<PutResult> => {
        await dropHeld(msg);
        return { ok: false, code, msg };
      };
      let scene: SightScene;
      let stamped: Uint8Array;
      try {
        scene = sceneOf(bytes);
        stamped = stampBuild(bytes, build);
      } catch (e) {
        return refuse('bad-input', `геометрия обзора не принята: ${textOf(e)}`);
      }
      const tris = scene.geometry.mesh.indices.length / 3;
      if (held !== null && held.scene.hash === scene.hash && held.build === build) return { ok: true, hash: scene.hash, tris, written: false };
      const w = await write(stamped);
      if (!w.ok) return refuse('internal', w.msg);
      held = { scene, bytes: stamped, tag: w.tag, mtimeMs: w.mtimeMs, size: w.size, build };
      tomb = null;
      o.log(`Геометрия обзора записана в ${rel}, треугольников: ${tris}`);
      announce();
      return { ok: true, hash: scene.hash, tris, written: true };
    }),
    drop: (build, why) => serial(async () => {
      if (!(await served(build))) return { ok: false, code: 'stale', msg: STALE_MSG };
      const text = why === 'empty' ? 'в сборке ничего не закрывает обзор'
        : why === 'over' ? 'геометрия сборки больше предела' : 'страница ведущего не собрала геометрию';
      return { ok: true as const, dropped: await dropHeld(text) };
    }),
    occluders: () => occ,
    refresh,
    onChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    close() {
      if (timer !== null) clearInterval(timer);
    },
  };
}
