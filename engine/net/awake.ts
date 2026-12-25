// A phone or a tablet at the table, a player's or the GM's: the screen stays lit while the page is open and linked, and a page that comes back to
// the front asks the server at once whether the link still lives. A phone cuts the socket of a page in the background
// without telling it, and the page would say «На связи» for up to 45 s more.

import { curtain } from './scene-curtain.ts';

/** What the browser gives for the screen; none in an old browser and over plain http (a phone at `http://192.168…`). */
export interface ScreenLock { request(type: 'screen'): Promise<{ release(): Promise<void>; addEventListener?(type: 'release', fn: () => void): void }> }

export interface AwakeEnv {
  lock: ScreenLock | undefined;
  visible(): boolean;
}

/** `sync(on)`: whether the screen is to stay lit now; called again after every return to the page, when the browser has let go. */
export function createAwake(env: AwakeEnv): { sync(on: boolean): void } {
  let wanted = false;
  let held: { release(): Promise<void> } | null = null;
  let asking = false;

  async function ask(): Promise<void> {
    if (!env.lock || asking || held !== null || !wanted || !env.visible()) return;
    asking = true;
    try {
      const got = await env.lock.request('screen');
      held = got;
      got.addEventListener?.('release', () => {
        if (held === got) held = null;
      });
    } catch {
      // a phone low on power refuses: the screen goes out as it always did, the next return asks again
    } finally {
      asking = false;
    }
    if (!wanted) letGo();
  }
  function letGo(): void {
    const was = held;
    held = null;
    was?.release().catch(() => {});
  }
  return {
    sync(on) {
      wanted = on;
      if (on) void ask();
      else letGo();
    },
  };
}

export interface ReturnLink {
  connected: boolean;
  id?: string;
  /** Resolves when the server answers; rejects when it did not in time. */
  ping(): Promise<unknown>;
  /** Drops the link and makes it anew: a fresh snapshot follows. */
  renew(): void;
}

/** One question at a return to the page: no answer over the same link, and the link is made anew. */
export async function checkReturn(link: ReturnLink, answered: () => void = () => {}): Promise<void> {
  if (!link.connected) return;
  const id = link.id;
  try {
    await link.ping();
    answered();
  } catch {
    if (link.connected && link.id === id) link.renew();
  }
}

/** How long a returning page waits for the server's answer before it makes the link anew, ms. */
export const RETURN_MS = 3_000;

/** What `keepAwake` needs of a page's link: the socket.io client of engine/net/socket.ts, or a stand-in. */
export interface AwakeSocket {
  readonly connected: boolean;
  readonly id?: string;
  timeout(ms: number): { emitWithAck(event: 'time'): Promise<unknown> };
  disconnect(): { connect(): unknown };
}

/**
 * The page's screen stays lit while `live()` says the table is linked (call the returned function when that may have
 * changed), and a page that comes back to the front asks at once whether its link still lives; `answered` hears the
 * answer (the server clock measures itself again).
 */
export function keepAwake(socket: AwakeSocket, live: () => boolean, answered: () => void): () => void {
  const awake = createAwake({
    lock: (globalThis.navigator as { wakeLock?: ScreenLock } | undefined)?.wakeLock,
    visible: () => document.visibilityState !== 'hidden',
  });
  const stayLit = (): void => awake.sync(live());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') return;
    stayLit();
    // the server is leaving for another scene: a slow answer is no dead link, and a link made anew would lift the curtain early
    if (curtain.up()) return;
    void checkReturn({
      get connected() { return socket.connected; },
      get id() { return socket.id; },
      ping: () => socket.timeout(RETURN_MS).emitWithAck('time'),
      renew: () => void socket.disconnect().connect(),
    }, answered);
  });
  stayLit();
  return stayLit;
}
