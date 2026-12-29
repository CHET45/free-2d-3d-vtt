// The chronicle: the server's full, append-only record of a session, whatever any journal shows (spec «Журнал»,
// «Летопись»). One JSON object per line in campaign/chronicle/<YYYY-MM-DD>-<n>.jsonl. A session is one run of the
// server; a file that grows past its cap is closed and the session goes on in the next free number of the day, each
// file starting with a `session` line that names the session and its part. Every line goes to the file in one write
// of the whole line, so a crash can at worst leave one torn line at the very end, which the reader passes over; a
// new run never appends to an old file. Nothing here is ever sent to a player.

import fs from 'node:fs';
import path from 'node:path';
import type { Vec3 } from '../shared/model.ts';
import type { ChroniclePlace } from '../shared/protocol.ts';
import type { Actor } from '../shared/view.ts';
import type { ChronicleBody, ChronicleLine } from '../shared/chronicle.ts';
import { makeFolderSync, reason } from './store/atomic.ts';

export type {
  ChronicleBody, ChronicleFigure, ChronicleKind, ChronicleLine, ChronicleObject, ChronicleWho, Joined, ObjectChange, VitalsChange,
} from '../shared/chronicle.ts';

// ── Places ───────────────────────────────────────────────────────────────────

/** Metres with one decimal and a comma: 3.14 → «3,1». */
export function metres(d: number): string {
  return (Math.round(d * 10) / 10).toFixed(1).replace('.', ',');
}

const inside = (p: Vec3, b: { min: Vec3; max: Vec3 }) => [0, 1, 2].every((i) => p[i] >= b.min[i] && p[i] <= b.max[i]);
const volume = (b: { min: Vec3; max: Vec3 }) => [0, 1, 2].reduce((v, i) => v * Math.max(0, b.max[i] - b.min[i]), 1);

/**
 * «Склад» when the point is inside a zone of a place (the smallest that holds it), else «Двор, 3,1 м»: the nearest
 * place by straight distance in the world; undefined without places.
 */
export function placeText(p: Vec3, places: readonly ChroniclePlace[]): string | undefined {
  let zone: ChroniclePlace | null = null;
  for (const pl of places) if (pl.box && inside(p, pl.box) && (!zone || volume(pl.box) < volume(zone.box!))) zone = pl;
  if (zone) return zone.name;
  let best: ChroniclePlace | null = null;
  let bestD = Infinity;
  for (const pl of places) {
    const d = Math.hypot(p[0] - pl.p[0], p[1] - pl.p[1], p[2] - pl.p[2]);
    if (d < bestD) {
      bestD = d;
      best = pl;
    }
  }
  return best ? `${best.name}, ${metres(bestD)} м` : undefined;
}

/** A position as the file keeps it: centimetres. */
export function point(p: readonly number[]): Vec3 {
  const r = (n: number) => Math.round(n * 100) / 100 + 0;
  return [r(p[0]), r(p[1]), r(p[2])];
}

// ── Files ────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
/** The local date of a moment: «2026-11-17». */
export function localDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const localTime = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

const FILE_RE = /^(\d{4}-\d{2}-\d{2})-(\d+)\.jsonl$/;

/** The next free number of the day in the folder. */
function nextNumber(dir: string, date: string): number {
  let top = 0;
  for (const name of fs.readdirSync(dir)) {
    const m = FILE_RE.exec(name);
    if (m && m[1] === date) top = Math.max(top, Number(m[2]));
  }
  return top + 1;
}

export interface ChronicleOptions {
  /** campaign/chronicle. Made when missing. */
  dir: string;
  scene: string;
  /** The scene's name for the session line; the id when absent. */
  title?: string;
  /** The GM's campaign-wide session number, written into every session line. */
  campaign?: number;
  /** Goes on with a session the server before recorded, from its next part and line number. */
  carry?: ChronicleCarry;
  clock(): number;
  log(line: string): void;
  /** A file is closed and the session goes on in the next one before a line would take it past this. Default 8 MiB. */
  maxFileBytes?: number;
  /** Files of one session; past them the chronicle stops and says so once. Default 64. */
  maxFiles?: number;
  /** A longer line is replaced by an `oversize` line. Default 64 KiB. */
  maxLineBytes?: number;
  /** `trouble` became another, after the first file was opened. */
  onTrouble?(t: ChronicleTrouble | null): void;
  /** How bursts are joined into one line (`HOLD` by default); false: every line is written as it comes. */
  hold?: false | Partial<ChronicleHold>;
}

