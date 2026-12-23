// One entry point for start.cmd and dev.cmd: picks the scene, builds it when needed and starts the server.
//
//   node tools/run.mjs [scene] [--dev] [--tunnel] [--port 3000] [--host 127.0.0.1] [--public-url https://игра.example.org]
//                      [--data D:\my-table]
//
// `--host`: the address to listen on (by default every address, in dev mode this computer only). `--public-url`: the
// site of the GM's own domain in front of the server (docs/reverse-proxy.md); it becomes the players' link and no tunnel
// starts. `--data`: one folder outside the project with the campaign, the GM's scenes and key (tools/data-folder.mjs);
// the environment variable VTT_DATA says the same.
//
// The server runs in a child process: when the GM moves the table to another scene (console section «Сцены») the
// child first has this process build and check the other scene while it still serves; a scene that fails is refused
// and the table stays. Otherwise the child saves and exits with SWITCH_EXIT, and this process starts the other scene
// on the same port. The Cloudflare tunnel belongs to this process, so the players' link survives a change of scene.

import { fork } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { dataFolder, played, prepareData } from './data-folder.mjs';
import { firstLanguage, languageOf, tableLanguage } from './first-language.mjs';
import { chosen, fresh, keepLast, titleOf, usual } from './last-scene.mjs';
import { isMain } from './main.mjs';
import { DATA_ENV, places } from './paths.mjs';
import { nodeVersionProblem } from './node-version.mjs';
import { complain, say, speak, words } from '../server/window.mjs';

/** Started as a program (start.cmd, dev.cmd, the fork below), not imported. */
const MAIN = isMain(import.meta.url);
const tooOld = MAIN && nodeVersionProblem();
if (tooOld) {
  console.error(`\n${tooOld}`);
  process.exit(1);
}
// what loads TypeScript comes only after the word about the version
const { buildScene } = await import('./build.mjs');
const { findScene, listScenes } = await import('./config.mjs');
const { SWITCH_EXIT, devAddressProblem, publicOrigin, startServer, startTunnel } = await import('../server/server.mjs');

/** The scene played last: the answer Enter gives next time. */
const lastScene = () => join(places().stateDir, 'last.txt');

/** Options that take the next argument as their value. */
const VALUED = ['--port', '--host', '--public-url', '--data'];

/**
 * The command line. `scene`: null when none is named (the parent asks). `host`, `publicUrl`: null by default, which
 * keeps the server as it was before these options; `publicUrl` is the site's origin. `data`: the data folder, null for
 * the project's own places. Throws on a value that is missing or not a site, on a data folder inside the project, and on dev mode asked to serve the network (devAddressProblem of server/server.mjs).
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
  const host = valueOf('--host') ?? null;
  const url = valueOf('--public-url');
  const data = valueOf('--data') ?? (env[DATA_ENV]?.trim() || null);
  const opts = {
    scene: argv.find((a, i) => !a.startsWith('--') && !VALUED.includes(argv[i - 1])) ?? null,
    dev: argv.includes('--dev'),
    tunnel: argv.includes('--tunnel'),
    port: (portAt >= 0 && Number(argv[portAt + 1])) || Number(env.PORT) || 3000,
    host,
    publicUrl: url === undefined ? null : publicOrigin(url),
    data: data === null ? null : dataFolder(data),
  };
  const devProblem = devAddressProblem(opts);
  if (devProblem) throw new Error(devProblem);
  return opts;
}

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (err) {
  opts = null;
  // reported where the program starts (below); a test that imports this module has other arguments
  if (MAIN) {
    await speak(languageOf());
    complain(`\n${err.message}`);
    process.exit(1);
  }
}
// from here on every module and the server child ask tools/paths.mjs, which reads this
if (opts?.data && MAIN) process.env[DATA_ENV] = opts.data;
const port = opts?.port ?? 3000;
const dev = opts?.dev ?? false;
const CHILD = process.env.DND3D_SERVER_CHILD === '1';
/** How long the server child gets to save and exit when asked; it closes within about 3 s. */
const STOP_GRACE_MS = 8_000;
/** Parent: the players' tunnel (null without one), its link and the server running now. */
let tunnel = null;
let link = null;
let current = null;
/** Parent: the build of a scene the child asked for, the next one waits for it. Never rejects. */
let building = Promise.resolve(null);

