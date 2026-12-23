// What a part recipe is given and what it declares.

import type { FigureSpec } from '../../../../shared/figure.ts';
import type { Pen } from '../pen.ts';
import type { RigMetrics } from '../rig.ts';

export type PartFlag = 'hair-covered' | 'hair-capped' | 'face-covered';

export interface PartContext {
  spec: FigureSpec;
  rig: RigMetrics;
  /** Declared by other chosen parts: a hood sets 'hair-covered', a cap 'hair-capped', a mask 'face-covered'. */
  has(flag: PartFlag): boolean;
  /** Held items only. */
  hand: 'right' | 'left' | null;
}

export interface PartEntry {
  build(pen: Pen, c: PartContext): void;
  flags?: readonly PartFlag[];
}
