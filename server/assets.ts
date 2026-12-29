// Pictures, models and sounds of the campaign. Uploads come over HTTP with a one-time ticket from the socket, files
// dropped into campaign/inbox/ are taken in by the poller, and everything is served at /media/<id>, where the id
// is the start of the content's hash. Files leave campaign/assets/ only when the GM asks for it (storage.ts).

import { createHash, randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { asString } from '../shared/checkers.ts';
import type { GlbVerdict, SchemaHooks } from '../shared/hooks.ts';
import { ASSET_RE, assetKind, isAssetId } from '../shared/ids.ts';
import type { Issue, IssueCode, Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import { SCHEMA } from '../shared/migrate.ts';
import type { AssetId, AssetKind, AssetMeta } from '../shared/model.ts';
import { mayUpload } from '../shared/permissions.ts';
import type { Switches } from '../shared/permissions.ts';
import type { Ack, FileProblem, Notice } from '../shared/protocol.ts';
import { completeImageContainer } from '../shared/portable-images.ts';
import { sniffImage, sniffKind, sniffSound } from '../shared/sniff.ts';
import { ORDER, printJson } from '../shared/stable-json.ts';
import { parseAssetIndex } from '../shared/validate.ts';
import type { Actor } from '../shared/view.ts';
import { absent, inPlace, makeFolder, readCapped, removeGuarded } from './store/atomic.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';
import { pollDir } from './store/poll.ts';

/** What one upload or ingest may be: bytes per kind, the longer side of a picture, triangles, draw calls and unpacked bytes of a model. */
export interface UploadCaps { image: number; model: number; sound: number; side: number; tris: number; draws: number; unpacked: number;
  /** A picture must be there to its end, and the pictures inside a model are counted: what strangers send. */
  strict?: boolean;
}

function capsOf(role: 'player' | 'gm' | 'inbox'): Readonly<UploadCaps> {
  return Object.freeze({
    image: LIMITS.upload[role].image,
    model: LIMITS.upload[role].model,
    sound: LIMITS.upload[role].sound,
    side: role === 'gm' ? LIMITS.mapSide : LIMITS.imageSide[role],
    tris: LIMITS.glbTris[role],
    draws: LIMITS.glbDraws[role],
    unpacked: LIMITS.glbUnpacked[role],
    ...(role === 'player' ? { strict: true } : {}),
  });
}

/** The caps of each kind of uploader, from LIMITS. */
export const UPLOAD_CAPS: Readonly<Record<'player' | 'gm' | 'inbox', Readonly<UploadCaps>>> = Object.freeze({
  player: capsOf('player'),
  gm: capsOf('gm'),
  inbox: capsOf('inbox'),
});

export interface Assets {
  /** A file of the campaign; one that is on disk but not known yet is adopted. */
  get(id: AssetId): AssetMeta | undefined;
  list(): AssetMeta[];
  ticket(a: Actor, kind: AssetKind, bytes: number, s: Switches): Ack<{ ticket: string; max: number }>;
  /** The players `out` names (by their keys) were shown out: what they were let send is sent no more, and what is coming stops. */
  withdraw(out: (owner: string) => boolean): void;
  /** Handles POST /upload and GET|HEAD /media/<id>; false when the path is not its own. `path` is decoded. */
  http(req: IncomingMessage, res: ServerResponse, path: string): boolean;
  /** Validate, hash and adopt a local file (inbox: moved; seed tool: copied). */
  ingest(file: string, o: { by: string; name: string; caps: UploadCaps; move: boolean }): Promise<Result<AssetMeta>>;
  /** Moves files out into the folder `to`; answers with those that are gone. One that is in use by another program stays. */
  drop(ids: AssetId[], to: string): Promise<AssetMeta[]>;
  /** One pass over campaign/inbox/; resolves when the files it reported are dealt with. */
  scanInbox(): Promise<void>;
  /** Resolves when the index is on disk: a stop that can wait calls it before close(), whose own write cannot wait for a file in use. */
  flush(): Promise<void>;
  close(): void;
}

/** Tests only. */
export interface AssetsProbe {
  /** An upload aborts after this long without data. Default 30 s. */
  idleMs?: number;
  /** An upload aborts after this long in all. Default 5 min. */
  totalMs?: number;
  /** Bytes campaign/assets/ may hold. Default LIMITS.assetsDirBytes. */
  dirCap?: number;
  /** Bytes one player may upload in a run. Default LIMITS.uploadQuota. */
  quota?: number;
  /** LIMITS.uploadQuotaAll when absent. */
  quotaAll?: number;
  /** Files of one player and of all of them in a run, and files of the campaign. Default from LIMITS. */
  files?: { each: number; all: number; campaign: number };
  /** An upload slower than SLOW_BYTES a second gives its place up once it ran this long. Default 20 s. */
  slowMs?: number;
  /** What an upload stopped half-way still sends is read this long after the answer. Default PART_MS. */
  partMs?: number;
  /** Called before each write to the part file of an upload; what it throws is taken as the error of the write. */
  fault?(step: 'write'): void;
}

type Ext = 'png' | 'jpg' | 'webp' | 'glb' | 'mp3' | 'ogg' | 'm4a';
type Index = { items: Record<AssetId, AssetMeta> };
type UploadCode = 'auth' | 'length' | 'too-big' | 'busy' | 'type' | 'dims' | 'model' | 'full' | 'gone' | 'io';

interface Ticket {
  /** Whose quota and name the upload carries: a name key, or 'gm'. */
  owner: string;
  role: 'gm' | 'player';
  kind: AssetKind;
  max: number;
  /** Valid while the clock is before this. */
  until: number;
}

/** What a file's bytes are, or why it is not taken: the HTTP answer of an upload and the issue of an ingest. */
type Inspected =
  | { ok: true; ext: Ext; kind: AssetKind; w?: number; h?: number; tris?: number }
  | { ok: false; status: 415 | 422; code: 'type' | 'dims' | 'model'; issue: IssueCode; msg: string };

const TICKET_MS = 60_000;
const OPEN_TICKETS = 2;
const IN_FLIGHT = 3;
/**
 * An upload refused before its body is read, or stopped while it comes: a connection closed at once is reset, and the
 * client loses the answer it has not read yet. So the rest of the body is read and thrown away for a while, this long and
 * this much of it at most, of so many uploads at a time.
 */
const PART_MS = 2_000;
const PART_BYTES = 4_000_000;
const PARTING = 4;
const IDLE_MS = 30_000;
const TOTAL_MS = 300_000;
/** An upload that keeps a place somebody waits for, and brings less than this a second after its first SLOW_MS, is ended. */
const SLOW_MS = 20_000;
const SLOW_BYTES = 4_000;
/** A file that was not there is not looked for again before this; every request for a random id would cost a stat. */
const MISS_MS = 5_000;
const MISSES_KEPT = 1_000;
/** 32 random bytes in base64url. */
const TICKET_RE = /^[A-Za-z0-9_-]{43}$/;
const TYPES: Record<Ext, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', glb: 'model/gltf-binary', mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4' };
/** A file is never sniffed into something that runs, nor shown inside another site. */
const MEDIA_HEADERS: OutgoingHttpHeaders = {
  'Cache-Control': 'public, max-age=31536000, immutable',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
};
/** Files the system puts into any folder it shows; they are nobody's upload. */
const SYSTEM_FILES = new Set(['desktop.ini', 'thumbs.db']);
const NO_TICKET = 'разрешения на загрузку нет или оно истекло';
const FILES_FULL = 'в кампании слишком много файлов: уберите ненужные в консоли, «Картинки»';
const NOT_TAKEN = 'это не картинка PNG, JPEG или WebP, не модель GLB и не звук MP3, Ogg или M4A';
/** What an upload was meant to be, and what came instead. */
const WANTED: Record<AssetKind, string> = { image: 'картинка PNG, JPEG или WebP', model: 'модель GLB', sound: 'звук MP3, Ogg или M4A' };
const CAME: Record<AssetKind, string> = { image: 'картинка', model: 'модель', sound: 'звук' };
/** The kind of a file by its first bytes. */
const extOf = (head: Uint8Array): Ext | null => sniffKind(head) ?? sniffSound(head);
const kindOf = (ext: Ext): AssetKind => assetKind(`.${ext}`);

const codeOf = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : '');

