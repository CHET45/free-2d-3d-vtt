// The recorded sessions of campaign/chronicle/ as the GM's replay reads them: a list, and one session's lines across all
// its files. Read only; served to the GM page alone (/gm/api/chronicle in server.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { readChronicle } from './chronicle.ts';
import type { ChronicleLine } from './chronicle.ts';

/** The name of a session: its first file without the extension, «2026-11-20-1». Nothing else is ever read. */
export const SESSION_RE = /^\d{4}-\d{2}-\d{2}-\d{1,4}$/;
const FILE_RE = /^\d{4}-\d{2}-\d{2}-\d{1,4}\.jsonl$/;

export interface SessionInfo {
  session: string;
  /** Its files in the order of their parts. */
  files: string[];
  /** The scene of each part, repeats left out. */
  scenes: string[];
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

interface Part { file: string; part: number; lines: ChronicleLine[]; torn: boolean }

function parts(dir: string): Map<string, Part[]> {
  const out = new Map<string, Part[]>();
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return out;
  }
  for (const file of names) {
    if (!FILE_RE.test(file)) continue;
    let read: ReturnType<typeof readChronicle>;
    try {
      read = readChronicle(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch {
      continue;
    }
    const first = read.lines[0];
    if (!first || first.kind !== 'session' || typeof first.session !== 'string' || !SESSION_RE.test(first.session)) continue;
    const list = out.get(first.session) ?? [];
    list.push({ file, part: Number(first.part) || 1, lines: read.lines, torn: read.torn });
    out.set(first.session, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.part - b.part);
  return out;
}

/** Every session of the folder, newest first. */
export function listSessions(dir: string): SessionInfo[] {
  const out: SessionInfo[] = [];
  for (const [session, list] of parts(dir)) {
    const all = list.flatMap((p) => p.lines);
    const heads = list.map((p) => p.lines[0]).filter((l) => l.kind === 'session');
    const first = heads[0];
    if (!first || first.kind !== 'session') continue;
    out.push({
      session,
      files: list.map((p) => p.file),
      scenes: [...new Set(heads.map((h) => (h.kind === 'session' ? h.scene : '')))],
      title: first.title ?? first.scene,
      started: first.started,
      from: all[0]?.at ?? 0,
      to: all.at(-1)?.at ?? 0,
      lines: all.length,
      casts: all.filter((l) => l.kind === 'cast').length,
      rounds: all.filter((l) => l.kind === 'turn:round').length,
      ended: list.at(-1)?.lines.at(-1)?.kind === 'end',
    });
  }
  return out.sort((a, b) => (a.started < b.started ? 1 : a.started > b.started ? -1 : b.session.localeCompare(a.session)));
}

/** One session's lines, its parts in order; `torn`: some part ended with a line cut by a crash. Null: no such session. */
export function readSession(dir: string, session: string): { lines: ChronicleLine[]; torn: boolean } | null {
  if (!SESSION_RE.test(session)) return null;
  const list = parts(dir).get(session);
  if (!list) return null;
  return { lines: list.flatMap((p) => p.lines), torn: list.some((p) => p.torn) };
}
