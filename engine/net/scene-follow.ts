// Every page follows the scene the server serves: when the GM moves the table to another scene the server restarts
// on it, and a page built for the old one reloads itself; a page of a 2D scene does so too when the GM saved its map, and
// every page when another campaign was opened, be it on the same scene.
// While the table's socket is up the server says itself that the map was saved, so the page asks twice a minute, to be
// sure; without the link it asks every two seconds, several times a second while the curtain says that the table moves to
// another scene (scene-curtain.ts), and at once when the link is back. Only while the tab is shown (a tab coming back asks at once), one request at a time, each given up after a few
// seconds.

import { curtain } from './scene-curtain.ts';

/** `/scene.json`: the scene served and, for a 2D scene, which state of its map. `campaign`: the header `X-Campaign`, another after an archive was opened. */
export interface SceneTag { id?: string; rev?: string; campaign?: string }

export interface FollowEnv {
  /** What the page shows: a scene's id, and the `rev` its map came with (a 3D page has none). */
  scene: SceneTag;
  ask(signal: AbortSignal): Promise<SceneTag | undefined>;
  hidden(): boolean;
  /** The map of the same scene is another now; true: the page keeps what it shows for a while. */
  held?(tag: SceneTag): boolean;
  reload(): void;
  /** A check ended and the page stays; `served`: the server answered with the scene of this page. */
  stay?(served: boolean): void;
  /** How long one request may take before it is given up. */
  timeoutMs: number;
}

/** One check: skipped while the tab is hidden or the page is already reloading; asked for while a request is out, it follows. */
export function createSceneCheck(env: FollowEnv): () => Promise<void> {
  let reloading = false;
  let asking = false;
  /** Asked for meanwhile: the request that is out may have gone to the server that left. */
  let again = false;
  /** Which campaign the page is of: the one of the first answer. */
  let of: string | undefined;
  return async function check(): Promise<void> {
    if (reloading || env.hidden()) return;
    if (asking) {
      again = true;
      return;
    }
    asking = true;
    let served = false;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), env.timeoutMs);
    try {
      const { id, rev, campaign } = await env.ask(abort.signal) ?? {};
      if (id !== undefined) of ??= campaign ?? '';
      served = id === env.scene.id;
      const other = typeof id === 'string' && (id !== env.scene.id || (campaign ?? '') !== of);
      const edited = typeof rev === 'string' && env.scene.rev !== undefined && rev !== env.scene.rev;
      if (other || (edited && !env.held?.({ id, rev }))) {
        reloading = true;
        env.reload();
      }
    } catch {
      // the server is restarting, or the request took too long: the next check finds it
    } finally {
      clearTimeout(timer);
      asking = false;
    }
    if (reloading) return;
    if (again) {
      again = false;
      return check();
    }
    env.stay?.(served);
  };
}

/** Told of an edited map in place of a reload: the GM's page with a map not saved yet (engine2d/gm/map-editor.ts). */
let holder: ((tag: SceneTag) => void) | null = null;
export function holdScene(fn: typeof holder): void {
  holder = fn;
}

/** The page loads anew by itself: whoever asks before it is left keeps silent, or it would stay on a scene that is gone. */
let leaving = false;
export const sceneLeaving = (): boolean => leaving;

/**
 * How often a page asks, ms: with the table's socket up, without it, and without it while the table moves to another scene:
 * the next server is there within a second, and the page would wait longer for its own question than for the server.
 */
export const POLL_MS = { linked: 30_000, alone: 2000, moving: 300 };

/** Asks `check` again and again: rarely while the link is up, often while it is down, at once when it comes up. */
export function createScenePoll(check: () => void, waits = POLL_MS, moving = (): boolean => false): { linked(up: boolean): void; stop(): void } {
  let up = false;
  let timer: ReturnType<typeof setTimeout>;
  const next = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      check();
      next();
    }, up ? waits.linked : moving() ? waits.moving : waits.alone);
  };
  next();
  return {
    linked(now) {
      if (now) check();
      if (now === up) return;
      up = now;
      next();
    },
    stop: () => clearTimeout(timer),
  };
}

/** Whether the table's socket is up (engine/net/protocol.ts); it may come up before the page follows anything. */
let link = false;
let told = (_up: boolean): void => {};
export function sceneLink(up: boolean): void {
  link = up;
  curtain.linked(up);
  told(up);
}

/** Asks at once: the server says the map was saved (its event `scene`). Nothing on a page that follows no scene. */
let ask = (): void => {};
export const checkScene = (): void => ask();

/** The scene this page was made for; null on a page that follows none. */
let shown: string | null = null;
/** Whether the table is on another scene than the page shows: the page is about to load anew. */
export const elsewhere = (scene: string): boolean => shown !== null && scene !== shown;

/** @param at what is asked: the GM's page of a 2D scene has an address of its own (his places change the `rev`) */
export function followScene(scene: SceneTag, at = '/scene.json'): void {
  shown = scene.id ?? null;
  const check = createSceneCheck({
    scene,
    ask: async (signal) => {
      const res = await fetch(at, { cache: 'no-store', signal });
      return res.ok ? { ...(await res.json()) as SceneTag, campaign: res.headers.get('x-campaign') ?? '' } : undefined;
    },
    hidden: () => document.visibilityState === 'hidden',
    held(tag) {
      holder?.(tag);
      return holder !== null;
    },
    reload() {
      leaving = true;
      location.reload();
    },
    stay: curtain.stayed,
    timeoutMs: 4000,
  });
  ask = () => void check();
  const poll = createScenePoll(ask, POLL_MS, curtain.up);
  told = poll.linked;
  if (link) told(true);
  document.addEventListener('visibilitychange', ask);
}