/** The code, not the message: Node's message spells the full local path. */
function reason(e: unknown): string {
  const code = codeOf(e);
  if (code === 'ENOSPC') return 'нет места на диске';
  if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') return 'файл занят другой программой';
  return code || (e instanceof Error ? e.message : String(e));
}

function refused<T>(code: IssueCode, msg: string): Result<T> {
  const issue: Issue = { path: '', code, msg, level: 'error' };
  return { ok: false, issues: [issue] };
}

/** Only the members AssetMeta names: a hand-edited index may carry more, and those stay in the file only. */
function publicMeta(m: AssetMeta): AssetMeta {
  const out: AssetMeta = { id: m.id, kind: m.kind, bytes: m.bytes, name: m.name, by: m.by, at: m.at };
  if (m.w !== undefined) out.w = m.w;
  if (m.h !== undefined) out.h = m.h;
  if (m.tris !== undefined) out.tris = m.tris;
  return out;
}

function metaOf(id: AssetId, bytes: number, name: string, by: string, at: number, facts: { kind: AssetKind; w?: number; h?: number; tris?: number }): AssetMeta {
  return publicMeta({ id, kind: facts.kind, bytes, name, by, at, w: facts.w, h: facts.h, tris: facts.tris });
}

const cleaned = (s: string) => asString(s, Number.MAX_SAFE_INTEGER, '', []) ?? '';

/**
 * A text the index parser reads back unchanged: cleaned as it cleans, then cut to `max` characters. A cut through
 * a surrogate pair drops its first half, which no file can hold.
 */
function fit(raw: string, max: number): string {
  let text = cleaned(raw);
  if (text.length <= max) return text;
  text = text.slice(0, max);
  const last = text.charCodeAt(text.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) text = text.slice(0, -1);
  return cleaned(text);
}

/** The name a file came with, without the folders a browser may put before it; the id when nothing is left. */
function originalName(raw: string, id: AssetId): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  return fit(base, LIMITS.assetName) || id;
}

/** X-Asset-Name is URI-encoded; a broken encoding names nothing. */
function headerName(v: string | string[] | undefined): string {
  if (typeof v !== 'string') return '';
  try {
    return decodeURIComponent(v);
  } catch {
    return '';
  }
}

