// The table's side of Socket.IO, put together: `openTable` opens the parts (the world, the walls, the fog, the journal,
// the pictures) and joins them. Who joins as whom is in identity.ts, how fast a page may ask in gate.ts, the one path every
// request takes in requests.ts, what each request does in handlers/. Here stay the order in which a change reaches the
// parts (`deliver`), what a page gets when it comes and goes, and the closing.

import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Server } from 'socket.io';
import { nameKey, newId } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Character, Id, Token, Vec3 } from '../shared/model.ts';
import type { FileProblem, Notice, PlayersLink } from '../shared/protocol.ts';
import { printCharacter } from '../shared/stable-json.ts';
import { createReaders } from '../shared/validate.ts';
import { isTv, knowsChar, nameFor, tokenHidden } from '../shared/view.ts';
import { mayMoveToken } from '../shared/permissions.ts';
import type { Actor } from '../shared/view.ts';
import { openAssets } from './assets.ts';
import { createLiveCasts } from './casts.ts';
import { maskLines, snapshotLine, thingsLines, tokenName } from './chronicle-diff.ts';
import { tableClock } from './clock.ts';
import { cutText, openDoing } from './doing.ts';
import { createDrags } from './drags.ts';
import { openEncounters } from './encounters.ts';
import { createFanout } from './fanout.ts';
import type { Fanout } from './fanout.ts';
import { createFlights } from './flights.ts';
import { createCrossings } from './fog-crossed.ts';
import type { FogFile } from './fog-store.ts';
import { openFog } from './fog.ts';
import { createFollow } from './follow.ts';
import { hush, shutDoor } from './door-gate.ts';
import { capFrames, frameSelfCheck } from './frames.ts';
import { createGate } from './gate.ts';
import { metaOf } from './handlers/campaign.ts';
import { createFinish } from './handlers/context.ts';
import type { TableDeps } from './handlers/context.ts';
import { createHandlers } from './handlers/index.ts';
import { createHelper } from './helper.ts';
import { createIdentity } from './identity.ts';
import { finishBack } from './gift-back.ts';
import { createJournal } from './journal.ts';
import type { JournalKept } from './journal.ts';
import { openJournalStore } from './journal-store.ts';
import { openLayouts } from './layouts.ts';
import { openLibrary } from './library.ts';
import { putHalfBack } from './half-done.ts';
import { fitWorld } from './map-fit.ts';
import { openNameBinds } from './name-binds.ts';
import { atDoor } from './name-door.ts';
import { emptyTouched, initiativeRolled, tokenMove } from './ops.ts';
import type { OpEnv, Touched } from './ops.ts';
import { openParty, partyOf, readParty } from './party.ts';
import { openPlaySessions } from './play-session.ts';
import type { PlaySessions } from './play-session.ts';
import { openPlayerKeys, passOf } from './player-keys.ts';
import { addressOf, atHome } from './rate.ts';
import { createRecorder } from './recorder.ts';
import { openRelay } from './relay.ts';
import { hangUp, linksOf, watchReplies } from './replies.ts';
import { reportLines } from './report.ts';
import { createRequests } from './requests.ts';
import { createRollAsks } from './roll-asks.ts';
import { createCastSaves } from './cast-saves.ts';
import { createRolls, REAL_TIMERS } from './rolls.ts';
import { openSight } from './sight.ts';
import { openSketch } from './sketch.ts';
import { createTvDoor } from './tv-door.ts';
import { createSnapshots } from './snapshot.ts';
import { openShown } from './shown.ts';
import { openSound } from './sound.ts';
import { giveUp, GONE, holdRoot, onAway, onReturn, overwrittenText, unwrittenText } from './store/atomic.ts';
import { openBackups } from './store/backups.ts';
import type { StoreEnv } from './store/collection.ts';
import { takeLock } from './store/lock.ts';
import type { TableIo, TableOptions, TableServer, TableSocket } from './table-types.ts';
import { createUndo } from './undo.ts';
import { openWalls } from './walls.ts';
import { openWorld } from './world.ts';
import type { World } from './world.ts';

export { gmOriginOk, playerOriginOk } from './identity.ts';
export { RATES, REQUEST_SPEC } from './request-spec.ts';
export type { RateClass } from './request-spec.ts';
export type { SocketData, TableIo, TableOptions, TableServer, TableServerProbe, TableSocket } from './table-types.ts';

/** A message to a page shorter than this goes as it is. */
const SQUEEZE_BYTES = 2048;
const CLOSE_MS = 3_000;
/** So long every GM's page that connects is told what became of the party; the pages of the old scene come and reload first. */
const PARTY_NEWS_MS = 60_000;
/** How long a file the table itself gave the campaign may take to be read anew (a busy computer) before its change is news again. */
const GIVEN_MS = 60_000;
/** Files that gave way to the table one after another are told of in one line, after so long without a new one: a file waits two seconds between its tries. */
const OVERWRITTEN_MS = 3_000;
/** The campaign folder is away this long before the GM hears of it: a drive that blinks is no news. */
const AWAY_MS = 10_000;
/** Looked at so often; a longer step of the clock is a computer that slept, not time without the folder. */
const AWAY_LOOK_MS = 500;
const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

function sizeOf(data: unknown): number {
  if (typeof data === 'string') return Buffer.byteLength(data);
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return data.byteLength;
  return 0;
}

async function emptyFolder(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(dir)) await rm(path.join(dir, name), { recursive: true, force: true });
}

/** Attaches Socket.IO, /upload and /media to an existing HTTP server. Used by server.mjs and by the tests. */
export async function createTableServer(o: TableOptions): Promise<TableServer> {
  // one server per campaign folder; the start that cannot take it throws before it touches a file
  let table: OpenTable | null = null;
  const folders = [o.campaignDir, o.stateDir];
  const lock = await takeLock(o.campaignDir, {
    scene: o.scene, port: o.port, host: o.host, run: o.run, waiting: o.log,
    lost(line) {
      // what the other server wrote stays; what this one still holds goes to backups beside it
      for (const dir of folders) giveUp(dir, true);
      o.log(line);
      table?.lost(line);
      o.lost?.();
    },
  }, o.probe?.lock);
  for (const dir of folders) giveUp(dir, false);
  holdRoot(o.campaignDir, true);
  const letGo = () => {
    holdRoot(o.campaignDir, false);
    lock.release();
  };
  try {
    table = await openTable(o, letGo);
    return table;
  } catch (e) {
    letGo();
    throw e;
  }
}

