// One entry point for start.cmd and dev.cmd: picks the scene, builds it when needed and starts the server.
//
//   node tools/run.mjs [scene] [--dev] [--tunnel] [--port 3000] [--host 127.0.0.1] [--public-url https://игра.example.org]
//                      [--proxy 172.18.0.1] [--data D:\my-table] [--no-open]
//
// `--host`: the address to listen on (by default every address, in dev mode this computer only). `--public-url`: the
// site of the GM's own domain in front of the server (docs/reverse-proxy.md); it becomes the players' link and no tunnel
// starts. `--proxy` (or VTT_PROXY): the addresses or networks that proxy connects from when it is not on this computer
// (another container); X-Forwarded-For is believed from them alone (server/rate.ts `addressOf`). `--data`: one folder outside the project with the campaign, the GM's scenes and key (tools/data-folder.mjs);
// the environment variable VTT_DATA says the same. Without either a copy that has a campaign inside keeps to it, and any
// other takes the usual place of the system (tools/paths.mjs `usualData`). `--no-open`: the GM's page does not open by
// itself (tools/open-page.mjs).
//
// Without `--port` the table takes 3000, or the next free port when another program has it (tools/port.mjs); a port given by
// hand and taken is an error, since the players' links hold it. A table that runs already is not started a second time.
//
// The server runs in a child process: when the GM moves the table to another scene (console section «Сцены») the
// child first has this process build and check the other scene while it still serves; a scene that fails is refused
// and the table stays. Otherwise the child saves and exits with SWITCH_EXIT, and this process starts the other scene
// on the same port. Between two servers, and before the first, it also puts a campaign archive the GM gave in «Настройки» in
// the place of the campaign (server/campaign-restore.ts). The Cloudflare tunnel belongs to this process, so the players' link survives a change of scene and
// a server that fell: this process starts it again (`afterChild`).

import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { dataFolder, played, prepareData, refreshInside, starterOf } from './data-folder.mjs';
import { firstLanguage, languageOf, tableLanguage } from './first-language.mjs';
import { afterArchive, chosen, fresh, keepLast, playedLast, titleOf, usual } from './last-scene.mjs';
import { isMain } from './main.mjs';
import { openPage, opensPage } from './open-page.mjs';
import { DATA_ENV, launcher, places, ROOT, SCENES, usualData } from './paths.mjs';
import { nodeVersionProblem } from './node-version.mjs';
import { fell, notBuilt, notStarted, opened, OPENED_BACK } from '../server/came-back.mjs';
import { openLogFile } from '../server/log-file.mjs';
import { complain, record, say, words } from '../server/window.mjs';
import { speakHere } from './tool-words.mjs';

/** Started as a program (start.cmd, dev.cmd, the fork below), not imported. */
const MAIN = isMain(import.meta.url);
const tooOld = MAIN && nodeVersionProblem();
if (tooOld) {
  console.error(`\n${tooOld}`);
  process.exit(1);
}
// what loads TypeScript comes only after the word about the version
const { buildScene, checkedMark, upToDate } = await import('./build.mjs');
const { buildApart, plain } = await import('./build-apart.mjs');
const { findScene, LEVELS, listScenes, samePages } = await import('./config.mjs');
const { gmLink } = await import('../server/gm-enter.mjs');
const { LOST_EXIT, SWITCH_EXIT, devAddressProblem, everywhere, localSite, publicOrigin, readAhead, startServer, startTunnel } = await import('../server/server.mjs');
const { portTaken, settlePort } = await import('./port.mjs');
const { takeTurn } = await import('./one-at-a-time.mjs');
const { aheadAllowed, nextServer, waitForScene } = await import('./next-server.mjs');
const { olderCopy, olderLines } = await import('./older-copy.mjs');
const { proxiesOf } = await import('../server/rate.ts');
const { finishMoves, listFile } = await import('../server/campaign-moves.ts');
const { clearAside, openWaiting, takenIn } = await import('../server/campaign-restore.ts');
const { inOrder } = await import('../server/scene-plan.ts');

/** The scene played last: the answer Enter gives next time. */
const lastScene = () => join(places().stateDir, 'last.txt');

/** Options that take the next argument as their value. */
const VALUED = ['--port', '--host', '--public-url', '--data', '--proxy'];

