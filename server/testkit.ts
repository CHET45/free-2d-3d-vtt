// Helpers for the server's tests: campaigns in a temporary folder, sample entities, a fake clock, a cast hook
// that plans casts the way the ability code will, a table server on a free port and socket clients for it.
// Values of the ability subsystem come from the fixture `cursed-strike`, never from typed literals.

import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { io as connectIo } from 'socket.io-client';
import type { Socket as ClientSocket } from 'socket.io-client';
import { normalizeLook } from '../shared/figure.ts';
import { PERMISSIVE_HOOKS } from '../shared/hooks.ts';
import type { CastInput, CastPlan, CastToken, SchemaHooks } from '../shared/hooks.ts';
import type { Issue } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import { SCHEMA } from '../shared/migrate.ts';
import { defaultCharacter, defaultSettings } from '../shared/model.ts';
import type { Ability, CampaignSettings, Character, Id, Token, Vec3 } from '../shared/model.ts';
import type { Ack, CastEvent, CastFigure, Requests, Snapshot, Traveller } from '../shared/protocol.ts';
import { ORDER, printCharacter, printJson, printSettings, printTable } from '../shared/stable-json.ts';
import { createTableServer } from './session.ts';
import type { Timers } from './rolls.ts';
import type { TableServer, TableServerProbe } from './session.ts';
import type { WallMap } from './walls.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES = path.join(HERE, 'fixtures');

// ── Folders ──────────────────────────────────────────────────────────────────

const made: string[] = [];

/** A fresh folder under the long form of the temporary folder: a short 8.3 path breaks file watching on Windows. */
export function scratch(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), `${prefix}-`));
  made.push(dir);
  return dir;
}

/** Removes every folder `scratch` made; for `after()`. */
export function removeScratch(): void {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

/** A copy of a fixture campaign in a scratch folder. */
export function copyFixture(name: string): string {
  const dir = path.join(scratch(`fixture-${name}`), 'campaign');
  fs.cpSync(path.join(FIXTURES, name), dir, { recursive: true });
  return dir;
}

// ── Sample entities ──────────────────────────────────────────────────────────

const SAMPLE = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'good', 'abilities', 'cursed-strike.json'), 'utf8')) as Ability;

/** The default campaign with creating opened to players: the suites that test what a player may create start here. */
export function creatingCampaign(): CampaignSettings {
  const c = defaultSettings();
  return { ...c, policy: { ...c.policy, playerCreate: true } };
}

/** A character as a file with these members would load. */
export function makeChar(id: Id, o: Partial<Character> = {}): Character {
  const kind = o.kind ?? 'npc';
  // the private parts of a new sheet belong to its owner, as defaultCharacter makes them
  return { ...defaultCharacter(id, kind, `Персонаж ${id}`, o.owner ?? null, normalizeLook({})), ...o, id };
}

export function makeToken(id: Id, char: Id, o: Partial<Token> = {}): Token {
  return { id, char, p: [0, 0, 0], ry: 0, hidden: false, label: null, vitals: null, ...o };
}

/** An ability whose target and fx are those of `cursed-strike`, each time a copy of its own. */
export function makeAbility(id: Id, o: Partial<Ability> = {}): Ability {
  return {
    id,
    name: `Способность ${id}`,
    icon: { glyph: '✦', color: '#7a5cff' },
    description: 'для игроков',
    source: null,
    gmNotes: '',
    cost: 'действие',
    range: 5,
    target: structuredClone(SAMPLE.target),
    fx: structuredClone(SAMPLE.fx),
    status: 'draft',
    remarks: [],
    ...o,
  };
}

/** A copy of the fx of `cursed-strike`, for a cast that plays another version. */
export function sampleFx(): Ability['fx'] {
  return structuredClone(SAMPLE.fx);
}

/** Writes the files of a campaign the way the server writes them; `files` are written as given. */
export function writeCampaign(dir: string, o: {
  settings?: CampaignSettings;
  chars?: Character[];
  abilities?: Ability[];
  table?: { scene: string; tokens: Token[] };
  files?: Record<string, string | Uint8Array>;
}): void {
  const put = (rel: string, data: string | Uint8Array) => {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  };
  if (o.settings) put('settings.json', printSettings(o.settings));
  for (const c of o.chars ?? []) put(`characters/${c.id}.json`, printCharacter(c));
  for (const a of o.abilities ?? []) put(`abilities/${a.id}.json`, printJson({ v: SCHEMA.abilities, ...a }, ORDER.ability));
  if (o.table) put(`tables/${o.table.scene}.json`, printTable(o.table));
  for (const [rel, data] of Object.entries(o.files ?? {})) put(rel, data);
}

