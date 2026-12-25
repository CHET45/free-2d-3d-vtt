// The link of a screen for a television and the server. Nobody holds a mouse there, so the page comes back by itself
// from everything: a lost link, a server started anew (also with another version: then the page loads anew), a table full
// for a moment. A link the GM replaced or switched off says so, and is asked again now and then, in case the same one
// works after all; a new one is opened by hand.

/** 'key': the link is not (or no longer) good; 'many': other televisions took its place; 'old': the page is of another version. */
export type TvState = 'connecting' | 'on' | 'lost' | 'full' | 'key' | 'many' | 'old';

/** The part of the socket it needs. */
export interface TvSocket {
  on(event: 'connect', fn: () => void): unknown;
  on(event: 'connect_error', fn: (e: { message?: string }) => void): unknown;
  on(event: 'disconnect', fn: (reason: string) => void): unknown;
  on(event: 'bye', fn: (reason: string) => void): unknown;
  connect(): unknown;
}

export interface TvLinkEnv {
  later(fn: () => void, ms: number): void;
  show(s: TvState): void;
  /** Whether the server answers: a page loaded anew while it is down would stay the browser's error. */
  answers(): Promise<boolean>;
  reload(): void;
}

export const WAIT_MS = { cut: 1_000, full: 5_000, key: 30_000, many: 300_000, old: 4_000 } as const;

export interface TvLink { stale(): void }

export function runTvLink(socket: TvSocket, env: TvLinkEnv): TvLink {
  let state: TvState = 'connecting';
  let sentAway: 'key' | 'many' | null = null;
  /** Counts the waits: one asked for before another state is no longer meant. */
  let turn = 0;
  const show = (s: TvState): void => {
    state = s;
    turn++;
    env.show(s);
  };
  const again = (ms: number): void => {
    const mine = turn;
    env.later(() => {
      if (mine === turn) socket.connect();
    }, ms);
  };
  const renew = (): void => {
    env.later(() => {
      void env.answers().then((up) => (up ? env.reload() : renew()));
    }, WAIT_MS.old);
  };
  const stale = (): void => {
    if (state === 'old') return;
    show('old');
    renew();
  };

  socket.on('connect', () => show('on'));
  socket.on('connect_error', (e) => {
    if (state === 'old') return;
    const why = e?.message;
    if (why === 'protocol') return stale();
    if (why === 'key') {
      show('key');
      again(WAIT_MS.key);
    } else if (why === 'full' || why === 'busy') {
      show('full');
      again(WAIT_MS.full);
    } else show('lost');
  });
  socket.on('bye', (reason) => {
    sentAway = reason === 'screens' || reason === 'watchers' ? 'many' : 'key';
  });
  socket.on('disconnect', (reason) => {
    if (state === 'old') return;
    const away = reason === 'io server disconnect' ? sentAway : null;
    sentAway = null;
    show(away ?? 'lost');
    // the library comes back by itself but for a link the server closed
    if (reason === 'io server disconnect') again(away === null ? WAIT_MS.cut : WAIT_MS[away]);
  });
  return { stale };
}
