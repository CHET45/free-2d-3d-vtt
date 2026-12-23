import type { App2d } from '../app.ts';
import { emptyScreenFrame2d, mountScreenLayer2d } from './screen/index.ts';
import type { ScreenFrame2d, ScreenLayer2d } from './screen/types.ts';

/** Anchored text is occluded by fog; full-screen film and banners sit above it. */
export function mountPresentation2d(ctx: App2d): ScreenLayer2d | null {
  if (!ctx.fx) return null;
  const text = mountScreenLayer2d(ctx.fx.labels);
  const screen = mountScreenLayer2d(ctx.fx.screen, { applyView: ctx.fx.applyView });
  return {
    render(frame) {
      text.render({ ...emptyScreenFrame2d(), labels: frame.labels.filter((v) => v.kind === 'text') });
      screen.render({ ...frame, labels: frame.labels.filter((v) => v.kind !== 'text') });
    },
    dispose() { text.dispose(); screen.dispose(); },
  };
}

export function fadeScreenFrame2d(frame: ScreenFrame2d, alpha: number): ScreenFrame2d {
  return { labels: frame.labels.map((v) => ({ ...v, opacity: v.opacity * alpha })),
    films: frame.films.map((v) => ({ ...v, opacity: v.opacity * alpha })),
    dim: frame.dim * alpha, shake: { x: frame.shake.x * alpha, y: frame.shake.y * alpha } };
}