/** A PNG whole by its chunks (the pixels are nothing a browser could draw); `tail` makes two pictures of one size differ. */
export function pngBytes(w: number, h: number, tail = ''): Buffer {
  const be32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const chunk = (type: string, body: Buffer) => {
    const named = Buffer.concat([Buffer.from(type, 'latin1'), body]);
    return Buffer.concat([be32(body.length), named, be32(crc32(named))]);
  };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Buffer.concat([be32(w), be32(h), Buffer.from([8, 6, 0, 0, 0])])),
    ...(tail === '' ? [] : [chunk('tEXt', Buffer.from(tail))]),
    chunk('IDAT', Buffer.from([1])),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── Clock ────────────────────────────────────────────────────────────────────

export interface FakeClock {
  now(): number;
  advance(ms: number): void;
}

export function fakeClock(start = Date.UTC(2026, 10, 13, 18, 0, 0)): FakeClock {
  let t = start;
  return {
    now: () => t,
    advance(ms) {
      t += ms;
    },
  };
}

// ── Timers fired by hand ─────────────────────────────────────────────────────

export interface ManualTimers extends Timers {
  /** The delays of the timers still pending, in the order set. */
  pending(): Array<{ ms: number }>;
  /** Fires every timer still pending. */
  fire(): void;
}

export function manualTimers(): ManualTimers {
  let list: Array<{ fn: () => void; ms: number; live: boolean }> = [];
  return {
    set(fn, ms) {
      const h = { fn, ms, live: true };
      list.push(h);
      return h;
    },
    clear(h) {
      (h as { live: boolean }).live = false;
    },
    pending: () => list.filter((h) => h.live).map((h) => ({ ms: h.ms })),
    fire() {
      const due = list.filter((h) => h.live);
      list = [];
      for (const h of due) {
        h.live = false;
        h.fn();
      }
    },
  };
}

// ── A cast hook for tests ────────────────────────────────────────────────────

function vec(v: unknown): Vec3 | null {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [v[0], v[1], v[2]] : null;
}

const figure = (t: CastToken): CastFigure => ({ token: t.id, p: [t.p[0], t.p[1], t.p[2]], ry: t.ry, h: t.h, r: t.r });

/**
 * Plans a cast the way the ability code does, in short: the picked figurine for kind token, the listed area
 * figurines split into public and hidden, a facing towards the aimed point, a move to `aim.dest` when the
 * ability relocates, nothing committed for the GM's dry preview, audience 'gm' when the caster or the picked
 * figurine is hidden. Every cast lasts one second.
 */
export function fakeCast(input: CastInput, path: string, out: Issue[]): CastPlan | null {
  const { ability, request, gm } = input;
  const aim = request.aim as unknown as Record<string, unknown>;
  const caster = input.token(request.caster);
  if (!caster) {
    out.push({ path, code: 'target', msg: 'the caster is not on the table', level: 'error' });
    return null;
  }
  let picked: CastToken | null = null;
  if (ability.target.kind === 'token') {
    picked = typeof aim.token === 'string' ? input.token(aim.token) : null;
    if (!picked || (picked.hidden && !gm)) {
      out.push({ path: `${path}/token`, code: 'target', msg: 'no such figurine', level: 'error' });
      return null;
    }
  }
  const point: Vec3 = picked ? [...picked.p] : vec(aim.point) ?? [...caster.p];
  const shown: CastToken[] = [];
  const hidden: CastToken[] = [];
  const listed = Array.isArray(aim.targets) ? aim.targets : [];
  for (const id of new Set(listed)) {
    if (typeof id !== 'string' || id === caster.id || id === picked?.id) continue;
    const t = input.token(id);
    if (!t || (t.hidden && !gm)) continue;
    (t.hidden ? hidden : shown).push(t);
  }
  const dx = point[0] - caster.p[0];
  const dz = point[2] - caster.p[2];
  const face = Math.hypot(dx, dz) > 0.05 ? Math.atan2(dx, dz) : null;
  const dest = vec(aim.dest);
  const move = ability.target.relocate === 'caster' && dest ? { from: [...caster.p] as Vec3, to: dest } : null;
  const committed = !(gm && request.dry === true);
  const audience = caster.hidden || picked?.hidden ? 'gm' : 'all';
  const targets = [...(picked && !picked.hidden ? [figure(picked)] : []), ...shown.slice(0, LIMITS.castTargets).map(figure)];
  const event: CastEvent = {
    id: input.id,
    at: input.now + LIMITS.castLeadMs,
    dur: 1,
    seed: input.seed,
    by: input.by,
    name: ability.name,
    icon: { glyph: ability.icon.glyph, color: ability.icon.color },
    kind: ability.target.kind,
    area: ability.target.area ?? null,
    caster: figure(caster),
    targets,
    picked: picked !== null && !picked.hidden,
    point,
    face,
    move,
    committed,
    fx: structuredClone(ability.fx),
    gm: { ability: ability.id, audience, over: null, hidden: hidden.slice(0, LIMITS.castTargets).map(figure) },
  };
  const commit = committed && (move !== null || face !== null) ? { token: caster.id, p: move ? move.to : null, ry: face } : null;
  return { event, audience, commit };
}