function matchesTag(header: string | undefined, tag: string): boolean {
  if (header === undefined) return false;
  return header.split(',').some((part) => {
    const t = part.trim();
    return t === '*' || t.replace(/^W\//, '') === tag;
  });
}

/** One part of a file as `Range` asks for it; undefined: the whole of it (no range, several, or a file of another tag); null: past the end. */
function partOf(header: string | undefined, size: number, ifRange: string | string[] | undefined, tag: string): { start: number; end: number } | null | undefined {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (m === null || (m[1] === '' && m[2] === '') || (ifRange !== undefined && ifRange !== tag)) return undefined;
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2]));
  if (m[1] !== '' && m[2] !== '' && Number(m[2]) < start) return undefined;
  return start >= size || (m[1] === '' && Number(m[2]) === 0) ? null : { start, end };
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** The checks an upload and an ingest share. The model check is the hook alone. */
function inspect(bytes: Uint8Array, want: AssetKind | null, caps: UploadCaps, hooks: SchemaHooks): Inspected {
  const ext = extOf(bytes.subarray(0, 12));
  if (ext === null) return { ok: false, status: 415, code: 'type', issue: 'format', msg: NOT_TAKEN };
  const kind = kindOf(ext);
  if (want !== null && kind !== want) {
    return { ok: false, status: 415, code: 'type', issue: 'format', msg: `нужен файл: ${WANTED[want]}, а это ${CAME[kind]}` };
  }
  // what is inside a sound no one checks here: a page that cannot play it stays silent
  if (kind === 'sound') return { ok: true, ext, kind };
  if (kind === 'image') {
    const r = sniffImage(bytes, caps.side);
    if (!r.ok) return { ok: false, status: 422, code: 'dims', issue: r.issues[0].code, msg: r.issues[0].msg };
    // a page sends what it encoded itself; a header with nothing behind it is a picture nobody can see
    if (caps.strict && !completeImageContainer(bytes, r.value.ext)) {
      return { ok: false, status: 422, code: 'dims', issue: 'format', msg: 'картинка повреждена или обрезана' };
    }
    return { ok: true, ext, kind, w: r.value.w, h: r.value.h };
  }
  let verdict: GlbVerdict | null = null;
  try {
    verdict = hooks.glb(bytes, {
      bytes: caps.model, triangles: caps.tris, draws: caps.draws, unpacked: caps.unpacked, ...(caps.strict ? { images: LIMITS.glbImages, pixels: LIMITS.glbPixels } : {}),
    });
  } catch {
    // a hook must never throw; one that does has not judged the model
  }
  if (typeof verdict === 'object' && verdict !== null && verdict.ok === true) {
    return isCount(verdict.triangles) ? { ok: true, ext, kind, tris: verdict.triangles } : { ok: true, ext, kind };
  }
  const said = typeof verdict === 'object' && verdict !== null && verdict.ok === false ? verdict.msg : undefined;
  const msg = typeof said === 'string' && said !== '' ? said : 'модель не удалось проверить';
  // section 2.7 of the contract: a hook that threw, or answered no verdict, failed with an issue of its own
  return { ok: false, status: 422, code: 'model', issue: said === undefined ? 'hook' : 'format', msg };
}

const isFile = (file: string) => stat(file).then((s) => s.isFile(), () => false);

/** A new file in a folder that someone may have removed while the server runs. */
async function openNew(file: string): Promise<FileHandle> {
  try {
    return await open(file, 'wx');
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') throw e;
    await makeFolder(path.dirname(file));
    return open(file, 'wx');
  }
}

/** JSON answer of POST /upload. `close`: the body was not read, so the connection cannot carry another request. */
function reply(res: ServerResponse, status: number, body: object, close: boolean, after?: () => void, open = false): boolean {
  if (res.headersSent || res.writableEnded || res.destroyed) return false;
  const text = JSON.stringify(body);
  const headers: OutgoingHttpHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (close) headers.Connection = 'close';
  res.writeHead(status, headers);
  if (open) res.write(text);
  else res.end(text, after);
  return true;
}

/**
 * `unread`: a request whose body is not to be read on: cut short, or one too many of those `partWith` still reads. It is closed as soon as the answer is out: left alone, Node would read the rest only to throw it away.
 * Without it Node reads the rest, which a valid ticket bounds. Closing on bytes still coming resets the connection,
 * and a client that is still sending, as a browser is, loses the answer with it.
 */
function refuse(res: ServerResponse, status: number, code: UploadCode, msg: string, unread?: IncomingMessage): void {
  const close = unread === undefined ? undefined : () => unread.destroy();
  if (!reply(res, status, { ok: false, code, msg }, close !== undefined, close)) close?.();
}

