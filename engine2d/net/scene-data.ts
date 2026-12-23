// The map of the 2D scene on the table, asked of the server when the page starts (server/scene-data.ts): the page is
// the same for every 2D scene, and an edited map needs no build.

import { BOOT_ID } from '../../engine/loading/markup.ts';
import { pageKey } from '../../engine/net/player-key.ts';
import { followScene } from '../../engine/net/scene-follow.ts';
import { showKeyNeeded } from '../../engine/net/ui.ts';
import { showFatal } from '../../engine/ui.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { t } from '../../shared/i18n.ts';
import { starter } from '../../shared/starter.ts';

/** The waits between the tries: a server that is moving the table to another scene is back within these. */
const WAITS_MS: readonly number[] = [500, 1000, 2000, 4000, 8000];

/** The table admits by personal links, and this page has none it knows: asking again would change nothing. */
export class KeyNeeded extends Error {}

/** The scene's map; throws when the server gives none after the last wait. */
export async function loadScene(
  ask: () => Promise<Response>,
  waits: readonly number[] = WAITS_MS,
): Promise<ScenePage> {
  for (let n = 0; ; n++) {
    try {
      const res = await ask();
      if (res.ok) return (await res.json()) as ScenePage;
      if (res.status === 403) throw new KeyNeeded();
      throw new Error(`/scene/map.json: ${res.status}`);
    } catch (e) {
      if (n >= waits.length || e instanceof KeyNeeded) throw e;
      await new Promise((done) => setTimeout(done, waits[n]));
    }
  }
}

/** Starts a page of the 2D client on the scene of the table, and anew whenever the scene or its map changes. */
export async function openScene(start: (scene: ScenePage) => void, gm = false): Promise<void> {
  // the GM's page gets the places he keeps to himself as well
  const from = gm ? '/gm/api/scene' : '/scene';
  try {
    // the key goes in a header, never in an address; the server answers with a cookie that opens the picture too
    const key = gm ? null : pageKey();
    const scene = await loadScene(() => fetch(`${from}/map.json`, { cache: 'no-store', ...(key ? { headers: { 'X-Player-Key': key } } : {}) }));
    start(starter.fill(scene));
    followScene(scene, `${from}.json`);
  } catch (e) {
    if (e instanceof KeyNeeded) {
      document.getElementById(BOOT_ID)?.remove();
      document.body.classList.add('ready');
      return showKeyNeeded();
    }
    console.error(e);
    showFatal(document.getElementById('app') as HTMLElement, t('Карта не загрузилась'), t('Обновите страницу. Если не поможет, проверьте, что сервер запущен.'));
  }
}
