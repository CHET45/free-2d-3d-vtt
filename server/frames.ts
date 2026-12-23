// How much of one frame the transport reads before it cuts a link, per connection. Engine.IO has one limit for the
// whole server (`maxHttpBufferSize`): it is set to the GM's (`LIMITS.frameBytes.gm`, the sight geometry in one frame),
// and every connection starts at the open cap (`LIMITS.frameBytes.open`) until the table knows it is an authenticated
// GM socket, which `grant` raises. So a socket that has not joined, a player or a spectator can make the server buffer
// no more than before the GM's frame grew.
//
// Engine.IO gives no per-connection limit, so this sets the transport's own: the polling transport's
// `maxHttpBufferSize` (public), and the `ws` receiver's `_maxPayload` of a WebSocket (private to `ws` 8; the receiver
// checks it against the length in a frame's header, before reading the payload) with the `_maxPayload` of its
// `permessage-deflate`, which stops a squeezed message while it unfolds (a small frame may unfold to megabytes). A WebSocket that upgrades a polling
// session is capped when Engine.IO hands it to the session (`_maybeUpgrade`, private to Engine.IO 6), before its first
// frame is read, not at the probe.
//
// Fail closed: `frameSelfCheck` looks for both hooks at start (the `ws` receiver through a loopback socket that must be
// cut by a lowered `_maxPayload`, and Engine.IO's `_maybeUpgrade`). If either is missing, the server keeps one cap
// (`LIMITS.frameBytes.whole`) for everyone, the GM too (a sight geometry over it is then refused, and the log says why), and `grant` does nothing.
// A transport whose cap still cannot be set while running is closed, unless it is granted the server's whole limit.

import { createRequire } from 'node:module';
import type { Server } from 'socket.io';
import { LIMITS } from '../shared/limits.ts';

interface Receiver {
  _maxPayload?: unknown;
  /** The squeezing the link agreed on: it has a limit of its own for what a message unfolds to. */
  _extensions?: { 'permessage-deflate'?: { _maxPayload?: unknown } };
}

interface TransportLike {
  name?: string;
  maxHttpBufferSize?: number;
  socket?: { _receiver?: Receiver };
  close?(): void;
}

interface ConnLike {
  transport: unknown;
  _maybeUpgrade?: (transport: unknown) => unknown;
}

export interface FrameCaps {
  /** The most one frame of this connection may hold from now on (an authenticated GM: `LIMITS.frameBytes.gm`). */
  grant(conn: unknown, bytes: number): void;
}

/** The `ws` and Engine.IO that socket.io runs here (not some other copy). */
function engineModules(): { ws: { WebSocketServer: new (o: object) => unknown; WebSocket: new (url: string, o?: object) => unknown }; engine: { Socket: { prototype: object } } } {
  const req = createRequire(import.meta.url);
  const sio = createRequire(req.resolve('socket.io'));
  const engineAt = sio.resolve('engine.io');
  return { ws: createRequire(engineAt)('ws'), engine: sio('engine.io') };
}

/**
 * Whether the per-connection caps can work with the `ws` and Engine.IO installed: null when they can, else why not.
 * A loopback WebSocket on 127.0.0.1 whose server side lowers `_maxPayload` must be cut (1009) by a larger message,
 * and so must one that takes squeezed messages.
 */
export function frameSelfCheck(): Promise<string | null> {
  // the installed modules do not change while the process runs: once per process
  return (checked ??= selfCheck());
}
let checked: Promise<string | null> | null = null;