/**
 * Bursts the chronicle joins (one evening gave 518 lines, 70 of them «28→27» of one
 * curse). A line of a burst waits; the next one of the same burst joins it, and it is written, as one line with `since`
 * and `steps`, before any line of another kind, when its wait runs out, or on close. So the file stays in order: numbers
 * and times only go up.
 * - `vitalsMs`: clicks ±1 on the same hit points or counters of one sheet by one actor, each within this of the last.
 * - `moveMs`: moves of one figurine by one actor, each within this of the last; a joined or single move that ends less
 *   than `moveMinM` from where it began, in the same place, is no line (a nudge within a square).
 * - `awayMs`: a disconnect waits this long; a connect of the same player meanwhile writes one `reconnect`.
 */
export interface ChronicleHold { vitalsMs: number; moveMs: number; awayMs: number; moveMinM: number }

export const HOLD: ChronicleHold = { vitalsMs: 5000, moveMs: 10_000, awayMs: 60_000, moveMinM: 0.3 };

/** Where a session stood when its server closed for another scene, or fell: enough for the next server to go on with it. */
export interface ChronicleCarry {
  session: string; file: string; part: number; n: number; scene: string;
  /** What the GM was told a moment before he changed the scene and may not have read (`goOn` of play-session.ts). */
  news?: string;
  /** Some of the session did not reach the record on a scene before: the journal keeps its lines (`lossy` of play-session.ts). */
  lossy?: true;
  /** The titles of the scenes the session was on (`others` of its status). */
  been?: string[];
}

/** Lines do not reach the disk, `why` in Russian. `stopped`: none is written any more; else each next line is tried. */
export interface ChronicleTrouble { stopped: boolean; why: string }

export interface Chronicle {
  /** The name of the first file of the session without its extension: «2026-11-17-1». '' when the folder could not be used. */
  readonly session: string;
  /** The file being written, or null once closed, full or broken. */
  file(): string | null;
  /** null: every line so far is in the file, or the lines are written again. */
  trouble(): ChronicleTrouble | null;
  /** Writes one line; never throws. `by`: the actor of the request; absent or null: the server. */
  append(body: ChronicleBody, by?: Actor | null): void;
  /** The places of the scene, from the GM page; they fill `place` of the lines written after. */
  setPlaces(list: readonly ChroniclePlace[]): void;
  /** «Двор, 3,1 м», or undefined while the places are not known. */
  place(p: Vec3): string | undefined;
  /** Where the session stands now, for the server of the next scene, to be closed right after; null when nothing is written. */
  carry(): ChronicleCarry | null;
  /** Writes every line still waiting to be joined (see `ChronicleHold`). */
  flush(): void;
  /** Writes what waits, then `end`, and closes the file; later appends are dropped. `fell`: no `end`, the session was cut. */
  close(fell?: boolean): void;
}