async function pickScene() {
  if (opts.scene) return opts.scene;
  const scenes = listScenes();
  if (!scenes.length) throw new Error('В папке scenes нет ни одной сцены. Создайте: new-scene.cmd');
  if (scenes.length === 1) return scenes[0];
  const first = fresh(lastScene(), scenes);
  if (first) return first;
  const byEnter = usual(lastScene(), scenes);
  // a container, a service: nobody is there to answer
  if (!process.stdin.isTTY) return byEnter;
  const title = (id) => titleOf(findScene(id).folder, id);
  say('Какую сцену запустить?');
  scenes.forEach((s, i) => {
    say(`  ${i + 1}. ${title(s) === s ? s : `${title(s)} (${s})`}`);
  });
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(words(`Номер (Enter — ${title(byEnter)}): `)));
  rl.close();
  return chosen(answer, scenes, byEnter);
}

/** An error's text without its stack. */
const plain = (err) => String(err?.message ?? err).split('\n').filter((l) => !/^\s+at /.test(l)).join('\n');

/** For a toast: one line, not a page of it. */
const short = (text) => {
  const line = text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();
  return line.length > 300 ? `${line.slice(0, 300)}…` : line;
};

const fail = (err) => {
  complain(`\n${err?.code === 'EADDRINUSE' ? `Порт ${port} занят: сервер уже запущен в другом окне? Или укажите другой: --port 3001` : plain(err)}`);
  process.exit(1);
};

/** The child: one scene's server, as before. */
async function child() {
  const { scene, host, publicUrl } = opts;
  await speak(tableLanguage(places().campaignDir));
  // the session the scene before was recording, handed down by the parent: recording goes on here
  let carry;
  try {
    carry = process.env.DND3D_CARRY ? JSON.parse(process.env.DND3D_CARRY) : undefined;
  } catch {
    carry = undefined;
  }
  await startServer({ scene, port, dev, host, publicUrl, tunnel: false, tunnelAhead: process.env.DND3D_TUNNEL === '1', carry, notice: process.env.DND3D_NOTICE || undefined });
  process.send?.({ ready: true });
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
    if (kid.connected) kid.send({ stop: true });
  });
}

/**
 * What the parent does when the server child exits: start the scene the GM moved the table to; go back to the scene
 * before when the new one ended before it was ready (the campaign held by another server or written by a newer engine,
 * server/store/owned.ts and lock.ts, or any other failed start); else end with the child's code.
 * @param {{ code: number | null, ready: boolean, asked: string | null, stopping: boolean, scene: string, previous: string | null }} o
 * @returns {{ start: string, previous: string | null, failed: boolean } | { exit: number }}
 */
