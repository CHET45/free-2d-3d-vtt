// What waits out a pause in the typing (a text field, the look of a figurine) and would be lost with the page: each
// such place says here what it still holds, and the table sends it when the page is hidden or goes away.

const late = new Set<() => void>();

/** `send` runs when the page is about to go; the returned function takes it back. */
export function holdLate(send: () => void): () => void {
  late.add(send);
  return () => void late.delete(send);
}

export function sendLate(): void {
  for (const send of [...late]) {
    try {
      send();
    } catch (err) {
      // one broken field must not keep the others
      queueMicrotask(() => {
        throw err;
      });
    }
  }
}

/**
 * `flush(last)` sends what the store still holds; `last`: the page goes, no answer will be waited for. It tells whether
 * something left out of its turn: a page the browser brings back from its cache then starts anew.
 */
export function sendOnLeaving(flush: (last: boolean) => boolean): void {
  let ahead = false;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    sendLate();
    flush(false);
  });
  window.addEventListener('pagehide', () => {
    sendLate();
    ahead = flush(true);
  });
  window.addEventListener('pageshow', (e) => {
    if (ahead && e.persisted) location.reload();
  });
}
