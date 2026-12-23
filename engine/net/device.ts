// The secret of this browser, by which a typed name that owns characters knows it (server/name-binds.ts): made once, kept
// here, sent to the server alone. A cleared memory or a private window is another browser.

import { isPlayerKey, newPlayerKey } from '../../shared/validate/players.ts';
import type { KeyStore } from './player-key.ts';

export const DEVICE_STORE = 'dnd3d-device';

let held: string | undefined;

/** Kept in `store` when it can be; without it, the same until the page closes. */
export function deviceSecret(store: KeyStore): string {
  if (held !== undefined) return held;
  let kept: string | null = null;
  try {
    kept = store.get(DEVICE_STORE);
  } catch {
    // storage refused
  }
  held = isPlayerKey(kept) ? kept : newPlayerKey();
  if (held !== kept) {
    try {
      store.set(DEVICE_STORE, held);
    } catch {
      // the secret lives as long as the page
    }
  }
  return held;
}
