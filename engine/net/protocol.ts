import { io, type Socket } from 'socket.io-client';
import { lang } from '../../shared/i18n.ts';
import { PROTOCOL } from '../../shared/protocol.ts';
import { starter } from '../../shared/starter.ts';
import { curtain } from './scene-curtain.ts';
import { checkScene, elsewhere, sceneLink } from './scene-follow.ts';
import type { ClientEvents, HandshakeAuth, ServerEvents } from '../../shared/protocol.ts';

export { PROTOCOL } from '../../shared/protocol.ts';
export type * from '../../shared/protocol.ts';
export type { Settings } from '../../shared/model.ts';

export type SessionSocket = Socket<ServerEvents, ClientEvents>;

/**
 * The server grants 'gm' only together with the GM key cookie; a player page in the GM's browser stays a player.
 * With `autoConnect: false` the socket waits for `connect()`, so a page can wire everything before the name is known.
 */
export function connect(role: 'player' | 'gm', name = '', o: { autoConnect?: boolean } = {}): SessionSocket {
  const auth: HandshakeAuth = { role, name, protocol: PROTOCOL };
  const socket: SessionSocket = io({ transports: ['websocket', 'polling'], auth, autoConnect: o.autoConnect ?? true });
  // called before the listeners of the event: the starter content of the table in the language of this page
  if (lang() !== 'ru') socket.onAny((_event, ...args: unknown[]) => args.forEach(starter.fill));
  socket.on('scene', checkScene);
  socket.on('scene:leave', (title, what) => curtain.raise(title, what));
  // before the table takes it: the figurines are of a scene this page does not show
  socket.on('snapshot', (s) => {
    if (elsewhere(s.scene)) curtain.raise(undefined, undefined, true);
  });
  socket.on('connect', () => sceneLink(true));
  socket.on('disconnect', () => sceneLink(false));
  return socket;
}

/** Run `fn` when the server clock reaches `at`; skip it if that moment is long gone. */
export function runAt(at: number, offset: number, fn: () => void): void {
  const delay = at - (Date.now() + offset);
  if (delay < -3000) return;
  window.setTimeout(fn, Math.max(0, delay));
}
