// The numbers of the fx language that the checker and the runtime agree on. Each number has one home: the table's
// own (the size of an fx, targets per cast, running casts, the lead) are in shared/limits.ts, the foot in shared/units.ts.
export { FT } from '../units.ts';

export const FX_LIMITS = {
  blocks: 32,
  repeat: 24,
  instances: 240,            // sum over blocks of repeat x fan-out, worst case
  duration: 30,              // seconds, worst case
  peakDraws: 60,             // draw calls alive at one moment, worst case
  peakParticles: 3000,
  peakLights: 2,             // above: warning, the pool has 2
  peakVoices: 8,             // above: warning, the oldest voice is cut
  flashesPerSecond: 3,       // flashes of mode fade or impact with power > 0.3
  impactSeconds: 0.2,        // longest flash of mode impact
  shakeSeconds: 6,           // sum of shake durations
  palette: 8,
  codeBlocks: 2,
  codeParamsBytes: 2048,
} as const;
