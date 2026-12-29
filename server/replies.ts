// The answers over HTTP that are on their way. A browser keeps its connection for the next request, and a server that closes
// waits for every connection a request was on by then: one that came in that very moment held the change of a scene for
// seconds. From `end` on each connection goes with the answer it is on, whole, and not before it. The same with a page's
// WebSocket: a phone that sleeps never answers the goodbye (`hangUp`).

import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

export interface Replies {
  /** The server is about to close: no connection outlives the answer it is on now, or a later one. */
  end(): void;
  /** Resolves when the answers that are ready by now have been handed to the network. */
  sent(): Promise<void>;
}

/** A request with no body to come. Until a body is here, its own handler alone decides when the connection goes. */
const whole = (req: IncomingMessage): boolean =>
  req.complete || (req.headers['transfer-encoding'] === undefined && Number(req.headers['content-length'] ?? 0) === 0);

export function watchReplies(server: Pick<Server, 'prependListener'>): Replies {
  const open = new Map<ServerResponse, IncomingMessage>();
  let ending = false;

  /** Closed on bytes still coming, a connection is reset and the answer lost with it: the rest is read first. */
  const letGo = (req: IncomingMessage): void => {
    if (whole(req)) req.socket.destroySoon();
    else req.once('end', () => req.socket.destroySoon());
  };
  const part = (res: ServerResponse, req: IncomingMessage): void => {
    // the page is told, so that it asks nothing more on this one
    if (whole(req) && !res.headersSent) res.setHeader('Connection', 'close');
    if (res.writableFinished) letGo(req);
    else res.once('finish', () => letGo(req));
  };

  // before the handler, which may answer at once
  server.prependListener('request', (req: IncomingMessage, res: ServerResponse) => {
    open.set(res, req);
    res.once('close', () => open.delete(res));
    if (ending) part(res, req);
  });
  return {
    end() {
      if (ending) return;
      ending = true;
      for (const [res, req] of open) part(res, req);
    },
    async sent() {
      await Promise.all([...open.keys()].filter((res) => res.writableEnded && !res.writableFinished)
        .map((res) => new Promise<void>((done) => {
          res.once('finish', done);
          res.once('close', done);
        })));
    },
  };
}

/** What of a `ws` WebSocket is asked here. */
interface Link { readyState: number; bufferedAmount: number; terminate(): void }
/** `ws`: the goodbye was said, and the other side has not answered it. */
const CLOSING = 2;
/** A page that is awake answers the goodbye in one trip there and back. */
export const GOODBYE_MS = 400;
const LOOK_MS = 50;

/** The WebSockets of all pages, taken before Socket.IO closes and forgets them. */
export const linksOf = (io: { engine: unknown }): Link[] =>
  Object.values((io.engine as { clients?: Record<string, { transport?: { socket?: Link } }> }).clients ?? {}).flatMap((c) => c.transport?.socket ?? []);

/** Ends the links that were told goodbye and stay silent; one with something still to send keeps its time. `over`: the server has closed. */
export async function hangUp(links: Link[], over: Promise<unknown>): Promise<void> {
  let done = false;
  void over.then(() => (done = true), () => (done = true));
  for (let ms = GOODBYE_MS; !done && links.length > 0; ms = LOOK_MS) {
    await sleep(ms, undefined, { ref: false });
    links = links.filter((l) => {
      if (l.readyState !== CLOSING || l.bufferedAmount > 0) return l.readyState <= CLOSING;
      l.terminate();
      return false;
    });
  }
}