/** `lost`: the campaign folder is another server's: the GM is told, no request is taken any more, nothing is written over. */
type OpenTable = TableServer & { lost(text: string): void };

async function openTable(o: TableOptions, unlock: () => void): Promise<OpenTable> {
  const clock = o.clock ?? tableClock(undefined, undefined, () => setImmediate(() => notice({
    level: 'warn', code: 'internal', text: 'Часы компьютера перевели назад больше чем на час. Стол играет дальше, но время новых записей в журнале и резервных копий будет неверным, пока вы не перезапустите стол.',
  })));
  let worldEpoch = newId();
  let lane: Promise<unknown> = Promise.resolve();
  const queued = (fn: () => unknown | Promise<unknown>) => {
    const next = lane.then(fn);
    lane = next.catch((e: unknown) => o.log(`Сбой очереди стола: ${textOf(e)}`));
    return next;
  };
  const runtime = path.join(o.campaignDir, '.runtime');
  try {
    // what a run that ended in the middle of a write left behind
    await emptyFolder(path.join(runtime, 'tmp'));
    await emptyFolder(path.join(runtime, 'uploads'));
  } catch (e) {
    o.log(`Не удалось очистить ${path.relative(o.campaignDir, runtime) || runtime}: ${textOf(e)}`);
  }
  // before anything of the campaign is read; the copies stay for the next start when a file is held by another program
  await putHalfBack(o.campaignDir, path.join(runtime, 'tmp'), o.log).catch((e: unknown) => o.log(`Недописанное прошлым запуском не возвращено: ${textOf(e)}`));
  let revs = clock();
  const env: StoreEnv = {
    campaignDir: o.campaignDir,
    tmpDir: path.join(runtime, 'tmp'),
    backups: openBackups(path.join(o.campaignDir, 'backups'), clock),
    clock,
    nextRev: () => ++revs,
    log: o.log,
    pollMs: o.pollMs ?? 700,
    maxGapMs: o.probe?.gapMs,
    overwritten: (rel, kept) => overwritten(rel, kept),
  };
  const keys = await openPlayerKeys(env);
  const binds = await openNameBinds(env, (n) => notice(n));
  // the server-wide limit is the GM's; every connection reads at most the open cap until it is an authenticated GM;
  // without the transport hooks (server/frames.ts) everyone keeps the open cap
  const frameProblem = await (o.frameCheck ?? frameSelfCheck)();
  const io: TableIo = new Server(o.server, {
    serveClient: false, maxHttpBufferSize: frameProblem === null ? LIMITS.frameBytes.gm : LIMITS.frameBytes.whole, destroyUpgrade: false,
    // a long message (the snapshot, a layer of fog) goes squeezed; no dictionary is kept between messages, it would
    // hold memory for every link
    perMessageDeflate: { threshold: SQUEEZE_BYTES, serverNoContextTakeover: true, clientNoContextTakeover: true },
  });
  // after Socket.IO, which takes the place of the listeners there are and would keep its own long polls to itself
  const replies = watchReplies(o.server);
  const frameCaps = capFrames(io as unknown as Server, o.log, frameProblem);
  shutDoor(io);
  const sockets = () => io.of('/').sockets.values();
  const notice = (n: Notice) => {
    io.to('gm').emit('notice', n);
  };

  let world: World | null = null;
  let fanout: Fanout | null = null;
  let worldProblems: () => FileProblem[] = () => [];
  const assetProblems = new Map<string, FileProblem>();
  let relayProblems: () => FileProblem[] = () => [];
  let encounterProblems: () => FileProblem[] = () => [];
  let mapProblems: () => FileProblem[] = () => [];
  /** Has the files that wait for the disk written. */
  let writtenAgain = (): Promise<unknown> => Promise.resolve();
  let journalProblems: () => FileProblem[] = () => [];
  /** The campaign folder itself is gone, whether or not something waits to be written. */
  let folderGone: FileProblem | null = null;
  const problems = () => [...(folderGone ? [folderGone] : []), ...worldProblems(), ...mapProblems(), ...relayProblems(), ...keys.problems(), ...encounterProblems(), ...journalProblems(), ...assetProblems.values(), ...(play?.problems() ?? []), ...(o.sceneProblems?.() ?? [])].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  /** What the GM was told of the files that are not written; null while every one is. */
  let unwritten: Notice | null = null;
  /** That word has told already that the table is written again. */
  let toldBack = false;
  const unwrittenFile = (list = problems()) => list.find((p) => p.kind === 'busy' && p.pending);
  const emitProblems = () => {
    const list = problems();
    io.to('gm').emit('problems', list);
    // the list stands in a section that is closed most of the evening: the first file the disk refuses is said aloud
    const stuck = unwrittenFile(list);
    if (stuck && unwritten === null) {
      unwritten = { level: 'error', code: 'internal', text: unwrittenText(stuck.issues[0]?.msg ?? stuck.file) };
      notice(unwritten);
    } else if (!stuck && unwritten !== null) {
      unwritten = null;
      if (!toldBack) notice({ level: 'info', code: 'internal', text: 'Стол снова сохраняется: всё накопленное записано на диск.' });
      toldBack = false;
    }
  };
  let awayLook: ReturnType<typeof setInterval> | null = null;
  const lookNoMore = (): void => {
    if (awayLook) clearInterval(awayLook);
    awayLook = null;
  };
  onAway(o.campaignDir, () => {
    lookNoMore();
    let last = clock();
    let away = 0;
    awayLook = setInterval(() => {
      const now = clock();
      away += Math.min(Math.max(0, now - last), 4 * AWAY_LOOK_MS);
      last = now;
      if (away < AWAY_MS) return;
      lookNoMore();
      if (folderGone !== null) return;
      folderGone = { file: '', kind: 'busy', level: 'error', issues: [{ path: '', code: 'missing', msg: GONE, level: 'error' }], at: now, entity: null, serving: 'last-good', pending: true, actions: [] };
      emitProblems();
    }, AWAY_LOOK_MS);
    awayLook.unref();
  });
  onReturn(o.campaignDir, (_other, again) => {
    if (again) return;
    lookNoMore();
    if (folderGone === null) return;
    const was = folderGone;
    // «всё накопленное записано» is said once it is
    void writtenAgain().catch(() => {}).then(() => {
      if (folderGone !== was || awayLook !== null) return;
      folderGone = null;
      emitProblems();
    });
  });
  /** Files edited by hand that gave way to the table after its folder was away: told of together. */
  const gaveWay = new Map<string, string>();
  let tellGaveWay: ReturnType<typeof setTimeout> | null = null;
  const overwritten = (rel: string, kept: string): void => {
    gaveWay.set(rel, kept);
    if (tellGaveWay) clearTimeout(tellGaveWay);
    tellGaveWay = setTimeout(() => {
      const text = overwrittenText(gaveWay);
      gaveWay.clear();
      notice({ level: 'warn', code: 'internal', text });
    }, OVERWRITTEN_MS);
    tellGaveWay.unref();
  };
  onReturn(o.campaignDir, (other, again) => {
    // the second word of the same return: the rest of the copy has arrived
    if (!other || again) return;
    toldBack = unwritten !== null;
    notice({ level: 'warn', code: 'internal', text: 'Папка кампании снова на месте, но это другая копия, старее стола. Стол остаётся таким, какой он сейчас, и записывается в неё; прежние файлы лежат в backups. Ближайшие две минуты не правьте в ней файлы руками: стол запишет поверх. Картинки и звуки этого вечера могли в неё не попасть: проверьте их, а запись сессии поищите в прежней папке.' });
  });

  const fileProblem = (file: string, p: FileProblem | null) => {
    if (p) assetProblems.set(file, p);
    else assetProblems.delete(file);
    emitProblems();
  };
  const assets = await openAssets({
    campaignDir: o.campaignDir,
    hooks: o.hooks,
    env,
    onAdded: (m) => {
      io.to('gm').emit('asset:added', metaOf(m));
    },
    onNotice: notice,
    onProblem: fileProblem,
  });
  let heard = '';
  const sound = await openSound(env, ({ gm, others }) => {
    io.to('gm').emit('sound', gm);
    // a change of the list alone is none for them: that the GM prepares something is his
    const text = JSON.stringify(others);
    if (text !== heard) io.except('gm').emit('sound', others);
    heard = text;
  }, notice, o.timers, (asset) => assets.get(asset) !== undefined);
  heard = JSON.stringify(sound.heard());
  const helper = createHelper({ sockets, marked: () => sound.marks(), assets, tellGm: (marks) => void io.to('gm').emit('sound:marks', marks) });
  const shown = await openShown(env, (deck) => void io.to('gm').emit('deck', deck), notice);
  const encounters = await openEncounters(env, (e) => void io.to('gm').emit('encounter', e), notice);
  encounterProblems = () => encounters.problems();
  encounters.onProblems(emitProblems);
  let play: PlaySessions | null = null;
  // the journal and the requests for a roll outlast the server and a move to another scene
  const kept = await openJournalStore(env, notice);
  journalProblems = () => kept.problems();
  kept.onProblems(emitProblems);
  /** A figurine as an actor gets it: its character and what it is called on the table; null when he does not. */
  const figureFor = (a: Actor, id: Id): { char: Id; name: string } | null => {
    const t = w.token(id);
    return t === undefined || tokenHidden(w, a, t) ? null : { char: t.char, name: tokenName(t, (c) => w.char(c)) };
  };
  /** The name an actor knows a character by: a label, where he sees it only as figurines under one; null when he knows nothing of it. */
  const namedFor = (a: Actor, id: Id): string | null => {
    const c = w.char(id);
    return c !== undefined && knowsChar(w, a, id) ? nameFor(w, a, c) : null;
  };
  /**
   * The lines of the journal go to its file after the files of what they tell of: a server that fell in between leaves
   * an action without its line, never a line of what did not happen. The table hears every line at once, as before; only
   * the file waits, for the writes under way a moment after the line was made, and a stop of the server takes them all.
   */
  const lines = { late: null as JournalKept | null, made: 0, given: 0, waiting: false, settled: (): Promise<void> => Promise.resolve() };
  const linesNow = (): void => {
    if (lines.made > lines.given && lines.late !== null) kept.keepJournal(lines.late);
    lines.given = lines.made;
    lines.late = null;
  };
  const linesWait = (): void => {
    lines.waiting = true;
    // a moment later: the line may be made before the sheets it tells of are put
    setImmediate(() => {
      const mine = lines.late;
      const n = lines.made;
      void lines.settled().then(() => {
        lines.waiting = false;
        if (n > lines.given && mine !== null) {
          kept.keepJournal(mine);
          lines.given = n;
        }
        if (lines.made > lines.given) linesWait();
        else lines.late = null;
      });
    });
  };
  const linesLater = (k: JournalKept): void => {
    lines.late = k;
    lines.made++;
    if (!lines.waiting) linesWait();
  };
  const journal = createJournal({
    scene: o.scene, clock, sockets, log: o.log, knows: (a, id) => knowsChar(w, a, id), figure: (a, id) => figureFor(a, id)?.name ?? null, named: namedFor, shown, upNow: (on) => void io.to('gm').emit('picture:up', on), kept: { first: () => kept.journal(), keep: linesLater, written: () => (linesNow(), kept.written()) },
  });
  const { record, safely, placeOf } = createRecorder({ play: () => play, journal, log: o.log, probe: o.probe });
  /** Whether the actor knows of the floor a height is on. */
  let knowsFloor = (_a: Actor, _y: number): boolean => true;
  /** A spot a player asks for on a 2D map, at a height he may know of (server/walls.ts `settle`). */
  let settle = (_a: Actor, p: Vec3, _from?: Vec3): Vec3 => p;
  /** The time of day changed: a flat map may be dark at night. */
  let wallsMoved = (): void => {};
  const library = openLibrary({ dir: path.join(o.campaignDir, 'library'), tmpDir: env.tmpDir, backups: env.backups, log: o.log });
  const { relay, settings } = await openRelay({
    stateFile: path.join(o.stateDir, `${o.scene}.json`),
    io,
    getSettings: () => world!.settings,
    applySettings: (patch) => {
      const pausing = patch.paused === true && world!.settings.paused !== true;
      world!.setSettings({ ...world!.settings, ...patch });
      if (pausing) letGo();
      const t = { ...emptyTouched(), settings: true };
      // the night may be dark (`CampaignSettings.dark`)
      const judged = fog.update(t, clock());
      fanout!.sync(t);
      followFog(judged);
      // before the walls are read the table has no page yet
      wallsMoved();
      pushEyes();
    },
    env,
    // a watcher without a name has no eyes: a spot in the fog or past a wall is one more thing he is not told of
    knows: (a, p) => knowsFloor(a, p[1]) && !(a.role === 'spectator' && !isTv(a) && w.unseen(a, p)),
    settle: (a, p) => settle(a, p),
    chronicle: { append: record, place: (p) => play?.place(p) },
    dispatch: (fn) => { void queued(fn); },
  });
  relayProblems = () => relay.problems();
  relay.onProblems(emitProblems);
  // the actions an earlier run left half written are read before this one notes its own
  const doing = openDoing({ runtimeDir: path.join(o.campaignDir, '.runtime'), scene: o.scene, clock, log: o.log });
  const opened = await openWorld({
    doing,
    campaignDir: o.campaignDir, scene: o.scene, hooks: o.hooks, settings, assets: (id) => assets.get(id), clock, pollMs: o.pollMs, maxGapMs: o.probe?.gapMs, overwritten: (rel, kept) => overwritten(rel, kept), log: o.log,
    ...(o.sceneKind !== undefined ? { sceneKind: o.sceneKind } : {}),
  });
  const w = opened.world;
  lines.settled = () => w.settled();
  world = w;
  worldProblems = () => opened.problems();
  writtenAgain = () => opened.stuck();
  const sight = await openSight({
    file: path.join(o.campaignDir, 'sight', `${o.scene}.bin`), tmpDir: env.tmpDir, log: o.log, objects: () => w.objects(),
    build: o.sightBuild, buildEvery: o.sightBuildEvery,
  });
  const fan = createFanout(w, sockets);
  fanout = fan;
  const drawnFog = { rev: () => w.maskRev, closed: (x: number, z: number) => w.maskedOnce(x, z) };
  const walls = await openWalls({ scene: o.scene, env, world: w, light: () => w.settings.light, fog: drawnFog, onNotice: notice });
  const sketch = await openSketch({
    scene: o.scene, env, onNotice: notice,
    fog: drawnFog,
    known: (a, floor) => walls.known(a, floor), floorOf: (y) => walls.floorOf(y),
    explored: (a) => (fogHides() ? fog.explored(a) : null),
  });
  mapProblems = () => [...walls.problems(), ...sketch.problems()];
  walls.onProblems(emitProblems);
  sketch.onProblems(emitProblems);
  walls.setMap(o.map ?? null);
  knowsFloor = (a, y) => walls.knows(a, y);
  if (o.map !== undefined) settle = (a, p, from) => walls.settle(a, p, from);
  walls.follow(new Set());
  walls.meet();
  const fog = openFog({
    world: w, sight, file: path.join(o.campaignDir, 'fog', `${o.scene}.bin`), tmpDir: env.tmpDir, log: o.log, notice, clock,
    thread: o.fogThread, tickMs: o.fogTickMs, saveMs: o.fogSaveMs, onProblem: (p) => fileProblem(`fog/${o.scene}.bin`, p),
    flat: o.sceneKind === '2d',
  });
  // a flat map has its own sight, by its walls: the fog of war is a 3D scene's
  const fogHides = () => o.sceneKind !== '2d' && fog.on();
  /** Figurines led through a wall, till the GM answers. */
  const crossings = createCrossings({ fog, world: w, name: (id) => figureName(id), tell: (list) => io.to('gm').emit('fog:crossed', list) });
  const { dragFrom, went, endDrag, moveLine } = createDrags({ world: w, crossings, fogHides, record, safely, placeOf, left: (t) => fan.moved(t, true, null) });
  const follow = createFollow({ io, sockets, world: w, fan, fog, fogHides, walls, sketch, crossings, dragFrom, went, flat: o.sceneKind === '2d' });
  const { tellSketch, tellWalls, followWalls, followFog, pushEyes, fogTell, eyesOf, wallsAs } = follow;
  wallsMoved = followWalls;
  const casts = createLiveCasts();
  const rolls = createRolls({ clock, sockets, timers: o.timers, log: o.log, char: (id) => w.char(id), knows: (a, id) => knowsChar(w, a, id), figure: figureFor, named: namedFor });
  rolls.onRoll((e) => record(
    { kind: 'roll', id: e.id, formula: e.formula, label: e.label, ...(e.said ? { said: e.said } : {}), vis: e.vis, from: e.from, char: e.char, ...(e.figure ? { figure: e.figure } : {}), parts: e.parts, total: e.total },
    e.role === 'gm' ? { role: 'gm' } : { role: 'player', name: e.by, key: nameKey(e.by) },
  ));
  const rollAsks = createRollAsks({
    sockets, kept: { first: () => kept.asks(), keep: (list) => kept.keepAsks(list) },
    saves: {
      waits: (line, token, name) => journal.saves(line, [{ token, by: name, roll: null }]),
      rolled: (line, token, { by, parts, total, formula }) => {
        const stat = journal.castAt(line)?.gm?.save?.stat;
        const sheet = stat === undefined ? undefined : castSaves.sheet(token, stat);
        journal.saves(line, [{ token, by, roll: { parts, total, formula, ...(sheet === undefined ? {} : { sheet }) } }]);
      },
      dropped: (line, tokens) => journal.saves(line, [], tokens),
    },
  });
  const castSaves = createCastSaves({ scene: o.scene, w, journal, rollAsks, sockets, figure: figureFor, record });
  castSaves.settle();
  /** The names something is kept for that nobody else may read: private lines and requests for a roll. */
  const privateNames = (): Set<string> => new Set([...journal.privateNames(), ...rollAsks.names()]);
  binds.keepHeld(privateNames());
  rolls.onShown((e) => rollAsks.shown(e));
  // the journal line of a roll appears when the roll is shown, to the same audience
  rolls.onShown((e, origin) => {
    journal.roll(e, origin);
    // a roll of initiative puts its number into the order of turns, while the GM keeps one; a player's that nobody else
    // saw does not: the GM could not tell where the number comes from
    const touched = e.from?.kind === 'init' && e.char !== null && (e.vis !== 'me' || e.role === 'gm') ? initiativeRolled(w, e.char.id, e.total, e.figure?.token) : null;
    if (touched) deliver(touched);
  });
  /** What the table calls a figurine, for the journal: its label, else its character's name. */
  const figureName = (id: Id) => {
    const t = w.token(id);
    return t ? tokenName(t, (c) => w.char(c)) : '';
  };
  // carrying composes with the frames of the scene's pieces: the sight geometry's, else the frames-only file (server/sight.ts)
  const frames = () => sight.frames();
  const setAside = (c: Character): boolean => {
    try {
      const copy = env.backups.keepSync('characters', c.id, Buffer.from(printCharacter(c), 'utf8'), 'cleared');
      const text = `Лист «${c.name}» заполнен целиком: личные записи прежних владельцев с него убраны, лист до этого сохранён в backups/characters/${c.id}/${path.basename(copy)}`;
      o.log(text);
      notice({ level: 'warn', code: 'file-changed', text, file: `characters/${c.id}.json` });
      return true;
    } catch (e) {
      o.log(`Не удалось сохранить копию ${`characters/${c.id}.json`} в backups: ${textOf(e)}`);
      return false;
    }
  };
  const opEnv: OpEnv = { now: clock, newId, random: Math.random, hooks: o.hooks, frames, setAside, flat: o.sceneKind === '2d' };
  const undo = createUndo({
    world: w, opEnv, drawn: (id) => sketch.has(id), door: (id) => walls.view({ role: 'gm' })?.doors.find((d) => d.id === id)?.open ?? null,
    tell: (h) => void io.to('gm').emit('undo', h), dealt: (line, by) => journal.dealt(line, by), dealtAt: (line) => journal.dealtAt(line),
    gift: (g) => journal.gift({ role: 'gm' }, g),
  });
  finishBack({ w, journal, opEnv });
  let link: PlayersLink = { url: null, reach: 'here' };
  /** The last address of each kind the GM was shown. */
  const givenLinks = new Map<PlayersLink['reach'], string>();
  /** The link worked from the internet in this run: who came by it may still sit here after it went. */
  let wasOpen = false;

  /** Files the table changed for the GM itself (a kit), and until when their change is no news. */
  const given = new Map<string, number>();

  opened.onOutside((t, n) => {
    // the occluders and the fog follow the change before it is sent
    if (t.objects !== undefined || t.env === true) sight.refresh();
    crossings.settle();
    const judged = fog.update(t, clock());
    fan.sync(t);
    followFog(judged);
    followWalls();
    pushEyes();
    const known = n?.file === undefined ? undefined : given.get(n.file);
    if (known !== undefined) given.delete(n!.file!);
    if (n && !(known !== undefined && clock() < known)) notice(n);
    if (t.chars.size > 0 || t.campaign) door.settle();
  });
  opened.onProblems(emitProblems);

  const { door, players, roster, tv, announceRoster, enforceKeys, stands, handKeys, handAgain, reachChanged, announceKeys, lockedOut, forgetViewer, evictScreens, ownOrigin, admit } = createIdentity({
    isGmCookie: o.isGmCookie, cloudflare: o.cloudflare, publicOrigin: o.publicOrigin, proxies: o.proxies, log: o.log,
    io, sockets, clock, keys, binds, privateNames, world: w, record, notice,
    tunnel: () => link.url,
    openToAll: () => o.publicOrigin !== undefined || wasOpen || link.reach === 'soon',
    letGo(s) {
      for (const id of dragFrom.ids()) endDrag(id, s);
    },
    begin: (s) => greet(s),
    shownOut: (out) => assets.withdraw(out),
    gone: (was) => sketch.leave(was),
    problemsChanged: emitProblems,
    helpChanged: () => helper.tell(),
  });
  const gate = createGate(clock, (socket, event, raw) => requests.known(socket, event, raw));

  io.use(admit);

  const flights = createFlights({
    timers: o.timers ?? REAL_TIMERS, clock, object: (id) => w.object(id),
    landed: (id) => fan.sync({ ...emptyTouched(), objects: new Set([id]) }),
  });

  /** What an operation touched to every socket whose view changed, and what the game master is told to his screens. */
  function deliver(t: Touched): void {
    for (const id of dragFrom.ids()) if (!w.token(id)) dragFrom.delete(id);
    // a door that closed, a state that hides: the occluders follow every change of the objects, and the fog follows
    // them and the change before anything is sent
    if (t.objects !== undefined || t.env === true) sight.refresh();
    crossings.settle();
    // a figurine changed while a hand holds it: its eyes go where the hand has it
    for (const id of fogHides() ? [...t.tokens, ...(t.moved ?? [])] : []) {
      const drag = dragFrom.get(id), tok = w.token(id);
      const by = drag?.by.data.actor;
      if (drag && tok && by?.role === 'player') crossings.note(tok, drag.from, drag.trail, by);
    }
    const judged = fog.update(t, clock());
    fan.sync(t);
    followFog(judged);
    letGo((tok, a) => {
      const c = w.char(tok.char);
      return c === undefined || !mayMoveToken(a, tok, c).ok;
    });
    followWalls();
    flights.watch(t);
    pushEyes();
    // the switches live in the relay state: an operation that changed them writes it as the settings event does
    if (t.settings) relay.saveSettings();
    for (const n of t.notices ?? []) notice(n);
    // a character changed hands, or the switch for unknown browsers turned
    if (t.chars.size > 0 || t.campaign) door.settle();
    if (t.chars.size > 0 || t.tokens.size > 0) castSaves.settle();
  }

  /** A figurine back where it was before the hand took it, on every screen. */
  const putBack = (t: Token, to: Vec3): void => {
    const r = tokenMove(w, { role: 'gm' }, { id: t.id, p: to, final: true, ...(t.up ? { up: t.up } : {}) }, opEnv);
    if (!r.ok) return;
    const judged = fog.move(t.id, true, clock());
    fan.moved(r.data.token, true, null);
    followFog(judged);
    if (r.touched.objects !== undefined || r.touched.tokens.size > 0) deliver(r.touched);
  };

  /**
   * What the players hold in their hands goes back where it was taken, unseen by the eyes: all of it when the table goes
   * on pause; `lost`: only what its player may move no more (the character changed hands, the figurine was hidden).
   */
  const letGo = (lost?: (t: Token, a: Actor) => boolean): void => {
    for (const id of dragFrom.ids()) {
      const drag = dragFrom.get(id)!;
      const actor = drag.by.data.actor;
      const t = w.token(id);
      if (actor.role !== 'player' || (lost && t && !lost(t, actor))) continue;
      dragFrom.delete(id);
      if (t) putBack(t, drag.from);
    }
  };

  /** Before the table is replaced whole: casts, flights and drags of the old one end. */
  const clearRuntime = () => {
    worldEpoch = newId();
    relay.beginWorld(worldEpoch);
    const stopped = casts.stop(null);
    fan.castStop(stopped, true);
    dragFrom.clear();
    crossings.clear(null);
    flights.clear();
    undo.clear();
  };
  /**
   * A page that was away as the GM showed something (the server or the page started anew) gets it still, not only its line;
   * one that was away as he took it off closes it.
   */
  /** A page seated anew, under a name or at the door: at the door the snapshot is all there is to tell (door-gate.ts). */
  function greet(s: TableSocket): void {
    s.emit('snapshot', snapshotFor(s));
    if (atDoor(s)) return;
    fogTell.begin(s);
    showAgain(s);
    followWalls();
  }
  const showAgain = (s: TableSocket) => {
    if (!players().includes(s)) return;
    const now = journal.onScreens(s.data.actor);
    if (now === 'as it was') return;
    if (now !== null) s.data.picture = true;
    s.emit('picture', now);
  };
  /** `back`: the table is as it stood `at`, not only told anew; `explored`: what its fog kept then, if that is to be so too. */
  const resync = (back: { at: number; explored?: FogFile | null } | null) => {
    sight.refresh();
    if (back) fog.putBack(back.at, back.explored);
    fog.update({ ...emptyTouched(), chars: new Set([...w.chars()].map(c=>c.id)), tokens: new Set([...w.tokens()].map(t=>t.id)), objects: new Set([...w.objects()].map(x=>x.id)), settings:true,turn:true,env:true }, clock());
    walls.follow(new Set());
    walls.meet();
    for (const socket of sockets()) {
      socket.emit('snapshot', snapshotFor(socket));
      if (!atDoor(socket)) fogTell.begin(socket);
    }
    undo.tell();
    pushEyes();
    door.settle();
  };
  /** What was explored of the scene is kept by the fog of war, not by the walls of a flat map. */
  const foggy = o.map === undefined && o.sceneKind !== '2d';
  play = openPlaySessions({
    dir: o.campaignDir, scene: o.scene, title: o.sceneTitle, titleOf: o.titleOf, party: readParty(o.party).map((x) => x.char), tmpDir: env.tmpDir, world: w, hooks: o.hooks, clock, log: o.log, frames, relay,
    chronicle: o.chronicle, notice, changed: () => void io.to('gm').emit('session:state', play!.status()),
    clearRuntime(goesOn) {
      clearRuntime();
      rolls.close();
      if (!goesOn) rollAsks.clear();
    },
    journal,
    walls: () => (walls.keeps() ? walls : null), ...(foggy ? { fog } : {}),
    resync,
    known: { flush: () => Promise.all([fog.flush(), walls.flush()]), stuck: () => fog.stuck() || walls.stuck() },
  });
  if (foggy) {
    // what a return leaves as it is depends on the fog too: the GM's question names it
    let was = fog.on();
    fog.onStatus((s) => {
      if (s.on === was) return;
      was = s.on;
      io.to('gm').emit('session:state', play!.status());
    });
  }
  const layouts = openLayouts({
    scene: o.scene, world: w, hooks: o.hooks, backups: env.backups, clock, frames, relay: relay.checkpoint, clearRuntime, resync: (at) => resync({ at }),
    restored(now, was) {
      play?.append(snapshotLine(now, w), null);
      for (const line of thingsLines(was, w)) play?.append(line, null);
      for (const line of maskLines(w.mask())) play?.append(line, null);
    },
  });

  /** Everything changed so far is on the disk. */
  const durableNow = (): Promise<void> => {
    const files = w.durable();
    const disk = o.probe?.disk;
    return disk ? disk().then(() => files) : files;
  };

  const party = openParty({ came: readParty(o.party), world: w, walls, opEnv, stands: (char) => play?.joined(char) });

  const tvDoor = createTvDoor({ clock, link: () => keys.tv() });

  /** What the handlers of the requests work with (handlers/context.ts). */
  const deps: TableDeps = {
    io, clock, greet, w, opened, opEnv, backups: env.backups, log: o.log, onLang: o.onLang, keys, assets, library, play, journal, sound, helper, shown, encounters, casts, rolls, rollAsks, castSaves, fan, sight, fog, fogHides, crossings, walls, sketch, undo,
    mapped: o.map !== undefined, entry: { at: null }, entrance: () => o.entrance?.() ?? null, party, figureName, putBack, deliver, durableNow, finish: createFinish({ deliver, durableNow }),
    record, safely, placeOf, dragFrom, went, endDrag, moveLine,
    door, tvDoor, players, announceRoster, enforceKeys, handKeys, announceKeys, lockedOut, forgetViewer, evictScreens,
    tellSketch, tellWalls, followWalls, followFog, pushEyes, fogTell, eyesOf, wallsAs,
  };

  /** Set once `close` begins: from then on a request is neither run nor answered (the page sends it to the next one). */
  let closing: Promise<void> | null = null;
  const requests = createRequests({
    world: w, handlers: createHandlers(deps), undo, readers: createReaders(o.hooks), queued, readLibrary: () => library.items(), clock, log: o.log, probe: o.probe, notice,
    record, safely, placeOf, settle, made: { first: () => kept.made(), keep: (list) => kept.keepMade(list) },
    worldEpoch: () => worldEpoch, closing: () => closing !== null, stands,
  });

  const snapshotFor = createSnapshots({
    scene: o.scene, hooks: o.hooks, world: w, clock, play: () => play!, worldEpoch: () => worldEpoch, link: () => link, problems,
    keys, door, roster, tv, relay, fan, casts, journal, rollAsks, sound, helper, shown, sketch, party, encounters, wallsFirst: follow.wallsFirst,
  });

  // before anybody comes, and before a recording that goes on notes who stands where
  /** What became of the recording a fallen server left; `until`: set by the first GM's page that hears it, which may come much later. */
  let recordNews: { notices: Notice[]; rev: number; until: number | null } | null = null;
  let partyNews: Notice | null = null;
  const partyUntil = clock() + PARTY_NEWS_MS;
  /** What an earlier run left half written (doing.ts): told to the GM's pages of the first minute after one of them heard it, and at no later start. */
  const cutNews: { notices: Notice[]; until: number | null } = {
    notices: doing.cut().map((c) => ({ level: 'warn', code: 'internal', text: cutText(c, o.scene, (id) => w.char(id)?.name, (id) => w.ability(id)?.name) })),
    until: null,
  };
  // the window keeps the words after the page's announcement has faded
  for (const n of cutNews.notices) o.log(n.text);
  if (o.map !== undefined && party.waiting({ role: 'gm' }).length > 0) {
    const { touched, problem } = party.enter();
    deliver(touched);
    if (problem !== null) partyNews = { level: 'warn', code: 'internal', text: problem };
  }

  io.on('connection', (socket) => {
    hush(socket);
    const a = socket.data.actor;
    const cap = a.role === 'gm' ? LIMITS.frameBytes.gm : LIMITS.frameBytes.player;
    // the frame is decoded already when this runs; the handler, on the next tick, finds the socket gone
    socket.conn.on('packet', () => {
      socket.data.heard = clock();
    });
    socket.conn.on('message', (data: unknown) => {
      if (sizeOf(data) > cap) socket.disconnect(true);
    });
    if (a.role === 'gm') {
      void socket.join('gm');
      frameCaps.grant(socket.conn, LIMITS.frameBytes.gm);
    }
    record({ kind: 'connect', role: a.role }, a);
    socket.use((packet, next) => gate(socket, packet, next));
    /** What a page holds only while it is here; run at once and again behind its last requests (requests.ts). */
    const letGo = (): void => {
      const watching = eyesOf.get(socket);
      if (watching !== undefined) {
        eyesOf.delete(socket);
        fog.watch(watching.char, false);
      }
      wallsAs.delete(socket);
      for (const id of dragFrom.ids()) endDrag(id, socket);
      followWalls();
      fogTell.forget(socket);
      fan.detach(socket);
      clearTimeout(socket.data.holding);
    };
    requests.attach(socket, letGo);
    relay.attach(socket);
    socket.on('disconnect', () => {
      letGo();
      record({ kind: 'disconnect', role: socket.data.actor.role }, socket.data.actor);
      forgetViewer(socket.data.actor, socket);
      announceRoster();
      door.settle();
    });
    // an outdated page from a cache pushes out no live screen
    if (!socket.data.outdated) evictScreens(socket);
    socket.emit('snapshot', snapshotFor(socket));
    // the rest of the greeting is of the table: at the door none of it would pass (door-gate.ts)
    if (!atDoor(socket)) {
      fogTell.begin(socket);
      showAgain(socket);
      handAgain(socket);
    }
    if (a.role === 'gm') {
      socket.emit('fog:status', fog.status());
      socket.emit('fog:crossed', crossings.list());
      socket.emit('undo', undo.greet());
      if (unwritten !== null) socket.emit('notice', unwritten);
      if (cutNews.notices.length > 0 && (cutNews.until === null || clock() < cutNews.until)) {
        cutNews.until ??= clock() + PARTY_NEWS_MS;
        for (const n of cutNews.notices) socket.emit('notice', n);
        doing.heard();
      }
      if (partyNews !== null && clock() < partyUntil) socket.emit('notice', partyNews);
      // once the GM starts or stops the recording it is no news
      if (recordNews !== null && recordNews.rev === play!.status().rev && (recordNews.until === null || clock() < recordNews.until)) {
        recordNews.until ??= clock() + PARTY_NEWS_MS;
        for (const n of recordNews.notices) socket.emit('notice', n);
        play!.heard();
      }
    }
    announceRoster();
    door.settle();
  });

  void assets.scanInbox().catch((e: unknown) => o.log(`Папка inbox не просмотрена: ${textOf(e)}`));

  const returned = await play.finishReturn();
  const told = !o.carry ? await play.goOn()
    : await play.resume(o.carry) && o.carry.news !== undefined ? { level: 'info', code: 'internal', text: o.carry.news } as const : null;
  const news = [returned, told].filter((n) => n !== null);
  if (news.length > 0) recordNews = { notices: news, rev: play.status().rev, until: null };

  /** The last word of a process that is exiting. */
  const closeSync = () => {
    lookNoMore();
    sight.close();
    fog.flushSync();
    walls.flushSync();
    sketch.flushSync();
    opened.closeSync();
    doing.close(!opened.unsaved());
    keys.flushSync();
    binds.flushSync();
    sound.flushSync();
    shown.flushSync();
    linesNow();
    kept.flushSync();
    encounters.flushSync();
    relay.flushSync();
    // nobody closed the table before: the process ends on an error
    play?.close(closing === null);
    assets.close();
    unlock();
  };

  return {
    playSession: play,
    io,
    http: (req, res, p) => assets.http(req, res, p),
    setLink(l) {
      link = l;
      // of one kind and another address: the players hold a link that opens nothing
      const was = l.url === null ? undefined : givenLinks.get(l.reach);
      if (l.url !== null) givenLinks.set(l.reach, l.url);
      if (was !== undefined && was !== l.url) notice({ level: 'warn', code: 'internal', text: 'Адрес стола сменился: прежняя ссылка у игроков больше не откроется. Отправьте им новую, она в разделе «Игроки».' });
      wasOpen ||= l.reach === 'web';
      io.to('gm').emit('link', l);
      reachChanged();
    },
    lang: () => w.campaign.lang ?? 'ru',
    admits({ key, passHex }) {
      if (!keys.keyed()) return true;
      const pass = typeof key === 'string' ? passOf(key) : typeof passHex === 'string' && /^[0-9a-f]{64}$/.test(passHex) ? Buffer.from(passHex, 'hex') : null;
      return pass !== null && (keys.nameOf(pass) !== null || keys.holdsTv(pass));
    },
    tvAsk(req, body) {
      if (!ownOrigin(req.headers)) return null;
      const by = { cloudflare: o.cloudflare === true, proxies: o.proxies };
      const remote = req.socket.remoteAddress ?? '';
      return tvDoor.ask(body, { address: addressOf(remote, req.headers, by), home: atHome(remote, req.headers, by) });
    },
    assets: {
      list: assets.list, ingest: assets.ingest,
      async drop(ids, to) {
        const gone = await assets.drop(ids, to);
        // a file that comes back is not marked: the GM may bring it under another name
        for (const id of ids) if (assets.get(id) === undefined) sound.mark(id, false);
        helper.tell();
        return gone;
      },
    },
    // a request that waits for the library, or a move, never lands on the table half returned
    layouts: { ...layouts, restore: (at) => queued(() => layouts.restore(at)) as Promise<boolean> },
    mapRead(m) {
      if (walls.setMap(m)) followWalls(true);
    },
    sceneSaved: (players) => void (players ? io : io.to('gm')).emit('scene'),
    leaving(title, campaign = false) {
      // the switches are kept by the scene, the pause is of this evening: the table would find it here next month
      if (w.settings.paused === true) {
        w.setSettings({ ...w.settings, paused: false });
        relay.saveSettings();
      }
      // the new scene may still fail to start, and its name may be a secret of the GM
      if (campaign) return void io.emit('scene:leave', '', 'campaign');
      io.to('gm').emit('scene:leave', title);
      io.except('gm').emit('scene:leave');
    },
    party: () => partyOf(w),
    problemsChanged: emitProblems,
    filesGiven(files) {
      for (const f of files) given.set(f, clock() + GIVEN_MS);
    },
    report: () => reportLines({
      scene: o.scene, sceneKind: o.sceneKind, campaignDir: o.campaignDir, world: w, opened, assetProblems: assetProblems.values(), sight, fog, keys, relay, play,
    }),
    close() {
      closing ??= (async () => {
        rolls.close();
        sight.close();
        flights.clear();
        const deadline = sleep(o.probe?.closeMs ?? CLOSE_MS, undefined, { ref: false });
        const fogged = fog.close().catch(() => {});
        replies.end();
        // the sockets close once the requests already taken are answered (their writes are flushed below)
        const stopped = Promise.race([Promise.all([...requests.replying, replies.sent()]), deadline]).then(() => {
          const links = linksOf(io);
          const closed = io.close();
          void hangUp(links, Promise.race([closed, deadline]));
          return closed;
        }).catch(() => {});
        const flushed = (async () => {
          // the mark of a return goes with what the fog and the walls have written
          await Promise.all([opened.close(), fogged, walls.flush(), sketch.flush(), relay.flush(), keys.close(), binds.flush(), sound.close(), shown.flush(), (linesNow(), kept.flush()), encounters.close(), assets.flush(), o.probe?.closing?.()]);
          play?.close();
          doing.close(!opened.unsaved());
          assets.close();
          // after close the poller makes no pass of its own; this one waits for a pass and a file still being taken in
          await assets.scanInbox().catch(() => {});
        })();
        // the campaign folder is let go only once the last writes are done; a close that stops waiting leaves the lock
        // to them (or to closeSync and the end of the process), so another server never takes a folder still written
        let finished = false;
        const done = Promise.all([stopped, flushed, fogged]).then(unlock, unlock).then(() => (finished = true));
        await Promise.race([done, deadline]);
        if (finished) return;
        o.log('Стол закрывается дольше обычного: последние записи на диск ещё идут.');
        // the recording says where it stands before the next scene starts, whatever the disk is still busy with
        play?.close();
      })();
      return closing;
    },
    async resizing(run) {
      walls.hold();
      try {
        return await run();
      } finally {
        followWalls(walls.release());
      }
    },
    recording: () => play?.file() ?? null,
    floorTaken: (id) => {
      const at = [...w.tokens(), ...[...w.objects()].filter((x) => !x.carrier && !x.wreck)];
      return at.some((x) => walls.floorId(x.p[1]) === id);
    },
    async fitMap(fit) {
      if (fit.anew) {
        // the sight of the scene as it was serves no more, before anybody looks round in it from a new place
        await sight.look();
        // and what was explored by it goes first of all: when it cannot, nothing has moved yet and the scene keeps its size
        await fog.anew();
      }
      // where the figurines stood before is a spot of the old map
      undo.clear();
      fitWorld(w, fit);
      undo.tell();
      for (const id of fit.gone) walls.forgetFloor(id);
      if (!fit.still) walls.fitting();
      sketch.fit(fit);
      try {
        // seen from where the figurines stand now, and nothing of the way there
        if (fit.anew) fog.reset(null);
      } catch (e) {
        o.log(`Туман войны не пересчитан после смены размера: ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        play?.fit(fit);
        // the moved figurines on disk at once: a write a little later would keep the old spots as a copy of a later moment
        opened.flushSync();
        await layouts.fitted();
      } catch (e) {
        // the table on screen is right; what was kept of the old size may come back out of place
        o.log(`Копии расстановки не перенесены на новый размер карты: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    flushSync() {
      opened.flushSync();
      keys.flushSync();
      binds.flushSync();
      sound.flushSync();
      shown.flushSync();
      linesNow();
      kept.flushSync();
      encounters.flushSync();
      relay.flushSync();
      walls.flushSync();
      sketch.flushSync();
      fog.flushSync();
    },
    unsaved: () => opened.unsaved(),
    stuck: async () => await opened.stuck() ?? (unwrittenFile()?.file || null),
    lost(text) {
      closing ??= Promise.resolve();
      io.to('gm').emit('notice', { level: 'error', code: 'internal', text });
      closeSync();
    },
    closeSync,
    onRoll: (fn) => rolls.onRoll(fn),
    onRollShown: (fn) => rolls.onShown(fn),
    sight,
    fog,
  };
}