export function afterChild({ code, ready, asked, stopping, scene, previous }) {
  if (stopping) return { exit: code ?? 0 };
  if (code === SWITCH_EXIT && asked) return { start: asked, previous: scene, failed: false };
  if (!ready && code !== 0 && previous) return { start: previous, previous: null, failed: true };
  return { exit: code ?? 0 };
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

/** The parent: keeps the tunnel and restarts the server on the scene the GM chose. */
async function parent() {
  let began = false;
  if (opts.data) {
    const { made, added, updated } = prepareData(opts.data);
    began = await firstLanguage(places().campaignDir);
    await speak(tableLanguage(places().campaignDir));
    say(`Папка данных: ${opts.data}`);
    if (made && played()) say('Она новая. Прежняя кампания осталась в папке проекта; как перенести её сюда — docs/guide/updating.md');
    if (added + updated > 0) say(`Способности и предметы из комплекта: новых ${added}, обновлено ${updated}`);
  } else {
    began = await firstLanguage(places().campaignDir);
    await speak(tableLanguage(places().campaignDir));
  }
  if (began) say('Стол начинается на английском: такой язык у компьютера. Другой выбирают в «Настройках».');
  let scene = await pickScene();
  const childArgs = [
    ...(dev ? ['--dev'] : []), '--port', String(port),
    ...(opts.host ? ['--host', opts.host] : []), ...(opts.publicUrl ? ['--public-url', opts.publicUrl] : []),
  ];
  let stopping = false;
  // Ctrl+C, a closed window or a kill of this process: the child is asked to save and exit, and this process follows it
  // (onStopSignal)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      stopping = true;
      onStopSignal(current);
    });
  }
  // the last resort when this process ends some other way: a child left behind would hold the port and the campaign
  process.on('exit', () => current?.kill());
  /** The recording the last scene handed over when the GM switched; only the next start takes it. */
  let carry = null;
  /** The scene that ran before a switch: the table goes back to it when the chosen one fails to build or start after all. */
  let previous = null;
  /** Why the table went back to the scene it left: the child started again tells the GM (DND3D_NOTICE). */
  let notice = '';
  for (;;) {
    if (!dev) {
      try {
        await buildScene(scene, { ifNeeded: true });
      } catch (err) {
        if (!previous) throw err;
        complain(`\nСцена «${scene}» не собралась: ${plain(err)}\nВозвращаю «${previous}».`);
        notice = `Сцена «${scene}» не собралась, стол вернулся на «${previous}»: ${short(plain(err))}`;
        scene = previous;
        previous = null;
        continue;
      }
    }
    const handed = carry;
    const next = await new Promise((resolve) => {
      let asked = null;
      let ready = false;
      const kid = fork(fileURLToPath(import.meta.url), [scene, ...childArgs], {
        // DND3D_PREPARE: this process builds a scene the child asks for before it closes (`prepare` below)
        env: { ...process.env, DND3D_SERVER_CHILD: '1', DND3D_PREPARE: '1', DND3D_CARRY: carry ? JSON.stringify(carry) : '', DND3D_NOTICE: notice, DND3D_TUNNEL: tunnel ? '1' : '' },
        stdio: 'inherit',
      });
      current = kid;
      carry = null;
      notice = '';
      kid.on('message', (m) => {
        if (m && typeof m === 'object' && typeof m.switchTo === 'string') {
          asked = m.switchTo;
          carry = m.carry && typeof m.carry === 'object' ? m.carry : null;
        }
        if (m && typeof m === 'object' && m.ready) {
          ready = true;
          keepLast(lastScene(), scene);
          if (link && kid.connected) kid.send({ link });
        }
        // the GM chose another scene: it is built and checked while the child still serves this one, and the child
        // switches only when that went through (server/server.mjs buildBeforeSwitch)
        if (m && typeof m === 'object' && typeof m.prepare === 'string') {
          // one build at a time: a switch asked again after the server stopped waiting must not build into the same
          // output beside the first build
          building = building.then(() => buildScene(m.prepare, { ifNeeded: true })).then(() => null, (err) => plain(err) || 'ошибка сборки').then((error) => {
            if (error) complain(`\nСцена «${m.prepare}» не собралась:\n${error}`);
            if (kid.connected) kid.send({ prepared: m.prepare, id: m.id, error });
          });
        }
      });
      kid.on('exit', (code) => {
        current = null;
        resolve(afterChild({ code, ready, asked, stopping, scene, previous }));
      });
    });
    if ('exit' in next) process.exit(next.exit);
    if (next.failed) {
      complain(`\nСцена «${scene}» не запустилась. Возвращаю «${next.start}».`);
      notice = `Сцена «${scene}» не запустилась, стол вернулся на «${next.start}». Причина — в окне сервера.`;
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
  // behind the GM's own domain its site is the players' link (server/server.mjs), no tunnel
  if (opts.tunnel && !dev && !opts.publicUrl) {
    tunnel = startTunnel(port, (url) => {
      link = url;
      if (current?.connected) current.send({ link: url });
    });
  }
  parent().catch(fail);
}
