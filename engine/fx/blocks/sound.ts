// A synthesised sound that plays once, when its moment is crossed.
import type { BlockImpl } from './types.ts';

/** A sound more than this late is skipped: a late joiner hears only what is happening now. */
const LATE = 0.15;

export const sound: BlockImpl<'sound'> = {
  create(env, p) {
    let fired = false;
    let last: number | null = null;
    return {
      update(t) {
        // Fired only while time runs forwards: a held effect (a scrub, a preview at rest) sees the same t every
        // frame and stays silent, and resuming it inside the window still plays the sound.
        const forward = last !== null && t > last;
        last = t;
        if (fired || !forward) return;
        fired = true;
        if (t < LATE) env.audio.play(p.name, { gain: p.gain, pitch: p.pitch, dur: p.dur });
      },
      release() {},
    };
  },
};