async function selfCheck(): Promise<string | null> {
  let mods;
  try {
    mods = engineModules();
  } catch (e) {
    return `ws или engine.io не найдены (${e instanceof Error ? e.message : String(e)})`;
  }
  if (typeof (mods.engine.Socket.prototype as ConnLike)._maybeUpgrade !== 'function') return 'нет Socket._maybeUpgrade в engine.io';
  type Ev = { on(ev: string, fn: (...a: unknown[]) => void): void; once(ev: string, fn: (...a: unknown[]) => void): void };
  const wss = new mods.ws.WebSocketServer({ host: '127.0.0.1', port: 0, maxPayload: 1_000_000, perMessageDeflate: true }) as Ev & {
    address(): { port: number }; close(): void;
  };
  try {
    await new Promise<void>((resolve, reject) => {
      wss.once('listening', () => resolve());
      wss.once('error', (e) => reject(e));
    });
    // a plain message is stopped by the receiver's limit, a squeezed one by the limit of what it unfolds to
    for (const squeezed of [false, true]) {
      const why = await new Promise<string | null>((resolve) => {
        const done = setTimeout(() => resolve('проверка предела ws не завершилась'), 3000);
        wss.once('connection', (raw) => {
          // the cut is expected: ws reports it as an error of the server side
          (raw as Ev).on('error', () => {});
          const r = (raw as TransportLike['socket'])?._receiver;
          const at = squeezed ? r?._extensions?.['permessage-deflate'] : r;
          if (!at || typeof at._maxPayload !== 'number') {
            clearTimeout(done);
            resolve(`нет _maxPayload у ${squeezed ? 'сжатия (permessage-deflate)' : '_receiver'} WebSocket из ws`);
            return;
          }
          at._maxPayload = 16;
        });
        const client = new mods.ws.WebSocket(`ws://127.0.0.1:${wss.address().port}`, {
          perMessageDeflate: squeezed && { threshold: 0 },
        }) as Ev & { send(d: string): void; close(): void };
        client.on('error', () => {});
        client.once('open', () => client.send('x'.repeat(64)));
        client.once('close', (code) => {
          clearTimeout(done);
          resolve(code === 1009 ? null : `уменьшенный _maxPayload не оборвал соединение (код ${String(code)})`);
        });
      });
      if (why !== null) return why;
    }
    return null;
  } catch (e) {
    return `проверка предела ws не удалась (${e instanceof Error ? e.message : String(e)})`;
  } finally {
    wss.close();
  }
}

/**
 * The caps over the connections of `io`. `problem`: what `frameSelfCheck` found; when it is not null the server was
 * made with one cap for everyone, and nothing is raised.
 */
export function capFrames(io: Server, log: (line: string) => void, problem: string | null = null): FrameCaps {
  if (problem !== null) {
    log(`Предел кадра по соединениям не работает (${problem}): всем соединениям, и ведущему, оставлен предел ${LIMITS.frameBytes.whole} байт; геометрия обзора больше него не будет принята`);
    return { grant() {} };
  }
  const caps = new WeakMap<object, number>();
  let warned = false;
  const apply = (raw: unknown, bytes: number): void => {
    const t = raw as TransportLike;
    if (t.name === 'polling') {
      t.maxHttpBufferSize = bytes;
      return;
    }
    const receiver = t.socket?._receiver;
    if (t.name === 'websocket' && receiver && typeof receiver._maxPayload === 'number') {
      const unfolds = receiver._extensions?.['permessage-deflate'];
      if (!unfolds || typeof unfolds._maxPayload === 'number') {
        receiver._maxPayload = bytes;
        if (unfolds) unfolds._maxPayload = bytes;
        return;
      }
    }
    if (!warned) {
      warned = true;
      log(`Предел кадра для соединения ${t.name ?? '?'} не установлен: такие соединения закрываются, кроме ведущего`);
    }
    // fail closed: a transport left at the server's whole limit is closed unless that limit is granted to it
    if (bytes < LIMITS.frameBytes.gm) t.close?.();
  };
  const grant = (raw: unknown, bytes: number): void => {
    const conn = raw as ConnLike;
    caps.set(conn as object, bytes);
    apply(conn.transport, bytes);
  };
  io.engine.on('connection', (raw: unknown) => {
    const conn = raw as ConnLike;
    grant(conn, LIMITS.frameBytes.open);
    // a polling session that upgrades: the WebSocket is capped when it is handed over, before its first frame
    const upgrade = conn._maybeUpgrade;
    if (typeof upgrade === 'function') {
      conn._maybeUpgrade = function (this: unknown, transport: unknown) {
        apply(transport, caps.get(conn as object) ?? LIMITS.frameBytes.open);
        return upgrade.call(this, transport);
      };
    }
  });
  return { grant };
}
