// A player's phone at the table: the screen stays lit while the page is open and linked, and a page that comes back to
// the front asks the server at once whether the link still lives. A phone cuts the socket of a page in the background
// without telling it, and the page would say «На связи» for up to 45 s more.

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
