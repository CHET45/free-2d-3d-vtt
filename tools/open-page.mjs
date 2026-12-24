// Opens the GM's page in the browser once the table is up. The address it is given holds no key: a command line is
// seen by every program of the computer, so the server makes a pass that works once (`once` of server/server.mjs).

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Whether the page opens by itself: only for a person who started a game at the window of this computer. A service, a
 * container, a check, another program (no terminal), a far computer (ssh) and a table behind its own site get no browser.
 */
export function opensPage({ open, dev, publicUrl }, {
  tty = process.stdout.isTTY === true, env = process.env, platform = process.platform, container = existsSync('/.dockerenv'),
} = {}) {
  if (!open || dev || publicUrl || !tty || container) return false;
  if (env.CI || env.SSH_CONNECTION || env.SSH_TTY) return false;
  return platform === 'win32' || platform === 'darwin' || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
}

/** The program that opens an address in the browser of the computer. No shell stands between. */
export function browserCommand(url, platform = process.platform, env = process.env) {
  if (platform === 'win32') return [join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]];
  return [platform === 'darwin' ? 'open' : 'xdg-open', [url]];
}

/** `failed`: no browser came; the link in the window is there all the same. */
export function openPage(url, failed, run = spawn) {
  const [program, args] = browserCommand(url);
  let told = false;
  const tell = () => {
    if (!told) failed();
    told = true;
  };
  try {
    const kid = run(program, args, { detached: true, stdio: 'ignore' });
    kid.once('error', tell);
    kid.once('exit', (code) => code && tell());
    kid.unref();
  } catch {
    tell();
  }
}
