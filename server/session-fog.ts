// What the characters had explored when a session began, for «Вернуть к началу» of a 3D scene (play-session.ts). It lies
// beside the start in .runtime/play-sessions, a file of the fog's own form (fog-store.ts): `<scene>.fog-<hash>.bin`, named
// by what is in it, and the start names the hash. So a start always goes with the memory of its own moment, whatever of
// the two was written last when a server fell. `before-reset-<scene>-<rev>.fog.bin` is the same of a copy before a return.

import fs from 'node:fs';
import path from 'node:path';
import { decodeFog, FOG_FILE_BYTES } from './fog-store.ts';
import type { FogFile } from './fog-store.ts';
import { makeFolder, readCapped, replaceGuarded, sha256 } from './store/atomic.ts';

const nameOf = (bytes: Uint8Array): string => sha256(bytes).slice(0, 16);
const HASH = /^[0-9a-f]{16}$/;
const fileOf = (dir: string, scene: string, hash: string): string => path.join(dir, `${scene}.fog-${hash}.bin`);

/** A name of a memory as a start holds it; null for anything else. */
export const fogName = (v: unknown): string | null => (typeof v === 'string' && HASH.test(v) ? v : null);

/** Whether a file is the memory a start of `scene` went with. */
export function isStartFog(name: string, scene: string): boolean {
  const head = `${scene}.fog-`;
  return name.startsWith(head) && name.endsWith('.bin') && HASH.test(name.slice(head.length, -'.bin'.length));
}

/** Puts these bytes into the file, whatever it holds. Rejects when it cannot. */
async function put(file: string, bytes: Uint8Array, tmpDir: string): Promise<void> {
  await makeFolder(path.dirname(file));
  const old = await readCapped(file, FOG_FILE_BYTES);
  if (old.state === 'ok' && old.tag === sha256(bytes)) return;
  if (old.state === 'busy' || old.state === 'too-big') throw new Error(old.state === 'busy' ? old.error : 'файл слишком большой');
  const w = await replaceGuarded(file, Buffer.from(bytes), old.state === 'ok' ? old.tag : null, { tmpDir });
  if (w.state !== 'written') throw new Error(w.state === 'busy' ? w.error : 'файл меняется другой программой');
}

/** Writes the memory a start goes with; its name for the start. */
export async function keepStartFog(dir: string, scene: string, bytes: Uint8Array, tmpDir: string): Promise<string> {
  const hash = nameOf(bytes);
  await put(fileOf(dir, scene, hash), bytes, tmpDir);
  return hash;
}

/** Whether the memory a start went with is there and whole; one another program holds for a moment counts as whole. */
export function startFogReads(dir: string, scene: string, hash: string): boolean {
  const file = fileOf(dir, scene, hash);
  if (!fs.existsSync(file)) return false;
  try {
    return nameOf(new Uint8Array(fs.readFileSync(file))) === hash;
  } catch {
    return true;
  }
}

/** The memory a start went with. Rejects when there is none, or not that one. */
export async function readStartFog(dir: string, scene: string, hash: string): Promise<FogFile> {
  const r = await readCapped(fileOf(dir, scene, hash), FOG_FILE_BYTES);
  if (r.state !== 'ok') throw new Error(r.state === 'busy' ? r.error : r.state === 'missing' ? 'файла нет' : 'файл слишком большой');
  const bytes = new Uint8Array(r.bytes);
  if (nameOf(bytes) !== hash) throw new Error('файл изменён вне стола');
  return decodeFog(bytes);
}

/** The memories of starts that are no more; `kept`: the one of the start there is. */
export function pruneStartFog(dir: string, scene: string, kept: string | null): void {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (isStartFog(name, scene) && (kept === null || path.join(dir, name) !== fileOf(dir, scene, kept))) fs.rmSync(path.join(dir, name), { force: true });
  }
}

/** The memory that goes with a copy before a return, by the copy's name. */
export const fogOfCopy = (copy: string): string => copy.replace(/\.json$/, '.fog.bin');
export const keepCopyFog = (dir: string, copy: string, bytes: Uint8Array, tmpDir: string): Promise<void> => put(path.join(dir, fogOfCopy(copy)), bytes, tmpDir);