const DEFAULTS = { maxFileBytes: 8 * 1024 * 1024, maxFiles: 64, maxLineBytes: 64 * 1024 };
const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Opens the first file of a new session at once, so that the session's name is known from the start. */
export function openChronicle(o: ChronicleOptions): Chronicle {
  const maxFileBytes = o.maxFileBytes ?? DEFAULTS.maxFileBytes;
  const maxFiles = o.maxFiles ?? DEFAULTS.maxFiles;
  const maxLineBytes = o.maxLineBytes ?? DEFAULTS.maxLineBytes;
  let places: ChroniclePlace[] = [];
  let fd: number | null = null;
  let file: string | null = null;
  let bytes = 0;
  let part = o.carry?.part ?? 0;
  let n = o.carry?.n ?? 0;
  let session = o.carry?.session ?? '';
  /** The file before the first one this server writes: the last of the scene before. */
  let carried: string | null = o.carry?.file ?? null;
  /** Closed in order, or given up: nothing more is written. */
  let stopped = false;
  let trouble: ChronicleTrouble | null = null;
  /** The first file is not open yet: `file()` tells whoever opens it, not `onTrouble`. */
  let opening = true;
  /** A write that failed left the beginning of a line in the file. */
  let torn = false;

  const say = (line: string) => {
    try {
      o.log(line);
    } catch {
      // a log that fails cannot stop the table
    }
  };

  function writeAll(line: Buffer): void {
    // what a failed write left is closed as a line of its own, which the reader passes over
    const buf = torn ? Buffer.concat([Buffer.from('\n'), line]) : line;
    let off = 0;
    try {
      while (off < buf.length) off += fs.writeSync(fd!, buf, off, buf.length - off);
      torn = false;
    } finally {
      if (off > 0 && off < buf.length) torn = true;
      bytes += off;
    }
  }

  function setTrouble(next: ChronicleTrouble | null): void {
    if (trouble === next || (trouble && next && trouble.stopped === next.stopped)) return;
    trouble = next;
    if (opening) return;
    try {
      o.onTrouble?.(trouble);
    } catch (e) {
      say(`Летопись: сообщение о сбое не отправлено: ${textOf(e)}`);
    }
  }
  /** A full disk, a folder gone: the line is lost, the table plays on; told once until a write succeeds again. */
  function lost(e: unknown): void {
    if (trouble === null) say(`Летопись: строка не записана: ${textOf(e)}`);
    setTrouble({ stopped: false, why: reason(e, 'записи') });
  }

  function closeFile(): void {
    if (fd === null) return;
    try {
      fs.fsyncSync(fd);
    } catch {
      // a disk that cannot sync still keeps what the system has
    }
    try {
      fs.closeSync(fd);
    } catch {
      // already gone
    }
    fd = null;
  }

  /** The line numbered `num`; nothing is counted until it is written. The envelope comes first and wins. */
  function encode(body: ChronicleBody, by: Actor | null | undefined, at: number, num: number): Buffer {
    const head: Record<string, unknown> = { n: num, at, t: localTime(at), who: by ? by.role : 'server' };
    if (by?.role === 'player') head.player = by.name;
    let line = JSON.stringify(Object.assign({}, head, body, head)) + '\n';
    let buf = Buffer.from(line, 'utf8');
    if (buf.length > maxLineBytes) {
      line = JSON.stringify(Object.assign({}, head, { kind: 'oversize', of: body.kind, bytes: buf.length }, head)) + '\n';
      buf = Buffer.from(line, 'utf8');
    }
    return buf;
  }

  /** Opens the next file of the session and writes its `session` line; false when it may not or cannot. */
  function openNext(): boolean {
    const prev = file ?? carried;
    carried = null;
    closeFile();
    file = null;
    if (part >= maxFiles) {
      say(`Летопись: сессия ${session} заполнила все свои файлы (${maxFiles}), дальше она не пишется.`);
      stopped = true;
      setTrouble({ stopped: true, why: `запись заняла все ${maxFiles} отведённых ей файлов` });
      return false;
    }
    try {
      makeFolderSync(o.dir);
      const at = o.clock();
      const date = localDate(at);
      let num = nextNumber(o.dir, date);
      // another run may take the same number at the same moment: 'wx' never opens a file that exists
      for (;;) {
        const name = `${date}-${num}.jsonl`;
        try {
          fd = fs.openSync(path.join(o.dir, name), 'wx');
          file = path.join(o.dir, name);
          break;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
          num++;
        }
      }
      part++;
      bytes = 0;
      torn = false;
      const base = path.basename(file, '.jsonl');
      if (part === 1) session = base;
      const header: ChronicleBody = { kind: 'session', session, scene: o.scene, title: o.title || o.scene, part, started: new Date(at).toISOString() };
      if (o.campaign !== undefined) header.campaign = o.campaign;
      if (prev !== null) header.prev = path.basename(prev);
      if (o.carry && part === o.carry.part + 1) header.from = o.carry.scene;
      writeAll(encode(header, null, at, n + 1));
      n++;
      setTrouble(null);
      return true;
    } catch (e) {
      closeFile();
      file = null;
      say(`Летопись не открылась в ${o.dir}: ${textOf(e)}`);
      stopped = true;
      setTrouble({ stopped: true, why: reason(e, 'записи') });
      return false;
    }
  }

  /** Writes one line, in the next file when it would take this one past its cap; throws what the disk throws. */
  function put(body: ChronicleBody, by: Actor | null | undefined, when?: number): void {
    const at = when ?? o.clock();
    let buf = encode(body, by, at, n + 1);
    if (bytes + buf.length > maxFileBytes && bytes > 0) {
      // the next file's session line takes the next number, this line the one after it
      if (!openNext()) return;
      buf = encode(body, by, at, n + 1);
    }
    writeAll(buf);
    n++;
    setTrouble(null);
  }

  // ── Bursts ──
  const hold: ChronicleHold | null = o.hold === false ? null : { ...HOLD, ...(o.hold ?? {}) };
  /** A line waiting for the rest of its burst. `away`: a disconnect, written at the moment it is let go. */
  interface Held { body: ChronicleBody; by: Actor | null | undefined; first: number; last: number; steps: number; wait: number; away: boolean }
  const held = new Map<string, Held>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const whoKey = (by: Actor | null | undefined) => (!by ? 'server' : by.role === 'player' ? `player:${by.name}` : by.role);
  const JOINS = new Set(['hp', 'hpTemp', 'counter']);

  /** The burst a line belongs to, or null: a line of its own. */
  function burstOf(body: ChronicleBody, by: Actor | null | undefined): { key: string; wait: number; away: boolean } | null {
    if (!hold) return null;
    const who = whoKey(by);
    if (body.kind === 'vitals' && body.changes.every((c) => JOINS.has(c.field) && !(c.field === 'counter' && c.max))) {
      const ids = body.changes.map((c) => (c.field === 'counter' ? `c:${c.id}` : c.field)).join(',');
      return { key: `v|${who}|${body.char}|${body.token ?? ''}|${ids}`, wait: hold.vitalsMs, away: false };
    }
    if (body.kind === 'token:move') return { key: `m|${who}|${body.token}|${body.cause ?? ''}`, wait: hold.moveMs, away: false };
    if (body.kind === 'disconnect') return { key: `d|${who}`, wait: hold.awayMs, away: true };
    return null;
  }

  /** The burst's next line joined in: the first `from`, the last `to`. */
  function join(h: Held, body: ChronicleBody, at: number): void {
    const a = h.body;
    if (a.kind === 'vitals' && body.kind === 'vitals') {
      a.name = body.name;
      a.changes.forEach((c, i) => {
        const d = body.changes[i];
        // a burst's lines change the same fields in the same order (its key), each a number
        if ('to' in c && d && 'to' in d && typeof d.to === 'number') (c as { to: number }).to = d.to;
      });
    } else if (a.kind === 'token:move' && body.kind === 'token:move') {
      a.name = body.name;
      a.to = body.to;
      if (body.place !== undefined) a.place = body.place;
      else delete a.place;
    }
    h.last = at;
    h.steps++;
  }

  /** A line of a burst that changed nothing in the end is not written. */
  function empty(body: ChronicleBody): boolean {
    if (body.kind === 'vitals') return body.changes.every((c) => 'from' in c && 'to' in c && c.from === c.to);
    if (body.kind === 'token:move' && hold) {
      const d = Math.hypot(body.to[0] - body.from[0], body.to[1] - body.from[1], body.to[2] - body.from[2]);
      return d < hold.moveMinM && placeText(body.from, places) === body.place;
    }
    return false;
  }

  function release(key: string, h: Held): void {
    held.delete(key);
    if (h.away) {
      // still away: a disconnect, at the moment it is let go, saying when the link was lost
      put({ ...h.body, since: h.first } as ChronicleBody, h.by);
      return;
    }
    if (empty(h.body)) return;
    const body = h.steps > 1 ? ({ ...h.body, since: h.first, steps: h.steps } as ChronicleBody) : h.body;
    put(body, h.by, h.last);
  }

  /** Writes the waiting bursts whose last line came by `upTo`, oldest first, so that no later line goes before an earlier. */
  function releaseBursts(upTo: number): void {
    const due = [...held].filter(([, h]) => !h.away && h.last <= upTo).sort((x, y) => x[1].last - y[1].last);
    for (const [k, h] of due) release(k, h);
  }

  /** Lets go of what waited past its time: the bursts up to the newest of them that ran out, the disconnects. */
  function expire(now: number): void {
    let upTo = -Infinity;
    for (const h of held.values()) if (!h.away && now - h.last > h.wait) upTo = Math.max(upTo, h.last);
    if (upTo > -Infinity) releaseBursts(upTo);
    const gone = [...held].filter(([, h]) => h.away && now - h.first > h.wait);
    // a disconnect is written at this moment: every burst before it goes first
    if (gone.length > 0) releaseBursts(Infinity);
    for (const [k, h] of gone) release(k, h);
  }

  function releaseAll(): void {
    releaseBursts(Infinity);
    for (const [k, h] of [...held]) release(k, h);
  }

  function schedule(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (held.size === 0 || stopped) return;
    let due = Infinity;
    for (const h of held.values()) due = Math.min(due, (h.away ? h.first : h.last) + h.wait);
    timer = setTimeout(() => {
      timer = null;
      if (stopped || fd === null) return;
      try {
        expire(o.clock());
      } catch (e) {
        lost(e);
      }
      schedule();
    }, Math.max(20, due - o.clock() + 1));
    timer.unref?.();
  }

  /** One line through the bursts: joined, held, or written after what waited before it. */
  function take(body: ChronicleBody, by: Actor | null | undefined): void {
    const now = o.clock();
    expire(now);
    if (body.kind === 'connect' && hold) {
      const k = `d|${whoKey(by)}`;
      const away = held.get(k);
      if (away) {
        held.delete(k);
        releaseBursts(Infinity);
        put({ kind: 'reconnect', role: body.role, away: now - away.first }, by);
        return;
      }
    }
    const burst = burstOf(body, by);
    if (!burst) {
      releaseBursts(Infinity);
      put(body, by);
      return;
    }
    const was = held.get(burst.key);
    if (was && !burst.away) join(was, body, now);
    else {
      if (was) release(burst.key, was);
      held.set(burst.key, { body: structuredClone(body), by, first: now, last: now, steps: 1, wait: burst.wait, away: burst.away });
    }
  }

  openNext();
  opening = false;

  const chronicle: Chronicle = {
    get session() {
      return session;
    },
    file: () => file,
    trouble: () => trouble,
    append(body, by) {
      if (stopped || fd === null) return;
      try {
        take(body, by);
        schedule();
      } catch (e) {
        lost(e);
      }
    },
    setPlaces(list) {
      places = list.map((p) => ({ name: p.name, p: [p.p[0], p.p[1], p.p[2]], ...(p.box ? { box: { min: [...p.box.min] as Vec3, max: [...p.box.max] as Vec3 } } : {}) }));
    },
    place: (p) => placeText(p, places),
    flush() {
      if (stopped || fd === null) return;
      try {
        releaseAll();
      } catch (e) {
        lost(e);
      }
      schedule();
    },
    // what waits is written first; the `end` line close() writes next takes a number of its own: the next scene numbers on after it
    carry: () => {
      chronicle.flush();
      return file === null || session === '' ? null : { session, file, part, n: n + 1, scene: o.scene };
    },
    close(fell = false) {
      if (stopped) return;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (fd !== null) {
        try {
          releaseAll();
        } catch (e) {
          // the file keeps what it has
          lost(e);
        }
        try {
          if (!fell) put({ kind: 'end', session }, null);
        } catch {
          // the file keeps what it has
        }
      }
      stopped = true;
      closeFile();
      file = null;
    },
  };
  return chronicle;
}

// ── Reading ──────────────────────────────────────────────────────────────────

/**
 * The lines of a chronicle file. `torn`: the text did not end with a line break, so its last piece was cut by a crash
 * and is left out. `bad`: complete lines that are not a JSON object, left out too.
 */
export function readChronicle(text: string): { lines: ChronicleLine[]; torn: boolean; bad: number } {
  const parts = text.split('\n');
  const tail = parts.pop() ?? '';
  const torn = tail.length > 0;
  const lines: ChronicleLine[] = [];
  let bad = 0;
  for (const raw of parts) {
    if (raw.trim() === '') continue;
    try {
      const v: unknown = JSON.parse(raw);
      if (typeof v === 'object' && v !== null && !Array.isArray(v) && typeof (v as { kind?: unknown }).kind === 'string') lines.push(v as ChronicleLine);
      else bad++;
    } catch {
      bad++;
    }
  }
  return { lines, torn, bad };
}

export function readChronicleFile(file: string): { lines: ChronicleLine[]; torn: boolean; bad: number } {
  return readChronicle(fs.readFileSync(file, 'utf8'));
}
