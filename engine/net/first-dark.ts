// The 3D scene of a player's page before the table answered: what is hidden there only the server knows, so neither the
// scene nor the names of its places show. The loading screen lies over it while the page connects; when that gives up
// (GATE_MS of engine/loading/core.ts), or the server keeps the page out, words say what is waited for.

import { t } from '../../shared/i18n.ts';

interface Told { on(event: 'snapshot' | 'fog:grid', fn: () => void): unknown }

/** Until `event` first comes; call it after the listeners that shade the scene by it. `hud`: where the words go, null for none. */
export function darkUntil(wire: Told, event: 'snapshot' | 'fog:grid', hud: HTMLElement | null): void {
  const { classList } = document.body;
  classList.add('scene-unknown');
  const words = document.createElement('div');
  words.className = 'scene-wait';
  words.textContent = t('Сцена откроется, когда ответит стол');
  hud?.prepend(words);
  wire.on(event, () => {
    classList.remove('scene-unknown');
    words.remove();
  });
}
