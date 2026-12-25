// The map of the 2D scene on the table, asked of the server when the page starts (server/scene-data.ts): the page is
// the same for every 2D scene, and an edited map needs no build.

import { BOOT_ID } from '../loading/markup.ts';
import { deviceSecret } from './device.ts';
import { askKeyAgain } from './lost-key.ts';
import { PAGE_STORE, pageKey } from './player-key.ts';
import { loadName } from './player-link.ts';
import { connect, PROTOCOL } from './protocol.ts';
import { followScene } from './scene-follow.ts';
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

/** The scene's map; throws when the server gives none after the last wait. */
export async function loadScene(
  ask: () => Promise<Response>,
  waits: Iterable<number> = WAITS_MS,
): Promise<ScenePage> {
  const left = waits[Symbol.iterator]();
  for (;;) {
    try {
      const res = await ask();
      if (res.ok) return (await res.json()) as ScenePage;
      if (res.status === 403) throw new KeyNeeded();
      throw new Error(`/scene/map.json: ${res.status}`);
    } catch (e) {
      if (e instanceof KeyNeeded) throw e;
      const wait = left.next();
      if (wait.done) throw e;
      await new Promise((done) => setTimeout(done, wait.value));
    }
  }
}

/** The scene's map; a page refused for want of a key asks `again` for it once (lost-key.ts) and then the map anew. */
export async function askScene(ask: () => Promise<Response>, again: () => Promise<boolean>, waits?: Iterable<number>): Promise<ScenePage> {
  try {
    return await loadScene(ask, waits);
  } catch (e) {
    if (!(e instanceof KeyNeeded) || !(await again())) throw e;
    return loadScene(ask, waits);
  }
}

/** The key of this browser from the link, under the name kept here; nobody to ask for without one. */
async function lostKey(): Promise<boolean> {
  const name = loadName();
  if (name === '') return false;
  const socket = connect('player', name, { autoConnect: false });
  socket.auth = { role: 'player', name, device: deviceSecret(PAGE_STORE), protocol: PROTOCOL };
  return askKeyAgain(socket);
}

/** Starts a page, flat or raised, on the scene of the table, and anew whenever the scene or its map changes. */
export async function openScene(start: (scene: ScenePage) => void | Promise<void>, gm = false): Promise<void> {
  // the GM's page gets the places he keeps to himself as well
  const from = gm ? '/gm/api/scene' : '/scene';
  const tv = !gm && dressTv();
  try {
    // the key goes in a header, never in an address; the server answers with a cookie that opens the picture too
    const key = (): string | null => (gm ? null : pageKey());
    const ask = (): Promise<Response> => fetch(`${from}/map.json`, { cache: 'no-store', ...(key() ? { headers: { 'X-Player-Key': key()! } } : {}) });
    const scene = await askScene(ask, gm || tv ? async () => false : lostKey, tv ? tvWaits() : WAITS_MS);
    await start(starter.fill(scene));
    followScene(scene, `${from}.json`);
  } catch (e) {
    if (e instanceof KeyNeeded) {
      document.getElementById(BOOT_ID)?.remove();
      document.body.classList.add('ready');
      return tv ? showTvCard(TV_KEY_LINES()) : showKeyNeeded();
    }
    console.error(e);
    showFatal(document.getElementById('app') as HTMLElement, t('Карта не загрузилась'), t('Обновите страницу. Если не поможет, проверьте, что сервер запущен.'));
  }
}
