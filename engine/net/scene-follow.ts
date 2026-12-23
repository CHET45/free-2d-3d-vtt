// Every page follows the scene the server serves: when the GM moves the table to another scene the server restarts
// on it, and a page built for the old one reloads itself; a page of a 2D scene does so too when the GM saved its map.
// Cheap: one tiny request every two seconds, only while the tab
// is shown (a tab coming back asks at once), one at a time, each given up after a few seconds.

/** `/scene.json`: the scene served and, for a 2D scene, which state of its map. */
export interface SceneTag { id?: string; rev?: string }

export interface FollowEnv {
  /** What the page shows: a scene's id, and the `rev` its map came with (a 3D page has none). */
  scene: SceneTag;
  ask(signal: AbortSignal): Promise<SceneTag | undefined>;
  hidden(): boolean;
  /** The map of the same scene is another now; true: the page keeps what it shows for a while. */
  held?(tag: SceneTag): boolean;
  reload(): void;
  /** How long one request may take before it is given up. */
  timeoutMs: number;
}

/** One check: skipped while the tab is hidden, a request is out or the page is already reloading. */
export function createSceneCheck(env: FollowEnv): () => Promise<void> {
  let reloading = false;
  let asking = false;
  return async () => {
    if (reloading || asking || env.hidden()) return;
    asking = true;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), env.timeoutMs);
    try {
      const { id, rev } = await env.ask(abort.signal) ?? {};
      const other = typeof id === 'string' && id !== env.scene.id;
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
  };
}

/** Told of an edited map in place of a reload: the GM's page with a map not saved yet (engine2d/gm/map-editor.ts). */
let holder: ((tag: SceneTag) => void) | null = null;
export function holdScene(fn: typeof holder): void {
  holder = fn;
}

/** Asks at once: the server says the map was saved (its event `scene`). Nothing on a page that follows no scene. */
let ask = (): void => {};
export const checkScene = (): void => ask();

/** @param at what is asked: the GM's page of a 2D scene has an address of its own (his places change the `rev`) */
export function followScene(scene: SceneTag, at = '/scene.json', every = 2000): void {
  const check = createSceneCheck({
    scene,
    ask: async (signal) => {
      const res = await fetch(at, { cache: 'no-store', signal });
      return res.ok ? (await res.json()) as SceneTag : undefined;
    },
    hidden: () => document.visibilityState === 'hidden',
    held(tag) {
      holder?.(tag);
      return holder !== null;
    },
    reload: () => location.reload(),
    timeoutMs: Math.max(every * 2, 4000),
  });
  ask = () => void check();
  setInterval(ask, every);
  document.addEventListener('visibilitychange', ask);
}