/** The permissive hooks with the cast hook above: what the server's tests run with. */
export function testHooks(o: Partial<SchemaHooks> = {}): SchemaHooks {
  return { ...PERMISSIVE_HOOKS, cast: fakeCast, ...o };
}

// ── A table server on a free port ────────────────────────────────────────────

export const GM_KEY = 'test-gm-key';
export const GM_COOKIE = `gmkey=${GM_KEY}`;

export interface TestTable {
  table: TableServer;
  url: string;
  log: string[];
  close(): Promise<void>;
}

export async function startTable(o: {
  /** Explicitly begin recording before clients join, for chronicle fixtures. Production always starts paused. */
  recording?: boolean;
  campaignDir: string;
  stateDir?: string;
  scene?: string;
  hooks?: SchemaHooks;
  clock?: () => number;
  pollMs?: number;
  probe?: TableServerProbe;
  timers?: Timers;
  /** As createTableServer's: false for none. */
  chronicle?: false;
  sightBuild?: () => Promise<string | null>;
  sightBuildEvery?: number;
  frameCheck?: () => Promise<string | null>;
  publicOrigin?: string;
  proxies?: import('./table-types.ts').TableOptions['proxies'];
  /** The walls and the size of a 2D map. */
  map?: WallMap;
  sceneKind?: '2d' | '3d';
  party?: Traveller[];
  /** The recording the scene before handed over. */
  carry?: import('./table-types.ts').TableOptions['carry'];
  entrance?: import('./table-types.ts').TableOptions['entrance'];
  /** Answers a request before the table does; true when it was its own. */
  route?(req: http.IncomingMessage, res: http.ServerResponse, path: string): boolean;
  /** The port of a table that was closed, to come back at its address. */
  port?: number;
  onLang?: import('./table-types.ts').TableOptions['onLang'];
}): Promise<TestTable> {
  const log: string[] = [];
  let table: TableServer | null = null;
  const server = http.createServer((req, res) => {
    let p = '/';
    try {
      p = decodeURIComponent(new URL(req.url ?? '/', 'http://local').pathname);
    } catch {
      // an undecodable path is nobody's
    }
    if (o.route?.(req, res, p) || table?.http(req, res, p)) return;
    res.writeHead(404);
    res.end();
  });
  table = await createTableServer({
    server,
    scene: o.scene ?? 'example',
    campaignDir: o.campaignDir,
    stateDir: o.stateDir ?? path.join(path.dirname(o.campaignDir), 'state'),
    hooks: o.hooks ?? testHooks(),
    isGmCookie: (h) => typeof h === 'string' && h.split(';').some((part) => part.trim() === GM_COOKIE),
    clock: o.clock,
    pollMs: o.pollMs ?? 0,
    log: (line) => log.push(line),
    onLang: o.onLang,
    probe: { closeMs: WAIT_MS, gapMs: 0, ...o.probe },
    timers: o.timers,
    chronicle: o.chronicle,
    sightBuild: o.sightBuild,
    sightBuildEvery: o.sightBuildEvery,
    frameCheck: o.frameCheck,
    publicOrigin: o.publicOrigin,
    proxies: o.proxies,
    map: o.map,
    sceneKind: o.sceneKind,
    party: o.party,
    carry: o.carry,
    entrance: o.entrance,
  });
  if (o.recording) {
    const started = await table.playSession.control({ role: 'gm' }, { action: 'start', rev: table.playSession.status().rev });
    if (!started.ok) throw new Error(`fixture recording: ${JSON.stringify(started)}`);
  }
  await new Promise<void>((resolve) => server.listen(o.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const opened = table;
  return {
    table: opened,
    url: `http://127.0.0.1:${port}`,
    log,
    close: () => opened.close(),
  };
}

// ── Socket clients ───────────────────────────────────────────────────────────

export interface TestClient {
  readonly socket: ClientSocket;
  /** Everything received, in order. */
  readonly events: Array<{ event: string; args: unknown[] }>;
  readonly snapshot: Snapshot;
  /** The arguments of the next `event` received after the call. */
  next(event: string, ms?: number): Promise<unknown[]>;
  /** The arguments of every `event` received so far. */
  all(event: string): unknown[][];
  request<E extends keyof Requests>(event: E, req: unknown, ms?: number): Promise<Ack<Requests[E]['res']>>;
  emit(event: string, ...args: unknown[]): void;
  /** A round trip: whatever the server sent this client before has arrived when it resolves. */
  sync(): Promise<void>;
  /** Resolves with the reason once the server has dropped the connection. */
  dropped(): Promise<string>;
  close(): void;
}

export type ClientAuth = { role?: string; name?: unknown; key?: unknown; device?: unknown; tv?: unknown; protocol?: number };

function openSocket(url: string, auth: ClientAuth, o: { cookie?: string; origin?: string; from?: string }): ClientSocket {
  const extraHeaders: Record<string, string> = {};
  if (o.cookie) extraHeaders.cookie = o.cookie;
  if (o.origin) extraHeaders.origin = o.origin;
  if (o.from) extraHeaders['x-forwarded-for'] = o.from;
  const socket=connectIo(url, { transports: ['websocket'], auth, forceNew: true, reconnection: false, extraHeaders });
  let epoch:string|undefined;
  socket.on('snapshot',(snapshot:Snapshot)=>{epoch=snapshot.worldEpoch;});
  const emit=socket.emit.bind(socket) as (event:string,...args:unknown[])=>ClientSocket;
  socket.emit=((event:string,...args:unknown[])=>{
    const first=args[0];
    if(epoch!==undefined&&typeof first==='object'&&first!==null&&!Array.isArray(first)&&!Object.hasOwn(first,'worldEpoch')) args[0]={...first,worldEpoch:epoch};
    return emit(event,...args);
  }) as ClientSocket['emit'];
  return socket;
}

/** How long a test waits for what must come. Only a failure takes this long, so a busy computer is given time. */
export const WAIT_MS = 15_000;

/**
 * Connects and resolves once the snapshot is there; rejects with the server's reason when it refuses. `deaf`: what the
 * server asks to be answered stays unanswered, as by an old page or a link that is dead already. `from`: the visitor's
 * address, as a proxy of this computer tells it.
 */
export function connectClient(url: string, auth: ClientAuth, o: { cookie?: string; origin?: string; from?: string; ms?: number; deaf?: true } = {}): Promise<TestClient> {
  const socket = openSocket(url, auth, o);
  const events: Array<{ event: string; args: unknown[] }> = [];
  const waiters: Array<{ event: string; resolve(args: unknown[]): void }> = [];
  let reason: string | null = null;
  const reasonWaiters: Array<(r: string) => void> = [];
  socket.onAny((event: string, ...sent: unknown[]) => {
    const args = sent.filter((x) => typeof x !== 'function');
    if (o.deaf !== true) for (const answer of sent) if (typeof answer === 'function') answer();
    events.push({ event, args });
    for (let i = 0; i < waiters.length; i++) {
      if (waiters[i].event !== event) continue;
      waiters.splice(i, 1)[0].resolve(args);
      i--;
    }
  });
  socket.on('disconnect', (r) => {
    reason = r;
    for (const fn of reasonWaiters.splice(0)) fn(r);
  });
  const next = (event: string, ms = WAIT_MS) =>
    new Promise<unknown[]>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no "${event}" within ${ms} ms`)), ms);
      waiters.push({ event, resolve: (args) => {
        clearTimeout(timer);
        resolve(args);
      } });
    });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('no snapshot'));
    }, o.ms ?? WAIT_MS);
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      socket.close();
      reject(err);
    });
    socket.once('snapshot', (snapshot: Snapshot) => {
      clearTimeout(timer);
      resolve({
        socket,
        events,
        snapshot,
        next,
        all: (event) => events.filter((e) => e.event === event).map((e) => e.args),
        request: <E extends keyof Requests>(event: E, req: unknown, ms = WAIT_MS) =>
          new Promise<Ack<Requests[E]['res']>>((ok, fail) => {
            socket.timeout(ms).emit(event, req, (err: unknown, res: Ack<Requests[E]['res']>) => (err ? fail(err) : ok(res)));
          }),
        emit: (event, ...args) => {
          socket.emit(event, ...args);
        },
        async sync() {
          await socket.timeout(3_000).emitWithAck('time');
        },
        dropped: () => (reason !== null ? Promise.resolve(reason) : new Promise((r) => reasonWaiters.push(r))),
        close: () => {
          socket.close();
        },
      });
    });
  });
}

/** The reason the server gives when it refuses a connection. */
export async function refusal(url: string, auth: ClientAuth, o: { cookie?: string; origin?: string; from?: string } = {}): Promise<string> {
  try {
    const client = await connectClient(url, auth, o);
    client.close();
    return 'accepted';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
