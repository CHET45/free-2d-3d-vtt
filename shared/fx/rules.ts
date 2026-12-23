// Timing and cost of one instance of each block type. Pure functions of the parameters.
import type { BlockType } from './catalog.ts';
import { SOUND_LEN, type SoundName } from './vocab.ts';

export interface Cost { draws: number; particles: number; lights: number; voices: number }

/** Parameters with defaults filled, in file units (feet, seconds, degrees). An "auto" that the rule may meet is still null. */
export type RuleParams = Readonly<Record<string, number | boolean | string | null>>;

export interface BlockRule {
  /** Seconds an instance stays alive, counted from its start. */
  life(p: RuleParams): number;
  /** Seconds from an instance's start to its `hit`. Present exactly when the descriptor says hit: true. */
  hit?(p: RuleParams): number;
  /** Worst-case cost of one instance. `sfx` is not counted here: the compiler adds one voice for it. */
  cost(p: RuleParams): Cost;
}

const n = (p: RuleParams, key: string): number => p[key] as number;
const on = (v: unknown): number => (v ? 1 : 0);
const cost = (draws = 0, particles = 0, lights = 0, voices = 0): Cost => ({ draws, particles, lights, voices });

export const RULES: Record<BlockType, BlockRule> = {
  projectile: {
    life: (p) => n(p, 'dur') + n(p, 'fade'),
    hit: (p) => n(p, 'dur'),
    cost: (p) => cost(on(p.shape !== 'none') + on(n(p, 'trail') > 0) + on(n(p, 'glow') > 0) + on(n(p, 'sparks') > 0), n(p, 'sparks'), on(p.light)),
  },
  beam: {
    life: (p) => n(p, 'dur'),
    hit: (p) => Math.min(n(p, 'extend'), n(p, 'dur')),
    cost: (p) => cost(1 + (p.ends === 'none' ? 0 : 2), 0, on(p.light)),
  },
  slash: { life: (p) => n(p, 'dur'), cost: (p) => cost(1 + on(n(p, 'glow') > 0)) },
  burst: {
    life: (p) => Math.max(n(p, 'dur'), n(p, 'scorch')),
    cost: (p) => cost(1 + on(n(p, 'sparks') > 0) + on(n(p, 'scorch') > 0) + on(n(p, 'glow') > 0), n(p, 'sparks'), on(p.light)),
  },
  particles: { life: (p) => n(p, 'dur'), cost: (p) => cost(1, n(p, 'count')) },
  area: { life: (p) => n(p, 'dur'), cost: () => cost(1) },
  dome: { life: (p) => n(p, 'dur'), cost: (p) => cost(2 + on(p.vanish === 'shatter'), p.vanish === 'shatter' ? 64 : 0) },
  shape: {
    life: (p) => n(p, 'dur'),
    hit: (p) => Math.min(n(p, 'in'), n(p, 'dur')),
    cost: (p) => cost(1 + on(n(p, 'glow') > 0) + on(p.vanish === 'shatter'), p.vanish === 'shatter' ? 24 : 0),
  },
  light: { life: (p) => n(p, 'dur'), cost: () => cost(0, 0, 1) },
  aura: { life: (p) => n(p, 'dur'), cost: (p) => cost(on(p.shell) + on(p.ring) + on(n(p, 'motes') > 0) + on(n(p, 'glow') > 0), n(p, 'motes')) },
  strike: {
    life: (p) => n(p, 'windup') + n(p, 'lunge') + n(p, 'recoil'),
    hit: (p) => n(p, 'windup') + n(p, 'lunge'),
    cost: (p) => cost(on(p.swing !== 'none')),
  },
  react: { life: (p) => n(p, 'dur'), cost: (p) => cost(on(n(p, 'flash') > 0)) },
  dash: {
    life: (p) => n(p, 'dur') + n(p, 'ghostFade'),
    hit: (p) => n(p, 'dur'),
    cost: (p) => cost(on(n(p, 'trail') > 0) + n(p, 'ghosts') + on(p.puff), p.puff ? 32 : 0),
  },
  banner: { life: (p) => n(p, 'dur'), cost: () => cost() },
  text: { life: (p) => n(p, 'dur'), cost: () => cost() },
  flash: { life: (p) => n(p, 'dur'), cost: () => cost() },
  shake: { life: (p) => n(p, 'dur'), cost: () => cost() },
  grade: { life: (p) => n(p, 'dur'), cost: () => cost() },
  sound: { life: (p) => (p.dur as number | null) ?? SOUND_LEN[p.name as SoundName], cost: () => cost(0, 0, 0, 1) },
  beat: { life: () => 0, cost: () => cost() },
  // `dur` and the cost of a code block come from its CodeDesc; the compiler fills them in.
  code: { life: (p) => n(p, 'dur'), cost: () => cost() },
};
