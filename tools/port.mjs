// The port of the table, settled before anything is built and before the tunnel leads to it: the next free one when the
// usual is another program's, a clear word when the same table already runs.

import net from 'node:net';
import { loopback } from '../server/server.mjs';

/** How many ports after the usual one are tried. */
const NEXT = 20;
/** How long a table that is being closed may still hold its port and its campaign. */
const CLOSING_MS = 4_000;
/** Something that listens on this computer answers at once; a refusal takes longer on some of them. */
const ANSWER_MS = 500;

const answers = (port, host) => new Promise((resolve) => {
  const socket = net.connect({ port, host });
  const done = (yes) => {
    clearTimeout(timer);
    socket.destroy();
    resolve(yes);
  };
  const timer = setTimeout(() => done(false), ANSWER_MS);
  socket.once('connect', () => done(true));
  socket.once('error', () => done(false));
});

const refused = (port, host) => new Promise((resolve) => {
  const probe = net.createServer();
  // EACCES: a port the system keeps to itself
  probe.once('error', (e) => resolve(e.code === 'EADDRINUSE' || e.code === 'EACCES'));
  probe.listen(port, host, () => probe.close(() => resolve(false)));
});

/**
 * Whether the table cannot have this port. `host`: the address it listens on. Windows lets a second program listen on a
 * port when the first holds it for another address, and `localhost` then leads to the first: so it is asked too.
 */
export async function portTaken(port, host = '0.0.0.0') {
  const local = host === '0.0.0.0' || host === '::' || loopback(host);
  if (local && (await Promise.all([answers(port, '127.0.0.1'), answers(port, '::1')])).includes(true)) return true;
  return refused(port, host);
}

/**
 * Where the table goes. `fixed`: the port was given by hand or stands behind a site, so the players' links hold it and no
 * other will do. `held()` names the server that has this campaign open (server/store/lock.ts `heldBy`), or null.
 * @returns {Promise<{ port: number } | { running: { port: number, host?: string } } | { taken: number }>}
 */
export async function settlePort({ port, fixed, held, taken, closingMs = CLOSING_MS, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  for (let waited = 0; ; waited += 250) {
    const running = await held();
    // a holder without a port is no table (tools/campaign.mjs): the server says who it is
    const same = typeof running?.port === 'number' && running.port > 0;
    if (!same && !await taken(port)) return { port };
    if (waited < closingMs) {
      await wait(250);
      continue;
    }
    if (same) return { running };
    if (fixed) return { taken: port };
    for (let next = port + 1; next <= Math.min(port + NEXT, 65_535); next++) if (!await taken(next)) return { port: next };
    return { taken: port };
  }
}