function plain(res: ServerResponse, status: number, text: string, extra: OutgoingHttpHeaders = {}): void {
  if (res.headersSent || res.writableEnded || res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(text);
}

const notFound = (res: ServerResponse) => plain(res, 404, 'Not found');

export async function openAssets(
  o: {
    campaignDir: string;
    hooks: SchemaHooks;
    env: StoreEnv;
    onAdded(m: AssetMeta): void;
    onNotice(n: Notice): void;
    onProblem(file: string, p: FileProblem | null): void;
  },
  probe: AssetsProbe = {},
): Promise<Assets> {
  const { env, hooks } = o;
  const assetsDir = path.join(o.campaignDir, 'assets');
  const inboxDir = path.join(o.campaignDir, 'inbox');
  const uploadsDir = path.join(o.campaignDir, '.runtime', 'uploads');
  const idleMs = probe.idleMs ?? IDLE_MS;
  const totalMs = probe.totalMs ?? TOTAL_MS;
  const dirCap = probe.dirCap ?? LIMITS.assetsDirBytes;
  const quota = probe.quota ?? LIMITS.uploadQuota;
  const quotaAll = probe.quotaAll ?? LIMITS.uploadQuotaAll;
  const slowMs = probe.slowMs ?? SLOW_MS;
  const partMs = probe.partMs ?? PART_MS;
  const files = probe.files ?? { each: LIMITS.uploadFiles, all: LIMITS.uploadFilesAll, campaign: LIMITS.assetFiles };
  /** Files the index still has a line for: past it a start would find the index too big and lose the names in it. */
  const roomFor = (role: 'player' | 'gm') => known.size < files.campaign - (role === 'gm' ? 0 : Math.min(LIMITS.assetFilesGm, files.campaign / 5));
  /** Where the folder is full for the players; the rest is the GM's. */
  const playersCap = dirCap - Math.min(LIMITS.assetsDirGm, dirCap / 8);

  /** A listener that throws must not stop an upload or the inbox. */
  function tell(what: string, fn: () => void): void {
    try {
      fn();
    } catch (e) {
      env.log(`Сбой при рассылке (${what}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const now = () => Math.max(0, Math.floor(env.clock()));

  await Promise.all([assetsDir, inboxDir, uploadsDir].map((dir) => mkdir(dir, { recursive: true })));
  // parts of uploads an earlier run did not finish
  for (const name of await readdir(uploadsDir).catch(() => [])) {
    await rm(path.join(uploadsDir, name), { recursive: true, force: true }).catch(() => {});
  }

  /** The files of assets/ by name, without hashing them again: the name is the hash. Empty files are no asset. */
  async function listFolder(): Promise<Map<AssetId, Stats>> {
    const found = new Map<AssetId, Stats>();
    let names: string[];
    try {
      names = await readdir(assetsDir);
    } catch (e) {
      env.log(`Папка assets не читается: ${reason(e)}`);
      return found;
    }
    const ids = names.filter((name) => ASSET_RE.test(name));
    const stats = await Promise.all(ids.map((id) => stat(path.join(assetsDir, id)).catch(() => null)));
    ids.forEach((id, i) => {
      const st = stats[i];
      if (st && st.isFile() && st.size > 0) found.set(id, st);
    });
    return found;
  }

  /** What is known of a file found on disk without an entry: the index only adds the original name to it. */
  const adopted = (id: AssetId, st: Stats): AssetMeta => ({ id, kind: assetKind(id), bytes: st.size, name: id, by: 'tool', at: Math.max(0, Math.floor(st.mtimeMs)) });

  const listed = await listFolder();
  const { file: index } = await openOwned<Index>(
    {
      file: path.join(assetsDir, 'index.json'),
      maxBytes: LIMITS.fileBytes.assetIndex,
      collection: 'assets',
      id: 'index',
      backups: true,
      parse: parseAssetIndex,
      print: (value) => printJson({ v: SCHEMA.assets, ...value }, ORDER.assetIndex),
      empty: () => ({ items: {} }),
      minGapMs: 200,
    },
    env,
    (n) => tell('notice', () => o.onNotice(n)),
  );

  let closed = false;
  /** The index in memory, in its order; entries keep the keys a hand edit gave them. */
  const known = new Map<AssetId, AssetMeta>();
  let dirBytes = 0;
  {
    // the folder is the truth: entries of files that are gone are dropped, files without an entry get one
    let rebuilt = false;
    for (const [id, meta] of Object.entries(index.get().items)) {
      if (listed.has(id)) known.set(id, meta);
      else rebuilt = true;
    }
    for (const [id, st] of listed) {
      dirBytes += st.size;
      if (known.has(id)) continue;
      known.set(id, adopted(id, st));
      rebuilt = true;
    }
    if (rebuilt) save();
  }

  function save(): void {
    if (closed) return;
    void index.set({ ...index.get(), items: Object.fromEntries(known) });
  }

  /** Adds a file to the index and gives back its entry. An entry that is there already wins: the first name and uploader stay. */
  function record(meta: AssetMeta): AssetMeta {
    const had = known.get(meta.id);
    if (had) return had;
    known.set(meta.id, meta);
    misses.delete(meta.id);
    save();
    if (!closed) tell('asset:added', () => o.onAdded(publicMeta(meta)));
    return meta;
  }

  /** A file of the index that is gone from disk: the folder is the truth here too. */
  function forget(id: AssetId): void {
    const had = known.get(id);
    if (!had) return;
    known.delete(id);
    dirBytes = Math.max(0, dirBytes - had.bytes);
    save();
  }

  const misses = new Map<AssetId, number>();

  function missed(id: AssetId, at: number): void {
    misses.delete(id);
    misses.set(id, at + MISS_MS);
    if (misses.size <= MISSES_KEPT) return;
    // the oldest come first, and they run out first
    for (const [key, until] of misses) {
      if (until > at && misses.size <= MISSES_KEPT) break;
      misses.delete(key);
    }
  }

  function get(id: AssetId): AssetMeta | undefined {
    if (!isAssetId(id)) return undefined;
    const had = known.get(id);
    if (had) return publicMeta(had);
    const at = env.clock();
    const until = misses.get(id);
    if (until !== undefined && at < until) return undefined;
    let st: Stats | undefined;
    try {
      st = statSync(path.join(assetsDir, id), { throwIfNoEntry: false });
    } catch {
      st = undefined;
    }
    if (!st || !st.isFile() || st.size === 0) {
      missed(id, at);
      return undefined;
    }
    // copied in by the seed tool or by hand: served and referenced like any other file
    misses.delete(id);
    const meta = adopted(id, st);
    known.set(id, meta);
    dirBytes += st.size;
    save();
    return publicMeta(meta);
  }

  // ── Tickets ────────────────────────────────────────────────────────────────

  const tickets = new Map<string, Ticket>();
  /** Bytes each player name uploaded in this run. */
  const used = new Map<string, number>();
  /** And all the players together. */
  let usedAll = 0;
  /** The same in files. */
  const sent = new Map<string, number>();
  let sentAll = 0;

  function ticket(a: Actor, kind: AssetKind, bytes: number, s: Switches): Ack<{ ticket: string; max: number }> {
    const verdict = mayUpload(a, kind, s);
    if (!verdict.ok) return { ok: false, code: verdict.code };
    if (!Number.isSafeInteger(bytes) || bytes < 1) return { ok: false, code: 'bad-input', msg: 'размер файла: целое число байт от 1' };
    const role = a.role === 'gm' ? 'gm' : 'player';
    const owner = a.role === 'player' ? a.key : 'gm';
    let max: number = LIMITS.upload[role][kind];
    if (bytes > max) return { ok: false, code: 'limit', msg: `файл больше ${max} байт` };
    if (role === 'player') {
      const left = Math.min(quota - (used.get(owner) ?? 0), quotaAll - usedAll);
      if (bytes > left || (sent.get(owner) ?? 0) >= files.each || sentAll >= files.all) return { ok: false, code: 'limit', msg: 'объём загрузок на этот вечер исчерпан' };
      max = Math.min(max, left);
    }
    if (!roomFor(role)) return { ok: false, code: 'limit', msg: FILES_FULL };
    const at = env.clock();
    // a started upload spent its ticket but still counts until it ends, so a name cannot hold every slot
    let open = [...receiving.values()].filter((r) => r.owner === owner).length;
    for (const [key, t] of tickets) {
      if (t.until <= at) tickets.delete(key);
      else if (t.owner === owner) open++;
    }
    if (open >= OPEN_TICKETS) return { ok: false, code: 'rate' };
    const id = randomBytes(32).toString('base64url');
    tickets.set(id, { owner, role, kind, max, until: at + TICKET_MS });
    return { ok: true, ticket: id, max };
  }

  /** A ticket is spent the moment it is shown, whatever the upload then comes to. */
  function takeTicket(v: string | string[] | undefined): Ticket | null {
    if (typeof v !== 'string' || !TICKET_RE.test(v)) return null;
    const t = tickets.get(v);
    if (!t) return null;
    tickets.delete(v);
    return t.until > env.clock() ? t : null;
  }

  // ── Putting files in place ─────────────────────────────────────────────────

  const newPart = () => path.join(uploadsDir, `${randomBytes(12).toString('hex')}.part`);

  /** A file that comes once more is as new as one of today: what cleans the unused ones goes by its time (pictures.ts). */
  const sentAgain = (target: string) => utimes(target, new Date(env.clock()), new Date(env.clock())).catch(() => {});

  /** Moves checked bytes from a part file to their name. False when that file was there already: the part is dropped. */
  async function place(part: string, id: AssetId): Promise<boolean> {
    const target = path.join(assetsDir, id);
    if (await isFile(target)) {
      await sentAgain(target);
      await rm(part, { force: true });
      return false;
    }
    try {
      await rename(part, target);
      return true;
    } catch (e) {
      // the same bytes may have landed a moment ago, from another upload or the inbox
      if (!(await isFile(target))) throw e;
      await rm(part, { force: true });
      return false;
    }
  }

  async function placeBytes(bytes: Uint8Array, id: AssetId): Promise<boolean> {
    const target = path.join(assetsDir, id);
    if (await isFile(target)) {
      await sentAgain(target);
      return false;
    }
    const part = newPart();
    try {
      const handle = await openNew(part);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      return await place(part, id);
    } finally {
      await rm(part, { force: true }).catch(() => {});
    }
  }

  const folderGone = (): boolean => {
    try {
      inPlace(assetsDir);
      return false;
    } catch {
      return true;
    }
  };

  // ── POST /upload ───────────────────────────────────────────────────────────

  /** An upload in flight. `owner`: a player name key or 'gm'. */
  interface Receiving { owner: string; role: Ticket['role']; since: number; got: number; stop(status: number, code: UploadCode, msg: string): void }
  const receiving = new Map<IncomingMessage, Receiving>();

  /** The stopped uploads whose rest is still read. */
  const parting = new Set<IncomingMessage>();
  /** Answers an upload whose body is still coming, then closes its connection. `unread`: nobody reads that body, so it is read here. */
  function partWith(req: IncomingMessage, res: ServerResponse, status: number, code: UploadCode, msg: string, unread = false): void {
    if (closed || parting.size >= PARTING || req.readableEnded || req.destroyed) return refuse(res, status, code, msg, req);
    // whole by its length, but not ended: Node closes the connection with the end of the answer
    if (!reply(res, status, { ok: false, code, msg }, true, undefined, true)) return void req.destroy();
    parting.add(req);
    const over = (): void => {
      clearTimeout(late);
      if (parting.delete(req)) res.end(() => req.destroy());
    };
    const late = setTimeout(over, partMs);
    req.once('close', over);
    if (!unread) return;
    let spilt = 0;
    req.on('data', (chunk: Buffer) => {
      spilt += chunk.length;
      if (spilt > PART_BYTES) over();
    });
    req.once('end', over);
    req.on('error', over);
  }

  /** Ends the slowest upload of a player that crawls, so that two names sending by the byte cannot keep both places. */
  function freePlace(): boolean {
    const rate = (r: Receiving) => r.got / Math.max(1, performance.now() - r.since) * 1000;
    const slow = [...receiving].filter(([, r]) => r.owner !== 'gm' && performance.now() - r.since >= slowMs && rate(r) < SLOW_BYTES)
      .sort((a, b) => rate(a[1]) - rate(b[1]))[0];
    if (slow === undefined) return false;
    receiving.delete(slow[0]);
    slow[1].stop(408, 'io', 'файл шёл слишком медленно, а место понадобилось другому: попробуйте ещё раз');
    return true;
  }

  async function upload(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const t = takeTicket(req.headers['x-ticket']);
    if (!t) return partWith(req, res, 401, 'auth', NO_TICKET, true);
    const declared = req.headers['content-length'];
    const length = declared === undefined || req.headers['transfer-encoding'] !== undefined ? NaN : Number(declared);
    if (!Number.isSafeInteger(length) || length < 0) return partWith(req, res, 411, 'length', 'не указан размер файла', true);
    if (length > t.max) return partWith(req, res, 413, 'too-big', `файл больше ${t.max} байт`, true);
    // from here on the ticket bounds the body, so a refusal leaves the rest to Node and the client reads the answer
    // one upload per player name, and the last slot is the GM's alone
    const full = () => {
      const flying = [...receiving.values()].map((r) => r.owner);
      return flying.length >= IN_FLIGHT || (t.owner !== 'gm' && flying.filter((o) => o !== 'gm').length >= IN_FLIGHT - 1);
    };
    const own = t.owner !== 'gm' && [...receiving.values()].some((r) => r.owner === t.owner);
    if (own || (full() && !(freePlace() && !full()))) return refuse(res, 429, 'busy', 'сервер принимает другие файлы, попробуйте ещё раз');
    if (dirBytes + length > (t.role === 'gm' ? dirCap : playersCap)) return refuse(res, 507, 'full', 'на сервере кончилось место для файлов');
    const mine: Receiving = { owner: t.owner, role: t.role, since: performance.now(), got: 0, stop() {} };
    receiving.set(req, mine);
    try {
      await receive(req, res, t, length, mine);
    } finally {
      receiving.delete(req);
    }
  }

  async function receive(req: IncomingMessage, res: ServerResponse, t: Ticket, length: number, state: Receiving): Promise<void> {
    const part = newPart();
    const hash = createHash('sha256');
    let received = 0;
    let handle: FileHandle | null = null;
    let placed = false;
    let stopped = false;
    /** Past the loop over the body. `req.destroyed` cannot tell: the loop destroys the request when it ends, too. */
    let ended = false;
    /** Sent once the part file is dealt with, so that an answer always tells what is on disk. */
    let answer: (() => void) | null = null;
    /** What came after the upload was stopped. */
    let spilt = 0;
    /** Ends an upload while its body is still coming: its place is free at once, the part goes after it. */
    const stop = (status: number, code: UploadCode, msg: string) => {
      if (stopped) return;
      stopped = true;
      receiving.delete(req);
      partWith(req, res, status, code, msg);
    };
    state.stop = stop;
    const idle = setTimeout(() => stop(408, 'io', 'данные перестали приходить, загрузка прервана'), idleMs);
    const total = setTimeout(() => stop(408, 'io', 'загрузка шла слишком долго и прервана'), totalMs);
    idle.unref();
    total.unref();
    /** The page words the reason itself: the folder of the campaign is gone, or nothing better is known. */
    const unkept = () => {
      const [status, code] = folderGone() ? [503, 'gone'] as const : [500, 'io'] as const;
      return () => refuse(res, status, code, 'файл не удалось сохранить');
    };
    const failedWith = (e: unknown) => {
      env.log(`Загрузка файла не сохранена: ${reason(e)}`);
      return codeOf(e) === 'ENOSPC' ? () => refuse(res, 507, 'full', 'на сервере кончилось место для файлов') : unkept();
    };
    try {
      let failure: unknown = null;
      try {
        handle = await openNew(part);
      } catch (e) {
        failure = e;
      }
      // leaving this loop early would destroy the request, and with it the connection the answer has to go out on
      for await (const chunk of req as AsyncIterable<Buffer>) {
        if (stopped) {
          spilt += chunk.length;
          if (spilt > PART_BYTES) break;
          continue;
        }
        idle.refresh();
        received += chunk.length;
        state.got = received;
        // the parser ends a body at its declared length; this counter is the guard should it ever not
        if (received > length) {
          stop(413, 'too-big', `файл больше ${t.max} байт`);
          break;
        }
        // once the part file failed, the rest is read only so that the client gets to read the answer
        if (handle === null || failure !== null) continue;
        hash.update(chunk);
        try {
          probe.fault?.('write');
          await handle.write(chunk);
        } catch (e) {
          failure = e;
        }
      }
      ended = true;
      clearTimeout(idle);
      clearTimeout(total);
      // a stopped upload was answered when it stopped
      if (!stopped) {
        if (handle === null || failure !== null) {
          answer = failedWith(failure);
        } else if (received !== length) {
          answer = () => refuse(res, 400, 'length', 'файл пришёл не целиком', req);
        } else {
          await handle.sync();
          await handle.close();
          handle = null;
          answer = await adopt(hash.digest('hex'));
        }
      }
    } catch (e) {
      // stopped: answered already. Not ended: the loop threw, so the client left mid-body or the server is closing,
      // and nobody is there to answer. Otherwise the body was read to its end and a step after it failed (sync,
      // close, the move into assets/): the connection can carry the answer.
      if (!stopped && ended) answer = failedWith(e);
    } finally {
      clearTimeout(idle);
      clearTimeout(total);
      if (handle) await handle.close().catch(() => {});
      if (!placed) await rm(part, { force: true }).catch(() => {});
      answer?.();
    }

    /** The whole body is in the part file: check it, put it in place, and say what to answer. */
    async function adopt(digest: string): Promise<() => void> {
      const read = await readCapped(part, length);
      if (read.state !== 'ok' || read.tag !== digest) return unkept();
      const facts = inspect(read.bytes, t.kind, UPLOAD_CAPS[t.role], hooks);
      if (!facts.ok) return () => refuse(res, facts.status, facts.code, facts.msg);
      // shown out while the file was read and checked: answered already
      if (stopped) return () => {};
      const id = `${digest.slice(0, 20)}.${facts.ext}`;
      // it goes in place now: nothing stops it half-way
      state.stop = () => {};
      if (await place(part, id)) dirBytes += length;
      placed = true;
      const by = fit(t.owner, LIMITS.assetName) || t.role;
      const mine = metaOf(id, length, originalName(headerName(req.headers['x-asset-name']), id), by, now(), facts);
      record(mine);
      if (t.role === 'player') {
        used.set(t.owner, (used.get(t.owner) ?? 0) + length);
        usedAll += length;
        sent.set(t.owner, (sent.get(t.owner) ?? 0) + 1);
        sentAll++;
      }
      // the index entry may be another uploader's, with the GM's file name: the answer tells only what this upload
      // brought, the same whether or not the file was there
      return () => reply(res, 200, { ok: true, asset: mine }, false);
    }
  }

  // ── GET|HEAD /media/<id> ───────────────────────────────────────────────────

  async function serve(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
    if (!isAssetId(id) || !get(id)) return notFound(res);
    const tag = `"${id}"`;
    const headers: OutgoingHttpHeaders = { ...MEDIA_HEADERS, ETag: tag };
    if (matchesTag(req.headers['if-none-match'], tag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    let handle: FileHandle;
    try {
      handle = await open(path.join(assetsDir, id), 'r');
    } catch (e) {
      if (!absent(e)) throw e;
      try {
        inPlace(assetsDir);
      } catch {
        // the whole folder is away: the file comes back with it
        return notFound(res);
      }
      forget(id);
      return notFound(res);
    }
    let size: number;
    try {
      const st = await handle.stat();
      if (!st.isFile()) {
        await handle.close();
        return notFound(res);
      }
      size = st.size;
    } catch (e) {
      await handle.close().catch(() => {});
      throw e;
    }
    // a player of sound asks for a file in parts and jumps in it; some browsers play nothing without that
    const part = partOf(req.headers.range, size, req.headers['if-range'], tag);
    if (part === null) {
      await handle.close();
      return plain(res, 416, 'Range not satisfiable', { 'Content-Range': `bytes */${size}` });
    }
    const partial = part !== undefined;
    res.writeHead(partial ? 206 : 200, {
      ...headers, 'Content-Type': TYPES[path.extname(id).slice(1) as Ext], 'Accept-Ranges': 'bytes',
      'Content-Length': partial ? part.end - part.start + 1 : size, ...(partial ? { 'Content-Range': `bytes ${part.start}-${part.end}/${size}` } : {}),
    });
    if (req.method === 'HEAD') {
      await handle.close();
      res.end();
      return;
    }
    // a client that leaves in the middle of a file is no error of the server's
    await pipeline(handle.createReadStream(part ?? {}), res).catch(() => {});
  }

  function failed(res: ServerResponse, e: unknown): void {
    env.log(`Сбой при обработке запроса к файлам: ${reason(e)}`);
    plain(res, 500, 'Internal error', { Connection: 'close' });
  }

  function http(req: IncomingMessage, res: ServerResponse, p: string): boolean {
    if (p === '/upload') {
      if (req.method !== 'POST') plain(res, 405, 'Method not allowed', { Allow: 'POST', Connection: 'close' });
      else upload(req, res).catch((e: unknown) => failed(res, e));
      return true;
    }
    if (p.startsWith('/media/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') plain(res, 405, 'Method not allowed', { Allow: 'GET, HEAD', Connection: 'close' });
      else serve(req, res, p.slice('/media/'.length)).catch((e: unknown) => failed(res, e));
      return true;
    }
    return false;
  }

  // ── Local files: the inbox and the seed tool ───────────────────────────────

  async function ingest(file: string, opt: { by: string; name: string; caps: UploadCaps; move: boolean }): Promise<Result<AssetMeta>> {
    let size: number;
    let head = Buffer.alloc(12);
    try {
      const handle = await open(file, 'r');
      try {
        const st = await handle.stat();
        if (!st.isFile()) return refused('missing', 'это не файл');
        size = st.size;
        const { bytesRead } = await handle.read(head, 0, head.length, 0);
        head = head.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    } catch (e) {
      return refused('missing', absent(e) ? 'файла нет' : `файл не читается: ${reason(e)}`);
    }
    const ext = extOf(head);
    if (ext === null) return refused('format', NOT_TAKEN);
    const kind = kindOf(ext);
    const cap = opt.caps[kind];
    const tooBig = (bytes: number) => refused<AssetMeta>('size', `файл слишком большой: ${bytes} байт, ${CAME[kind]} может быть не больше ${cap}`);
    if (size > cap) return tooBig(size);
    const read = await readCapped(file, cap);
    if (read.state === 'missing') return refused('missing', 'файла нет');
    if (read.state === 'too-big') return tooBig(read.size);
    if (read.state === 'busy') return refused('missing', `файл не читается: ${read.error}`);
    const facts = inspect(read.bytes, null, opt.caps, hooks);
    if (!facts.ok) return refused(facts.issue, facts.msg);
    const id = `${read.tag.slice(0, 20)}.${facts.ext}`;
    if (dirBytes + read.bytes.length > dirCap && !(await isFile(path.join(assetsDir, id)))) {
      return refused('size', 'в папке файлов кампании кончилось место');
    }
    if (!known.has(id) && !roomFor('gm')) return refused('size', FILES_FULL);
    try {
      if (await placeBytes(read.bytes, id)) dirBytes += read.bytes.length;
    } catch (e) {
      return refused('missing', `файл не удалось сохранить: ${reason(e)}`);
    }
    if (opt.move) {
      // only the bytes that were checked: a file saved over meanwhile stays for its own turn
      const gone = await removeGuarded(file, read.tag);
      if (gone.state !== 'removed') env.log(`Файл ${path.basename(file)} принят, но остался на месте: ${gone.state === 'busy' ? gone.error : 'его изменили'}`);
    }
    const by = fit(opt.by, LIMITS.assetName) || 'tool';
    const meta = record(metaOf(id, read.bytes.length, originalName(opt.name, id), by, now(), facts));
    return { ok: true, value: publicMeta(meta), warnings: [] };
  }

  /** Inbox files that have a problem now. */
  const troubled = new Set<string>();
  let inboxWork: Promise<void> = Promise.resolve();

  function settled(name: string): void {
    if (troubled.delete(name)) tell('problems', () => o.onProblem(`inbox/${name}`, null));
  }

  async function takeIn(name: string): Promise<void> {
    if (closed) return;
    const file = path.join(inboxDir, name);
    const rel = `inbox/${name}`;
    const shown = fit(name, LIMITS.assetName) || name;
    const r = await ingest(file, { by: 'inbox', name, caps: UPLOAD_CAPS.inbox, move: true });
    const left = await isFile(file);
    if (r.ok) {
      // its own move is no change for the poller to report
      if (!left) poller.wrote(name, null);
      settled(name);
      if (!closed) tell('notice', () => o.onNotice({ level: 'info', code: 'asset-added', text: `Принят файл ${shown}`, file: rel }));
      return;
    }
    // gone before it could be read: the poller reports that by itself
    if (!left || closed) return;
    troubled.add(name);
    const problem: FileProblem = {
      file: rel,
      kind: 'asset',
      level: 'error',
      issues: r.issues.slice(0, LIMITS.issuesPerFile),
      at: now(),
      entity: null,
      serving: 'nothing',
      pending: false,
      actions: [],
    };
    tell('problems', () => o.onProblem(rel, problem));
    tell('notice', () => o.onNotice({ level: 'warn', code: 'asset-rejected', text: `Файл ${shown} не принят: ${r.issues[0].msg}`, file: rel }));
  }

  const poller = pollDir(
    inboxDir,
    (name) => !name.startsWith('.') && !SYSTEM_FILES.has(name.toLowerCase()),
    (name, present) => {
      // one file at a time: a model may take tens of megabytes to check
      inboxWork = inboxWork
        .then(() => (present ? takeIn(name) : settled(name)))
        .catch((e: unknown) => env.log(`Сбой при приёме файла inbox/${name}: ${reason(e)}`));
    },
    { everyMs: env.pollMs, log: env.log },
  );

  return {
    get,
    list: () => Array.from(known.values(), publicMeta),
    ticket,
    withdraw(out) {
      for (const [id, t] of tickets) if (t.role === 'player' && out(t.owner)) tickets.delete(id);
      for (const r of receiving.values()) if (r.role === 'player' && out(r.owner)) r.stop(401, 'auth', NO_TICKET);
    },
    http,
    ingest,
    async drop(ids, to) {
      const gone: AssetMeta[] = [];
      await makeFolder(to);
      for (const id of ids) {
        const meta = get(id);
        if (!meta) continue;
        try {
          await rename(path.join(assetsDir, id), path.join(to, id));
        } catch (e) {
          env.log(`Файл assets/${id} не убран: ${reason(e)}`);
          continue;
        }
        forget(id);
        gone.push(meta);
      }
      return gone;
    },
    async scanInbox() {
      await poller.tick();
      await inboxWork;
    },
    flush: () => index.flush(),
    close() {
      if (closed) return;
      closed = true;
      poller.close();
      tickets.clear();
      for (const req of [...receiving.keys(), ...parting]) req.destroy();
      index.flushSync();
    },
  };
}
