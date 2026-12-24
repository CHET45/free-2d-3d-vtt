// A Chrome with no window for the tools that look at real pages (frame-bench.mjs, smoke.mjs): where it lies, how it is
// started and ended. It is spoken to over its own protocol, so nothing has to be installed for it.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PLACES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** The browser of this computer: the one CHROME names, else one in a usual place; undefined when there is none. */
export const findChrome = () => PLACES.find((p) => p && existsSync(p));

/** Starts it on a profile of its own, a folder that is not there yet. */
export const startChrome = (chrome, profile, flags = []) => spawn(chrome, [
  '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--mute-audio',
  '--force-device-scale-factor=1', ...flags, 'about:blank',
], { stdio: 'ignore' });

/** Where a Chrome just started listens: its port, and the address of the browser as a whole. */
export async function devtoolsOf(profile, seconds = 30) {
  const file = join(profile, 'DevToolsActivePort');
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) {
    const [port, path] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
    if (port && path) return { port: Number(port), browser: `ws://127.0.0.1:${port}${path.trim()}` };
  }
  throw new Error('Chrome did not start');
}

/** Ends a program the tool started and waits until it is gone: its folder is taken away next. */
export const end = (child) => new Promise((done) => {
  if (child.exitCode !== null || child.signalCode !== null) return done();
  // the table asks its server to save and gives it eight seconds (tools/run.mjs)
  const late = setTimeout(done, 10_000);
  child.once('exit', () => {
    clearTimeout(late);
    done();
  });
  // the table keeps its server, and Chrome its pages, in processes of their own: on Windows they would outlive it
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else child.kill();
});
