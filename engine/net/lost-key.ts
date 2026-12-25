// A flat map opens by the personal key alone, and is asked for before the page connects. A page whose key was sent to it
// and never came (engine/net/player-link.ts, server/identity.ts `owedTo`) has none: the link, which knows the browser of a
// name, gives it again. So a page the map refused asks there once, under the name kept here, before it asks for a link.

import { keepKey } from './player-key.ts';
import type { SessionSocket } from './protocol.ts';

/** How long the server may stay silent: the card of the missing link must not wait for it for ever. */
const PATIENCE_MS = 20_000;
/** A full or busy table is asked again, as the page's own link does. */
const AGAIN_MS = 5_000;

/** Whether the map is worth asking for again: the key came and is kept, or the table admits by names now. Closes the link. */
export function askKeyAgain(socket: SessionSocket, patience = PATIENCE_MS): Promise<boolean> {
  return new Promise((resolve) => {
    let over = false;
    const end = (found: boolean): void => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      // the answer that the key is kept goes out before the link closes
      setTimeout(() => socket.disconnect(), 0);
      resolve(found);
    };
    const timer = setTimeout(() => end(false), patience);
    socket.on('key', (key, kept?: () => void) => {
      keepKey(key);
      kept?.();
      end(true);
    });
    socket.on('snapshot', ({ you }) => {
      if (you.keyed !== true) end(true);
    });
    socket.on('connect_error', (err) => {
      if (err?.message === 'busy' || err?.message === 'full') setTimeout(() => { if (!over) socket.connect(); }, AGAIN_MS);
      // no answer at all is tried again by the link itself
      else if (['key', 'protocol', 'forbidden'].includes(err?.message)) end(false);
    });
    socket.connect();
  });
}
