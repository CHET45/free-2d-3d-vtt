// The map of the 2D scene on the table, or its level (a scene made of a GLB file), asked of the server when the page
// starts (server/scene-data.ts, server/level.ts): the page is the same for every such scene, and an edit needs no build.

import { BOOT_ID } from '../loading/markup.ts';
import { deviceSecret } from './device.ts';
import { askKeyAgain } from './lost-key.ts';
import { keyRefused, laterKey, PAGE_STORE, pageKey, tryKey } from './player-key.ts';
import { loadName } from './player-link.ts';
import { connect, PROTOCOL } from './protocol.ts';
import { followScene, type SceneTag } from './scene-follow.ts';
import { dressTv, showTvCard, TV_KEY_LINES } from './tv/card.ts';
import { showKeyNeeded } from './ui.ts';
import { showFatal } from '../ui.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { t } from '../../shared/i18n.ts';
import { starter } from '../../shared/starter.ts';

/** The waits between the tries: a server that is moving the table to another scene is back within these. */
const WAITS_MS: readonly number[] = [500, 1000, 2000, 4000, 8000];

/** Nobody loads a television's page anew by hand: it asks on, till the server is there. */
function* tvWaits(): Generator<number> {
  yield* WAITS_MS;
  for (;;) yield 10_000;
}

/** The table admits by personal links, and this page has none it knows: asking again would change nothing. */
export class KeyNeeded extends Error {}

/** The scene's data; throws when the server gives none after the last wait. */
export async function loadScene<Page = ScenePage>(
  ask: () => Promise<Response>,
  waits: Iterable<number> = WAITS_MS,
): Promise<Page> {
  const left = waits[Symbol.iterator]();
  for (;;) {
    try {
      const res = await ask();
      if (res.ok) return (await res.json()) as Page;
      if (res.status === 403) throw new KeyNeeded();
      throw new Error(`The data of the scene: ${res.status}`);
    } catch (e) {
      if (e instanceof KeyNeeded) throw e;
      const wait = left.next();
      if (wait.done) throw e;
      await new Promise((done) => setTimeout(done, wait.value));
    }
  }
}

/** The scene's map; a page refused for want of a key asks `again` for it once (lost-key.ts) and then the map anew. */
export async function askScene<Page = ScenePage>(ask: () => Promise<Response>, again: () => Promise<boolean>, waits?: Iterable<number>): Promise<Page> {
  try {
    return await loadScene<Page>(ask, waits);
  } catch (e) {
    if (!(e instanceof KeyNeeded) || !(await again())) throw e;
    return loadScene<Page>(ask, waits);
  }
}

/**
 * The new key of this player from another tab, else from the link, under the name kept here; nobody to ask for without one. A tab
 * with a key asks under its own name or the one that key let in, never under the last one of the browser, who may be another player.
 */
async function lostKey(): Promise<boolean> {
  const later = laterKey();
  if (later !== null) {
    tryKey(later);
    return true;
  }
  const name = loadName(pageKey());
  if (name === '') return false;
  const socket = connect('player', name, { autoConnect: false });
  socket.auth = { role: 'player', name, device: deviceSecret(PAGE_STORE), protocol: PROTOCOL };
  return askKeyAgain(socket);
}

/**
 * Starts a page, flat, raised or of a level, on the scene of the table, and anew whenever the scene or its data change.
 * `file`: what the page asks for; a server on a scene of another kind has none of that name.
 */
export async function openScene<Page extends { id: string; rev: string } = ScenePage>(start: (scene: Page) => void | Promise<void>, gm = false, file = 'map.json'): Promise<void> {
  // the GM's page gets the places he keeps to himself as well
  const from = gm ? '/gm/api/scene' : '/scene';
  const tv = !gm && dressTv();
  try {
    // the key goes in a header, never in an address; the server answers with a cookie that opens the picture too
    const key = (): string | null => (gm ? null : pageKey());
    const ask = (): Promise<Response> => fetch(`${from}/${file}`, { cache: 'no-store', ...(key() ? { headers: { 'X-Player-Key': key()! } } : {}) });
    const scene = await askScene<Page>(ask, gm || tv ? async () => false : lostKey, tv ? tvWaits() : WAITS_MS);
    await start(starter.fill(scene));
    followScene(scene, `${from}.json`);
  } catch (e) {
    if (e instanceof KeyNeeded) {
      const another = !tv && keyRefused();
      document.getElementById(BOOT_ID)?.remove();
      document.body.classList.add('ready');
      return tv ? showTvCard(TV_KEY_LINES()) : showKeyNeeded(undefined, another ? 'another' : pageKey() === null ? null : 'link');
    }
    console.error(e);
    // whatever is wrong with this scene, the page goes along to the next one
    const at = `${from}.json`;
    void fetch(at, { cache: 'no-store' }).then((r) => r.json()).then((now: SceneTag) => followScene(now, at), () => {});
    showFatal(document.getElementById('app') as HTMLElement, t('Карта не загрузилась'), t('Обновите страницу. Если не поможет, проверьте, что сервер запущен.'));
  }
}
