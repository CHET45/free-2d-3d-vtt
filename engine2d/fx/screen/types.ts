import type { CodeEnv2d, Point2d } from '../code/types.ts';

export interface ScreenPoint2d { x: number; y: number }
export interface ScreenEnv2d extends CodeEnv2d {
  /** CSS pixels, in the overlay root's local coordinate space. Read at sample time. */
  viewport: { width: number; height: number };
  project(p: Point2d): ScreenPoint2d | null;
  /** Preview substitution only. Omit for casts already processed by shared castFx. */
  labels?: { name?: string; caster?: string };
}

/** Internal presentation data, not an authored effect format. */
export interface ScreenLabel2d {
  kind: 'text' | 'banner';
  text: string;
  sub: string;
  x: number;
  y: number;
  align: 'left' | 'center' | 'right';
  size: number;
  maxWidth: number;
  maxHeight: number;
  color: string;
  outline: string;
  opacity: number;
  scale: number;
  vertical: boolean;
  reveal: number;
  bar: boolean;
}

export interface ScreenFilm2d {
  mode: 'fade' | 'impact' | 'vignette';
  color: string;
  opacity: number;
}

export interface ScreenView2d { dim: number; shake: ScreenPoint2d }
export interface ScreenFrame2d extends ScreenView2d {
  labels: ScreenLabel2d[];
  films: ScreenFilm2d[];
}
export interface ScreenFx2d { sample(t: number): ScreenFrame2d }
export interface ScreenLayer2d { render(frame: ScreenFrame2d): void; dispose(): void }
