// What the section «Способности» plays its previews on. Each page brings its own: the 3D page the lab of the effects
// (engine/fx/lab.ts), the 2D page its map (engine2d/fx/lab.ts).

import type { Timeline } from '../../../../shared/fx/compile.ts';
import type { Ability, Id } from '../../../../shared/model.ts';
import type { AimData } from '../../../../shared/protocol.ts';
import type { Casting } from '../../../table/casts.ts';
import type { AimSession } from '../../../table/state/aim.ts';

export type LabAbility = Pick<Ability, 'id' | 'name' | 'icon' | 'range' | 'target' | 'fx'>;

/** An effect that plays on this screen only, on a clock of its own. */
export interface LabHandle {
  readonly timeline: Timeline;
  /** Seconds of the effect now. */
  time(): number;
  /** Jump to a moment and hold there. */
  seek(t: number): void;
  pause(): void;
  resume(): void;
  /** Resolves when the effect has ended or was stopped. */
  readonly done: Promise<void>;
}

export interface AbilityLab {
  /** Stand-ins for the ability, or the figurine named, brought into view. `left`: what covers the left of the screen, CSS pixels. */
  stage(a: LabAbility, o?: { caster?: Id; view?: 'keep'; caption?: boolean; left?: number }): void;
  play(a: LabAbility, o?: { caster?: Id; casterName?: string; aim?: AimData; loop?: boolean; rate?: number; sound?: boolean }): LabHandle;
  readonly current: LabHandle | null;
  /** The stand-ins and the running preview go. */
  clear(): void;
}

export interface AbilityStage {
  readonly lab: AbilityLab;
  readonly aiming: Pick<AimSession, 'begin' | 'cancel'>;
  readonly casting: Pick<Casting, 'request' | 'stop'>;
}