/**
 * The command line. `scene`: null when none is named (the parent asks). `host`, `publicUrl`: null by default, which
 * keeps the server as it was before these options; `publicUrl` is the site's origin. `portGiven`: the port was named, not
 * the usual 3000. `open`: the GM's page may open by itself. `data`: the data folder named, null when none is.
 * Throws on a value that is missing or not a site, on a data folder inside the project, and on dev mode asked to serve
 * the network (devAddressProblem of server/server.mjs).
 */
export function parseArgs(argv, env = process.env) {
  const valueOf = (f) => {
    const at = argv.indexOf(f);
    if (at < 0) return undefined;
    const v = argv[at + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${f}: после ключа нужно значение`);
    return v;
  };
  const portAt = argv.indexOf('--port');
  const given = (portAt >= 0 && Number(argv[portAt + 1])) || Number(env.PORT) || null;
  const host = valueOf('--host') ?? null;
  const url = valueOf('--public-url');
  const data = valueOf('--data') ?? (env[DATA_ENV]?.trim() || null);
  const proxy = valueOf('--proxy') ?? (env.VTT_PROXY?.trim() || null);
  const opts = {
    scene: argv.find((a, i) => !a.startsWith('--') && !VALUED.includes(argv[i - 1])) ?? null,
    dev: argv.includes('--dev'),
    tunnel: argv.includes('--tunnel'),
    port: given ?? 3000,
    portGiven: given !== null,
    open: !argv.includes('--no-open'),
    host,
    publicUrl: url === undefined ? null : publicOrigin(url),
    // checked here, so a mistyped address stops the start with its own words
    proxy: proxy !== null && proxiesOf(proxy) ? proxy : null,
    data: data === null ? null : dataFolder(data),
  };
  const devProblem = devAddressProblem(opts);
  if (devProblem) throw new Error(devProblem);
  return opts;
}

let opts;
/** The campaign lies apart though nobody named a folder: the window tells where. */
let settled = false;
try {
  opts = parseArgs(process.argv.slice(2));
  if (MAIN && opts.data === null) {
    const usual = usualData();
    settled = usual !== null;
    opts.data = settled ? dataFolder(usual) : null;
  }
} catch (err) {
  opts = null;
  // reported where the program starts (below); a test that imports this module has other arguments
  if (MAIN) {
    await speakHere(languageOf());
    complain(`\n${err.message}`);
    process.exit(1);
  }
}
// from here on every module and the server child ask tools/paths.mjs, which reads this
if (opts?.data && MAIN) process.env[DATA_ENV] = opts.data;
let port = opts?.port ?? 3000;
const dev = opts?.dev ?? false;
const CHILD = process.env.DND3D_SERVER_CHILD === '1';
/** How long the server child gets to save and exit when asked; it closes within about 3 s. */
const STOP_GRACE_MS = 8_000;
/** A server that falls is started again this many times within CRASHES_MS; then something is wrong with the table itself. */
const CRASHES = 3;
const CRASHES_MS = 10 * 60_000;
/** The breath before a fallen server is started again. */
const CRASH_WAIT_MS = 1_000;
/** Parent: the players' tunnel (null without one), its link and the server running now. */
let tunnel = null;
let link = null;
let current = null;
/** Parent: starts the servers, the one of the scene to come ahead of its turn. */
const servers = nextServer({ script: fileURLToPath(import.meta.url), on: aheadAllowed() });
/** Parent: the build of a scene the child asked for, the next one waits for it. Never rejects. */
let building = Promise.resolve(null);
/** Parent: the builds asked for and not over yet, of this child and of those before it. `give`: nobody waits for it; `now`: it is ended wherever it is. */
const jobs = new Set();
/**
 * The parent: one of the scenes `keep` is wanted now, so a build given up is not waited for. One that writes into the pages of
 * these very scenes goes on: cut off, they would have to be built from the start.
 */
function hurry(keep) {
  for (const b of jobs) if (b.give.signal.aborted && !keep.some((id) => samePages(b.scene, id))) b.now.abort();
}

/**
 * The parent: makes a scene ready for a switch while the table plays on. A scene that must be built is built in a process
 * of its own, which ends when the GM stays where he is (`signal`). `mark`: what was checked (tools/build.mjs
 * `checkedMark`). Never rejects.
 */
async function prepareScene(id, { signal, now, onPage }) {
  try {
    if (signal.aborted) return { error: null, dropped: true };
    const from = checkedMark(id).from;
    if (!upToDate(id)) {
      const built = await buildApart(id, { signal, now, onPage });
      return { ...built, mark: { from, pages: checkedMark(id).pages } };
    }
    const mark = { from, pages: checkedMark(id).pages };
    await buildScene(id, { ifNeeded: true, signal });
    return { error: null, dropped: false, mark };
  } catch (err) {
    if (signal.aborted) return { error: null, dropped: true };
    return { error: plain(err) || 'ошибка сборки', dropped: false };
  }
}

async function pickScene() {
  if (opts.scene === LEVELS) throw new Error(`«${LEVELS}» не сцена, а общие страницы сцен из файла GLB. Назовите саму сцену.`);
  if (opts.scene) return opts.scene;
  const scenes = listScenes();
  if (!scenes.length) throw new Error(`В папке scenes нет ни одной сцены. Создайте: ${launcher('new-scene')}`);
  if (scenes.length === 1) return scenes[0];
  const first = fresh(lastScene(), scenes);
  if (first) return first;
  const byEnter = usual(lastScene(), scenes);
  // a container, a service: nobody is there to answer
  if (!process.stdin.isTTY) return byEnter;
  const title = (id) => words(titleOf(findScene(id).folder, id));
  say('Какую сцену запустить?');
  scenes.forEach((s, i) => {
    say(`  ${i + 1}. ${title(s) === s ? s : `${title(s)} (${s})`}`);
  });
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(words(`Номер (Enter — ${title(byEnter)}): `)));
  rl.close();
  return chosen(answer, scenes, byEnter);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** For a toast: one line, not a page of it. */
const short = (text) => {
  const line = text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();
  return line.length > 300 ? `${line.slice(0, 300)}…` : line;
};

const takenText = () => words(`Порт ${port} занят другой программой или другим столом. Освободите его или запустите стол на другом: --port ${port + 1}`);

/** Why the table did not start, for its window. */
export const failText = (err) => (err?.code === 'EADDRINUSE' ? takenText()
  : err?.code === 'ENOSPC' ? 'Стол не запустился: на диске нет места. Освободите место и запустите стол снова. Всё, что записано раньше, цело.'
  : plain(err));

const fail = (err) => {
  complain(`\n${failText(err)}`);
  // the pages are built into the program's own folder, and Program Files takes nothing; a campaign inside could be what
  // did not open, and nobody is told to move that one
  if (opts?.data && /EPERM|EACCES|EROFS/.test(err?.code) && String(err.path).startsWith(ROOT)) {
    complain(`Не получается записать в папку программы: ${ROOT}\nЕсли она лежит там, где писать нельзя (Program Files), перенесите её, например, в «Документы». Кампания лежит отдельно и останется на месте.`);
  }
  process.exit(1);
};

/** The child: one scene's server, as before. */
async function child() {
  const { host, publicUrl, proxy } = opts;
  const scene = process.env.DND3D_AHEAD === '1' ? await waitForScene(readAhead) : opts.scene;
  await speakHere(tableLanguage(places().campaignDir));
  record(openLogFile(places().logFile));
  // the session the scene before was recording, handed down by the parent: recording goes on here;
  // and the players' figurines that come along (server/party.ts)
  const handed = (name) => {
    try {
      return process.env[name] ? JSON.parse(process.env[name]) : undefined;
    } catch {
      return undefined;
    }
  };
  const carry = handed('DND3D_CARRY');
  const server = await startServer({ scene, port, dev, host, publicUrl, proxy, tunnel: false, tunnelAhead: process.env.DND3D_TUNNEL === '1', tunnelMissing: process.env.DND3D_TUNNEL === 'none', carry, party: handed('DND3D_PARTY'), onLang: (lang) => void windowLang(lang), notice: process.env.DND3D_NOTICE || undefined, good: process.env.DND3D_NOTICE_GOOD === '1', opened: process.env.DND3D_OPENED || undefined, run: process.env.DND3D_RUN || undefined });
  // the pass of the GM's page goes to the parent alone, and only when it is going to open the page
  if (process.connected) process.send({ ready: true, once: process.env.DND3D_OPEN === '1' ? server.once() : undefined }, () => {});
}

/** The GM changed the language of the table: the window speaks it from the next line on, the parent's lines too. */
async function windowLang(lang) {
  await speakHere(lang);
  say(lang === 'en' ? 'Язык стола теперь английский: на нём же говорит это окно.' : 'Язык стола теперь русский: на нём же говорит это окно.');
  if (process.connected) process.send({ lang }, () => {});
}

/** A word to the server child. One that has just ended by itself may still look connected: what does not reach it is nobody's fault. */
function tell(kid, what) {
  if (kid?.connected) kid.send(what, () => {});
}

/**
 * Asks the server child to save and exit, and waits for it. On Windows `kill` ends a process at once, whatever the signal,
 * so it is only the last resort for a child that does not go within `graceMs`. Resolves 'stopped', 'killed' or 'gone'.
 */
export function stopChild(kid, graceMs = STOP_GRACE_MS) {
  return new Promise((resolve) => {
    if (kid.exitCode !== null || kid.signalCode !== null) return resolve('gone');
    const timer = setTimeout(() => {
      kid.kill();
      resolve('killed');
    }, graceMs);
    kid.once('exit', () => {
      clearTimeout(timer);
      resolve('stopped');
    });
    // without the channel the console's own signal reaches the child, which saves on it
    tell(kid, { stop: true });
  });
}

/** The falls that count still; one from the future was written before the clock was set back. */
const recent = (falls, now) => falls.filter((at) => now - at >= 0 && now - at < CRASHES_MS);

/**
 * The falls kept in the campaign's `.runtime`, for a parent started by nobody (a container's restart policy, a service): it
 * would count from nothing each time and start a broken table without end. What does not read counts for none.
 */
export function openFalls(file) {
  return {
    /** @returns {{ at: number[], why: string }} */
    read() {
      try {
        const { at, why } = JSON.parse(readFileSync(file, 'utf8'));
        return { at: at.filter(Number.isFinite), why: typeof why === 'string' ? why : '' };
      } catch {
        return { at: [], why: '' };
      }
    },
    keep(at, why) {
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify({ at, why }));
      } catch {
        // a disk that takes nothing: the count of this parent still holds
      }
    },
    clear() {
      try {
        rmSync(file, { force: true });
      } catch {
        // the next start waits a while for nothing
      }
    },
  };
}

/** How long a fresh parent waits before the next start: 0 while the server fell fewer than CRASHES times lately. */
export function fallRest(falls, now) {
  const lately = recent(falls, now);
  return lately.length < CRASHES ? 0 : lately[lately.length - CRASHES] + CRASHES_MS - now;
}

/**
 * What the parent does when the server child exits: start the scene the GM moved the table to; go back to the scene
 * before when the new one ended before it was ready (the campaign held by another server or written by a newer engine,
 * server/store/owned.ts and lock.ts, or any other failed start); start the same scene again when the server fell while the
 * table was running, CRASHES times within CRASHES_MS at most; else end with the child's code. A server in dev mode that
 * falls ends the program: its author is there, and the tools stop it by its process. A server that lost the campaign folder
 * to another one (LOST_EXIT) is not started again.
 * @param {{ code: number | null, ready: boolean, asked: string | null, stopping: boolean, scene: string, previous: string | null, dev?: boolean, crashes?: number[], now?: number }} o
 *   `crashes`: when the server fell before, as the last answer gave them
 * @returns {{ start: string, previous: string | null, failed: boolean, crashes?: number[] } | { exit: number, gaveUp?: true }}
 */
export function afterChild({ code, ready, asked, stopping, scene, previous, dev: inDev = false, crashes = [], now = Date.now() }) {
  if (stopping) return { exit: code ?? 0 };
  // another server plays this campaign now: a start here would only ask for its folder again
  if (code === LOST_EXIT) return { exit: code };
  if (code === SWITCH_EXIT && asked) return { start: asked, previous: scene, failed: false };
  if (!ready && code !== 0 && previous) return { start: previous, previous: null, failed: true };
  const lately = recent(crashes, now);
  // one that falls again before it is ready has not come back yet
  if (inDev || code === 0 || !(ready || lately.length)) return { exit: code ?? 1 };
  if (lately.length >= CRASHES) return { exit: code ?? 1, gaveUp: true };
  return { start: scene, previous: null, failed: false, crashes: [...lately, now] };
}

/**
 * The parent got a stop signal. Every one, Ctrl+C too, asks the child to save and exit: a console passes Ctrl+C to the
 * child as well, but `kill -INT` of this process or a process manager reaches this process alone (the child takes the
 * console's copy that comes after this ask for the same stop, `stopAction` in server/server.mjs). The parent goes once
 * the child has gone, or at once when none runs.
 */
export function onStopSignal(kid, exit = () => process.exit(0)) {
  if (!kid) return exit();
  void stopChild(kid);
}

/** The parent: settles the port of the table. False when there is nothing to start: the table runs already. */
async function choosePort() {
  const { heldBy } = await import('../server/store/lock.ts');
  const at = opts.host || (dev ? '127.0.0.1' : '0.0.0.0');
  const found = await settlePort({
    // a proxy leads to the port of a table behind a site
    port, fixed: opts.portGiven || opts.publicUrl !== null,
    held: () => heldBy(places().campaignDir), taken: (p) => portTaken(p, at),
  });
  if ('taken' in found) throw new Error(takenText());
  if ('running' in found) {
    const { port: its, host } = found.running;
    complain('\n  ▶ Этот стол уже запущен в другом окне, второй раз запускать не нужно.');
    complain(`  Ведущий, никому не давать: ${gmLink(localSite(its, host), readFileSync(places().keyFile, 'utf8').trim())}`);
    complain('  Чтобы запустить его заново, остановите стол в том окне: Ctrl+C\n');
    process.exitCode = 1;
    return false;
  }
  if (found.port !== port) {
    say(`\n  ▶ Порт ${port} занят другой программой. Стол открывается на порту ${found.port}: ${localSite(found.port, opts.host)}\n`);
    port = found.port;
  }
  return true;
}

/**
 * The parent, while no server runs: opens the archive the GM said to open. Null: he said nothing. Answers with what the GM's
 * page is told, and with the way back to the campaign before.
 */
async function openArchive(run) {
  const at = places();
  const to = { base: opts.data ?? ROOT, ...at, taken: takenIn(at.scenesDir, SCENES), starter: starterOf(at) };
  // the state of the campaign before goes away with it
  const last = playedLast(lastScene());
  let r;
  try {
    r = await openWaiting(to, { run, waiting: complain });
  } catch (err) {
    // neither campaign is whole in its place: a table here would play on half of one. The words say what to do
    if (existsSync(listFile(to.base))) throw err;
    complain(`\n${plain(err)}`);
    return { notice: short(plain(err)), scene: (now) => now, back: null };
  }
  if (r === null) return null;
  say(`\nОткрыта кампания из архива: ${at.campaignDir}\nЧто было раньше, лежит в папке ${r.kept}`);
  if (r.privateLeft > 0) say(`Личное игроков из журнала осталось в архиве: строк ${r.privateLeft}.`);
  /** The scenes the campaign of the archive was played on: only its own files are there yet. */
  const played = [join(at.campaignDir, 'tables'), at.stateDir].flatMap((d) => (existsSync(d) ? readdirSync(d) : [])).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  // as at any start with this campaign
  if (opts.data) prepareData(opts.data);
  else refreshInside();
  await speakHere(tableLanguage(at.campaignDir));
  const all = listScenes();
  return {
    notice: opened(r.kept, r.privateLeft),
    scene: (now) => afterArchive({ now: now || last, brought: inOrder(at.campaignDir, r.scenes), played, all, byDefault: usual(lastScene(), all) }),
    back: r.back,
  };
}

/** The parent: keeps the tunnel and restarts the server on the scene the GM chose. */
async function parent() {
  /** Every server of this parent carries it: the next one takes the campaign at once from one that was killed (server/store/lock.ts). */
  const run = randomUUID();
  // before anything looks for the campaign: between two renames there is none, and a new one would be made
  let ended = null;
  try {
    ended = await finishMoves(opts.data ?? ROOT, { run, waiting: complain });
  } catch (err) {
    await speakHere(languageOf());
    throw err;
  }
  let kit = null;
  if (opts.data) {
    try {
      kit = prepareData(opts.data);
    } catch (err) {
      await speakHere(languageOf());
      if (settled) throw new Error(`${err.message}\nНазовите для кампании другую папку: ${launcher('start')} --data ${process.platform === 'win32' ? 'D:\\my-table' : '~/my-table'}`);
      throw err;
    }
  } else kit = refreshInside();
  const began = await firstLanguage(places().campaignDir);
  await speakHere(tableLanguage(places().campaignDir));
  if (settled) {
    say(`\n  ▶ Ваша кампания лежит в папке: ${opts.data}`);
    say('  Она отдельно от программы: обновляя стол, папку программы можно заменить целиком. Свои 3D-сцены, если они есть, сначала скопируйте в новую.\n');
  } else if (opts.data) {
    say(`Папка кампании: ${opts.data}`);
    if (kit.made && played()) say('Она новая. Прежняя кампания осталась в папке проекта; как перенести её сюда — docs/guide/updating.md');
  }
  if (kit && kit.added + kit.updated > 0) say(`Способности и предметы из комплекта: новых ${kit.added}, обновлено ${kit.updated}`);
  // the data folder is there now
  record(openLogFile(places().logFile));
  if (began) say('Стол начинается на английском: такой язык у компьютера. Другой выбирают в меню «⋯» на странице ведущего.');
  if (!await choosePort()) return;
  if (ended?.kept) say(`Кампания из архива открыта: прошлый раз это прервалось и закончено сейчас. Что было раньше, лежит в папке ${ended.kept}`);
  let archive = await openArchive(run);
  if (archive?.back) {
    const id = archive.scene('');
    if (id) keepLast(lastScene(), id);
    // a scene named on the command line may be one of the campaign before
    if (!listScenes().includes(opts.scene)) opts.scene = null;
  } else if (!archive) await clearAside(opts.data ?? ROOT).catch(() => {});
  // the lock of the campaign is the server's (server/store/lock.ts), and it comes only once the pages are built: a start
  // clicked twice would build them under the feet of the first
  const startMark = join(places().campaignDir, '.runtime', 'starting.json');
  const started = await takeTurn(startMark);
  if (!started) {
    complain('\n  ▶ Этот стол уже запускается в другом окне, второй раз запускать не нужно. Посмотрите в то окно: оно собирает страницы или ждёт ответа.');
    complain(`  Такого окна нет? Удалите файл ${startMark} и запустите стол снова.\n`);
    process.exitCode = 1;
    return;
  }
  // an update by an archive: what the old folder beside still holds
  const older = dev ? null : olderCopy({ root: ROOT, campaign: places().campaignDir, flat: places().scenesDir });
  if (older) say(`${olderLines(older, { root: ROOT, flat: places().scenesDir }).join('\n')}\n`);
  let scene = await pickScene();
  // behind the GM's own domain its site is the players' link (server/server.mjs), no tunnel
  const wanted = opts.tunnel && !dev && !opts.publicUrl;
  if (wanted) {
    tunnel = startTunnel(port, (url) => {
      link = url;
      tell(current, { link: url });
    }, everywhere(opts.host) ? {} : { home: null });
  }
  const childArgs = [
    ...(dev ? ['--dev'] : []), '--port', String(port),
    ...(opts.host ? ['--host', opts.host] : []), ...(opts.publicUrl ? ['--public-url', opts.publicUrl] : []),
    ...(opts.proxy ? ['--proxy', opts.proxy] : []),
  ];
  let stopping = false;
  const falls = openFalls(join(places().campaignDir, '.runtime', 'falls.json'));
  // a person who starts the table again wants it started; in a container nobody does, and what fell before counts on
  const alone = !dev && !process.stdin.isTTY;
  if (!alone) falls.clear();
  // Ctrl+C, a closed window or a kill of this process: the child is asked to save and exit, and this process follows it
  // (onStopSignal)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      stopping = true;
      falls.clear();
      onStopSignal(current);
    });
  }
  // the last resort when this process ends some other way: a child left behind would hold the port and the campaign
  process.on('exit', () => {
    current?.kill();
    servers.drop();
  });
  /** The recording the last scene handed over when the GM switched; only the next start takes it. */
  let carry = null;
  /** The players' figurines that go to the next scene; one that does not start gives them back by the old one's own file. */
  let party = [];
  /** The scene that ran before a switch: the table goes back to it when the chosen one fails to build or start after all. */
  let previous = null;
  /** Why the table went back to the scene it left: the child started again tells the GM (DND3D_NOTICE). */
  let notice = archive?.notice ?? (ended?.kept ? opened(ended.kept, 0) : '');
  /** The notice tells that all went well. */
  let good = Boolean(archive?.back || ended?.kept);
  /** The mark of the campaign the pages belong to: another after an archive was opened (engine/net/scene-follow.ts). */
  let campaign = archive?.back || ended?.kept ? randomUUID() : '';
  /** Gives the table the campaign before the archive again, until a server has started on the new one. */
  let takeBack = archive?.back ?? null;
  const goBack = async (home) => {
    complain('\nКампания из архива не запустилась. Возвращаю прежнюю.');
    const back = takeBack;
    takeBack = null;
    await back();
    notice = OPENED_BACK;
    campaign = randomUUID();
    good = false;
    scene = listScenes().includes(home) ? home : usual(lastScene(), listScenes());
    previous = null;
    [carry, party] = [null, []];
  };
  /** The scene played before the archive was opened. */
  let home = scene;
  /** When the server fell (`afterChild`), and what it said the last time. */
  let { at: crashes, why: fellWith } = alone ? falls.read() : { at: [], why: '' };
  /** A start that failed counts too: a container would try it again without end. */
  const failedStart = (why) => {
    if (alone) falls.keep([...recent(crashes, Date.now()), Date.now()], why);
  };
  /** Only the first start opens the GM's page: after a change of scene or a fall it is open already. */
  let opening = opensPage(opts);
  if (recent(crashes, Date.now()).length > 0) [notice, good] = [fell(fellWith), false];
  const rest = fallRest(crashes, Date.now());
  if (rest > 0) {
    complain(`\nСервер упал ${CRASHES} раза за ${CRASHES_MS / 60_000} минут. Запущу его снова через ${Math.ceil(rest / 60_000)} мин. Чтобы не ждать, остановите стол и запустите заново.\nЧто было перед этим, записано в ${places().logFile}, ошибки — в ${places().crashLog}`);
    await new Promise((done) => setTimeout(done, rest));
  }
  /**
   * The scene checked for the switch that is under way, and its mark: while the table is away it is read and searched again
   * only when something of it is not as it was then.
   */
  let checked = null;
  for (;;) {
    if (!dev) {
      // one that a server gone meanwhile had asked for may still write a page into the same folder
      hurry([scene]);
      await building;
      try {
        if (checked?.scene !== scene || !same(checked.mark, checkedMark(scene))) await buildScene(scene, { ifNeeded: true });
        checked = null;
      } catch (err) {
        if (takeBack) {
          complain(`\nСцена «${scene}» не собралась: ${plain(err)}`);
          await goBack(home);
          continue;
        }
        if (!previous) {
          failedStart(short(plain(err)));
          throw err;
        }
        complain(`\nСцена «${scene}» не собралась: ${plain(err)}\nВозвращаю «${previous}».`);
        notice = notBuilt(scene, previous, short(plain(err)));
        scene = previous;
        previous = null;
        party = [];
        continue;
      }
    }
    const handed = carry;
    const kid = await servers.take(scene, childArgs, {
      // DND3D_PREPARE: this process builds a scene the child asks for before it closes (`prepare` below)
      DND3D_SERVER_CHILD: '1', DND3D_RUN: run, DND3D_PREPARE: '1', DND3D_CARRY: carry ? JSON.stringify(carry) : '', DND3D_PARTY: party.length ? JSON.stringify(party) : '', DND3D_NOTICE: notice, DND3D_NOTICE_GOOD: good ? '1' : '', DND3D_OPENED: campaign, DND3D_TUNNEL: tunnel ? '1' : wanted ? 'none' : '', DND3D_OPEN: opening ? '1' : '',
    });
    const next = await new Promise((resolve) => {
      let asked = null;
      let wantsArchive = false;
      let ready = false;
      /** What the server said as it fell (server/server.mjs `survive`). */
      let why = '';
      current = kid;
      /** The builds this server waits for, by the number it asked with. */
      const asks = new Map();
      carry = null;
      party = [];
      notice = '';
      good = false;
      kid.on('message', (m) => {
        if (m && typeof m === 'object' && typeof m.fell === 'string') why = short(m.fell);
        if (m && typeof m === 'object' && typeof m.switchTo === 'string') {
          asked = m.switchTo;
          wantsArchive = m.open === true;
          carry = m.carry && typeof m.carry === 'object' ? m.carry : null;
          party = Array.isArray(m.party) ? m.party : [];
        }
        if (m && typeof m === 'object' && (m.lang === 'ru' || m.lang === 'en')) void speakHere(m.lang);
        if (m && typeof m === 'object' && m.ready) {
          ready = true;
          started();
          takeBack = null;
          keepLast(lastScene(), scene);
          if (link) tell(kid, { link });
          if (opening && typeof m.once === 'string') {
            say('  Открываю страницу ведущего в браузере. Чтобы она не открывалась сама, запускайте с ключом --no-open\n');
            openPage(m.once, () => say('  Браузер не открылся сам: откройте ссылку ведущего из этого окна.\n'));
          }
          opening = false;
        }
        // the GM chose another scene: it is built and checked while the child still serves this one, and the child
        // switches only when that went through (server/server.mjs buildBeforeSwitch)
        if (m && typeof m === 'object' && typeof m.prepare === 'string') {
          // one build at a time: a switch asked again after the server stopped waiting must not build into the same
          // output beside the first build
          const ask = { scene: m.prepare, give: new AbortController(), now: new AbortController() };
          asks.set(m.id, ask);
          jobs.add(ask);
          hurry([scene, m.prepare]);
          const onPage = (n, of) => {
            if (!ask.give.signal.aborted) tell(kid, { building: m.id, page: n, of });
          };
          building = building.then(() => prepareScene(m.prepare, { signal: ask.give.signal, now: ask.now.signal, onPage })).then(async ({ error, dropped, mark }) => {
            if (!error && !dropped && !ask.give.signal.aborted) await servers.ready(m.id, childArgs, { DND3D_SERVER_CHILD: '1' });
            asks.delete(m.id);
            jobs.delete(ask);
            checked = error || dropped || ask.give.signal.aborted ? null : { scene: m.prepare, mark };
            if (checked === null) servers.drop(m.id);
            if (dropped) return void say(`\nСборка сцены «${m.prepare}» брошена.`);
            if (error) complain(`\nСцена «${m.prepare}» не собралась:\n${error}`);
            tell(kid, { prepared: m.prepare, id: m.id, error });
          });
        }
        // the GM stays where he is
        if (m && typeof m === 'object' && 'drop' in m) {
          // it may be ready and answered already
          asks.get(m.drop)?.give.abort();
          servers.drop(m.drop);
        }
      });
      kid.on('exit', (code, signal) => {
        current = null;
        for (const ask of asks.values()) ask.give.abort();
        if (asked === null) servers.drop();
        if (takeBack && !ready && code !== 0 && !stopping) return resolve({ start: home, previous: null, failed: false, takeBack: true });
        const then = afterChild({ code, ready, asked, stopping, scene, previous, dev, crashes });
        then.archive = wantsArchive && 'start' in then;
        fellWith = why;
        if (then.crashes || ('exit' in then && then.exit !== 0 && !stopping)) failedStart(why);
        const what = `${code ?? signal}${why ? `: ${why}` : ''}`;
        if (then.crashes) complain(`\nСервер упал (код ${what}). Запускаю сцену «${scene}» снова: раз ${then.crashes.length} из ${CRASHES} за ${CRASHES_MS / 60_000} минут.`);
        if (then.gaveUp) complain(`\nСервер упал (код ${what}) и за ${CRASHES_MS / 60_000} минут поднимался ${CRASHES} раза, больше не запускаю.\nЧто было перед этим, записано в ${places().logFile}, ошибки — в ${places().crashLog}`);
        resolve(then);
      });
    });
    if ('exit' in next) process.exit(next.exit);
    if (next.takeBack) {
      await goBack(next.start);
      continue;
    }
    if (next.archive) {
      home = scene;
      archive = await openArchive(run);
      if (archive?.back) {
        takeBack = archive.back;
        campaign = randomUUID();
      }
      scene = archive?.scene(scene) ?? scene;
      notice = archive?.notice ?? '';
      good = Boolean(archive?.back);
      previous = null;
      continue;
    }
    crashes = next.crashes ?? crashes;
    if (next.crashes) {
      notice = fell(fellWith);
      await new Promise((done) => setTimeout(done, CRASH_WAIT_MS));
    } else if (next.failed) {
      complain(`\nСцена «${scene}» не запустилась. Возвращаю «${next.start}».`);
      notice = notStarted(scene, next.start);
      // the recording the scene before handed over goes on there
      carry = handed;
    } else {
      say(`\nЗапускаю сцену «${next.start}»…`);
    }
    previous = next.previous;
    scene = next.start;
  }
}

if (!MAIN) {
  // imported (a test): nothing starts
} else if (CHILD) {
  child().catch(fail);
} else {
  parent().catch(fail);
}
