// The build of a scene in a process of its own, for a change of scene the GM may call off («Остаться здесь»): a build of
// Vite cannot be stopped from inside. A page being written is written to its end first, since the table may be playing out
// of the same files: every 2D scene is served from one build. On Windows this process ends together with the one that started it,
// wherever it is; then the mark of tools/build.mjs (`unfinished`) says that the page is no whole one, and the next start builds it.

import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openLogFile } from '../server/log-file.mjs';
import { record } from '../server/window.mjs';
import { tableLanguage } from './first-language.mjs';
import { isMain } from './main.mjs';
import { places, settleData } from './paths.mjs';
import { PLAIN_TOLD } from './squeeze.mjs';
import { speakHere } from './tool-words.mjs';

/** How long a build given up may take to write the page it is at. */
const DROP_MS = 120_000;

/** An error's text without its stack. */
export const plain = (err) => String(err?.message ?? err).split('\n').filter((l) => !/^\s+at /.test(l)).join('\n');

/**
 * Builds a scene when its pages are not built yet. `onPage`: it is at page `n` of `of`. `signal`: nobody waits for it any more.
 * @param {string} name
 * `now`: it must be gone at once, with its page half written: tools/build.mjs builds such a page anew.
 * @param {{ onPage?: (n: number, of: number) => void, signal?: AbortSignal, now?: AbortSignal, script?: string, graceMs?: number }} [o]
 * @returns {Promise<{ error: string | null, dropped: boolean }>} once its process is gone; never rejects
 */
export function buildApart(name, { onPage = () => {}, signal, now, script = fileURLToPath(import.meta.url), graceMs = DROP_MS } = {}) {
  if (signal?.aborted) return Promise.resolve({ error: null, dropped: true });
  return new Promise((resolve) => {
    let error;
    let timer;
    const kid = fork(script, [name], { stdio: 'inherit' });
    const drop = () => {
      if (kid.connected) kid.send({ drop: true }, () => {});
      timer = setTimeout(() => kid.kill(), graceMs);
    };
    const cut = () => void kid.kill();
    signal?.addEventListener('abort', drop, { once: true });
    now?.addEventListener('abort', cut, { once: true });
    if (now?.aborted) cut();
    const end = (why) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', drop);
      now?.removeEventListener('abort', cut);
      const dropped = signal?.aborted === true;
      resolve({ error: dropped ? null : error === undefined ? why : error, dropped });
    };
    kid.on('message', (m) => {
      if (typeof m?.page === 'number') onPage(m.page, m.of);
      if (m?.plainTold === true) process.env[PLAIN_TOLD] = '1';
      if (m && 'error' in m) error = m.error;
    });
    kid.once('error', (err) => end(plain(err)));
    kid.once('exit', (code, sign) => end(`сборка прервалась (код ${code ?? sign})`));
  });
}

/** The process of `buildApart`: runs `build` (tools/build.mjs `buildScene`) and says how it goes. */
export async function runBuild(name, build) {
  let writing = false;
  let dropped = false;
  const drop = () => {
    dropped = true;
    if (!writing) process.exit(0);
  };
  process.on('message', (m) => {
    if (m?.drop === true) drop();
  });
  // tools/run.mjs is gone; Windows ends this process before it hears of it
  process.on('disconnect', drop);
  let error = null;
  try {
    await build(name, {
      ifNeeded: true,
      page: (n, of) => process.connected && process.send({ page: n, of }),
      writing(on) {
        writing = on;
        if (!on && dropped) process.exit(0);
      },
    });
  } catch (err) {
    error = plain(err) || 'ошибка сборки';
  }
  if (!process.connected) process.exit(0);
  process.send({ error, plainTold: process.env[PLAIN_TOLD] !== undefined }, () => process.exit(0));
}

if (isMain(import.meta.url)) {
  settleData();
  await speakHere(tableLanguage(places().campaignDir));
  record(openLogFile(places().logFile));
  const { buildScene } = await import('./build.mjs');
  await runBuild(process.argv[2], buildScene);
}
