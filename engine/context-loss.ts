// engine/context-loss.ts
// A WebGL context the browser takes away (a driver reset, a long sleep, too little video memory): the frame loop
// stops at once, and when the browser gives the context back the page loads again. Everything the table shows is on
// the server, so a reload is the whole recovery; rebuilding every texture, buffer and program in place is not tried.

export interface ContextLossHooks {
  /** Stops the frame loop. */
  stop(): void;
  /** Tells the user (the page's fatal screen). */
  lost(): void;
  /** Loads the page again (`location.reload()`). */
  reload(): void;
}

/** Binds the hooks to the canvas's context events; the returned function unbinds them. */
export function watchContextLoss(canvas: EventTarget, hooks: ContextLossHooks): () => void {
  let isLost = false;
  const onLost = (e: Event): void => {
    // without preventDefault the browser never restores the context
    e.preventDefault();
    if (isLost) return;
    isLost = true;
    hooks.stop();
    hooks.lost();
  };
  const onRestored = (): void => {
    if (!isLost) return;
    hooks.reload();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  return () => {
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
  };
}
