// The recorded sessions of campaign/chronicle/ as the GM's replay reads them: a list, and one session's lines across all
// its files. Read only; served to the GM page alone (/gm/api/chronicle in server.mjs).

import fs from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { readChronicle } from './chronicle.ts';
import type { ChronicleCarry, ChronicleLine } from './chronicle.ts';

/** The name of a session: its first file without the extension, «2026-11-20-1». Nothing else is ever read. */
export const SESSION_RE = /^\d{4}-\d{2}-\d{2}-\d{1,4}$/;
const FILE_RE = /^\d{4}-\d{2}-\d{2}-\d{1,4}\.jsonl$/;

export interface SessionInfo {
  session: string;
  /** Its files in the order of their parts. */
  files: string[];
  /** The scene of each part, repeats left out. */
  scenes: string[];
  /** The names of `scenes`, in the same order. */
  titles: string[];
  /** The name of the first scene. */
  title: string;
  /** ISO time the session started. */
  started: string;
  /** Server clock, ms, of its first and last line. */
  from: number;
  to: number;
  lines: number;
  casts: number;
  /** Changes of the round. */
  rounds: number;
  /** Its last file ends with an `end` line: closed in order. */
  ended: boolean;
}

/** What the list needs of one file, kept while the file stays as it was: an old recording is read whole only once. */
interface Part {
  file: string;
  session: string;
  part: number;
  scene: string;
  title: string;
  started: string;
  from: number;
  to: number;
  lines: number;
  casts: number;
  rounds: number;
  ended: boolean;
  /** The number of its last line. */
  n: number;
}

/** By path: the size and the time the file had when it was read; `part` null: it is no recording. */
const seen = new Map<string, { size: number; mtimeMs: number; part: Part | null }>();

function partOf(file: string, text: string): Part | null {
  const { lines } = readChronicle(text);
  const first = lines[0];
  if (!first || first.kind !== 'session' || typeof first.session !== 'string' || !SESSION_RE.test(first.session)) return null;
  const last = lines[lines.length - 1];
  return {
    file, session: first.session, part: Number(first.part) || 1, scene: first.scene, title: first.title ?? first.scene, started: first.started,
    from: first.at ?? 0, to: last.at ?? 0, lines: lines.length,
    casts: lines.filter((l) => l.kind === 'cast').length, rounds: lines.filter((l) => l.kind === 'turn:round').length,
    ended: last.kind === 'end', n: Number(last.n) || lines.length,
  };
}

/** The sessions of the folder, each with its parts in order. One file at a time: the table goes on between them. */
async function parts(dir: string): Promise<Map<string, Part[]>> {
  const out = new Map<string, Part[]>();
  const names = (await readdir(dir).catch(() => [] as string[])).filter((file) => FILE_RE.test(file));
  const paths = new Set(names.map((file) => path.join(dir, file)));
  for (const at of seen.keys()) if (path.dirname(at) === path.join(dir) && !paths.has(at)) seen.delete(at);
  for (const file of names) {
    const at = path.join(dir, file);
    const st = await stat(at).catch(() => null);
    if (!st?.isFile()) continue;
    let known = seen.get(at);
    if (known === undefined || known.size !== st.size || known.mtimeMs !== st.mtimeMs) {
      const text = await readFile(at, 'utf8').catch(() => null);
      if (text === null) continue;
      known = { size: st.size, mtimeMs: st.mtimeMs, part: partOf(file, text) };
      seen.set(at, known);
    }
    if (known.part === null) continue;
    const list = out.get(known.part.session) ?? [];
    list.push(known.part);
    out.set(known.part.session, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.part - b.part);
  return out;
}

/** Every session of the folder, newest first. */
export async function listSessions(dir: string): Promise<SessionInfo[]> {
  const out: SessionInfo[] = [];
  for (const [session, list] of await parts(dir)) {
    const sum = (of: 'lines' | 'casts' | 'rounds') => list.reduce((n, p) => n + p[of], 0);
    out.push({
      session,
      files: list.map((p) => p.file),
      scenes: [...new Set(list.map((p) => p.scene))],
      titles: [...new Map(list.map((p) => [p.scene, p.title])).values()],
      title: list[0].title,
      started: list[0].started,
      from: list[0].from,
      to: list[list.length - 1].to,
      lines: sum('lines'),
      casts: sum('casts'),
      rounds: sum('rounds'),
      ended: list[list.length - 1].ended,
    });
  }
  return out.sort((a, b) => (a.started < b.started ? 1 : a.started > b.started ? -1 : b.session.localeCompare(a.session)));
}

/** Whether the file or session `a` was numbered after `b`: by the day, then by the number of the day. */
function after(a: string, b: string): boolean {
  const of = (name: string): [string, number] => [name.slice(0, 10), Number.parseInt(name.slice(11), 10)];
  const [[day, n], [day2, n2]] = [of(a), of(b)];
  return day === day2 ? n > n2 : day > day2;
}

/** The files numbered after the first one of `session`, as it begins: left by a clock that was ahead, they are no later evening. */
export function filesAhead(dir: string, session: string): string[] {
  try {
    return fs.readdirSync(dir).filter((file) => FILE_RE.test(file) && after(file, session));
  } catch {
    return [];
  }
}

/**
 * Where a recording that fell stands when nobody closed it, it was on `scene` and no other was made since, with the time of
 * its last line, server clock; else null. `kept`: which one it is and what stood ahead of it (`filesAhead`), for the clock may
 * have gone back meanwhile; without it, from a server that did not keep it, the newest by its last line.
 */
export async function cutSession(dir: string, scene: string, kept?: { session: string; ahead: readonly string[] }): Promise<{ carry: ChronicleCarry; to: number } | null> {
  const all = await parts(dir);
  let last: Part | null = null;
  if (kept) {
    last = all.get(kept.session)?.at(-1) ?? null;
    for (const list of last === null ? [] : all.values()) {
      if (list.some((p) => p.session !== kept.session && after(p.file, last!.file) && !kept.ahead.includes(p.file))) return null;
    }
  } else for (const list of all.values()) {
    const part = list[list.length - 1];
    if (last === null || part.to > last.to) last = part;
  }
  if (last === null || last.ended || last.scene !== scene) return null;
  return { carry: { session: last.session, file: path.join(dir, last.file), part: last.part, n: last.n, scene }, to: last.to };
}

/** One session's lines, its parts in order; `torn`: some part ended with a line cut by a crash. Null: no such session. */
export async function readSession(dir: string, session: string): Promise<{ lines: ChronicleLine[]; torn: boolean } | null> {
  if (!SESSION_RE.test(session)) return null;
  const list = (await parts(dir)).get(session);
  if (!list) return null;
  const lines: ChronicleLine[] = [];
  let torn = false;
  for (const p of list) {
    const text = await readFile(path.join(dir, p.file), 'utf8').catch(() => null);
    if (text === null) continue;
    const read = readChronicle(text);
    for (const l of read.lines) lines.push(l);
    torn ||= read.torn;
  }
  return { lines, torn };
}
