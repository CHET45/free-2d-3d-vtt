// The pixels of a CSS pixel change without a resize: the browser's zoom, a window dragged to another monitor.

/** Calls `changed` whenever window.devicePixelRatio becomes another number. */
export function watchDpr(changed: () => void): void {
  const q = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  q.addEventListener('change', () => {
    changed();
    watchDpr(changed);
  }, { once: true });
}
