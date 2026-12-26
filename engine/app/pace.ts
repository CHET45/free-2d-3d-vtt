// How fast this page draws, and what follows from it: the start probe that picks a graphics preset, and the governor
// that lowers the settings while frames are slow.

import type { FrameHooks } from '../loop.ts';
import { curtain, onCurtain } from '../net/scene-curtain.ts';
import type { QualityControl } from '../settings/control.ts';
import { governQuality } from '../settings/governor.ts';
import { createProbe, createProbeGate } from '../settings/probe.ts';

/** After a measurement that paused the probe, the scene settles again before the probe measures it. */
const PROBE_AGAIN_MS = 800;

/** After the gate opens, the scene settles (shader compiles, texture and model uploads) before the probe measures it. */
const PROBE_DELAY_MS = 1500;

export type Pace = ReturnType<typeof createPace>;

export function createPace(quality: QualityControl, o: { debug: boolean; afterLoss: boolean; addFrame(hooks: FrameHooks): () => void }) {
  // The probe starts once the page has started and the table has applied its first snapshot (ctx.holdProbe). A debug
  // page keeps its settings for measurements and screenshots: there `__quality.probe()` runs it
  let started = false;
  const gate = createProbeGate(() => {
    started = true;
    // after a loss the page stays on «Низкое»: the probe would climb back to what the card could not hold
    if (!o.debug && !o.afterLoss) probe.start(PROBE_DELAY_MS);
  });

  // The frame-time governor (settings/governor.ts): told of every animation frame and whether it was drawn, it lowers
  // the settings in force under the choice on sustained slow frames. It never asks for a frame. A debug page keeps its
  // settings for measurements and screenshots, as with the probe: there `__quality.governor.on(true)` turns it on
  let governing = !o.debug;
  const governor = governQuality(quality, { started: () => started, probing: () => probe.running(), allowed: () => governing });

  // The start preset: a short frame-time probe on the loaded scene, in the visible tab, in automatic mode only. The
  // curtain between two scenes counts as a hidden tab from its first moment: soon after it nothing is drawn at all
  const probe = createProbe({
    visible: () => document.visibilityState === 'visible' && !curtain.up(),
    onVisibility(fn) {
      document.addEventListener('visibilitychange', fn);
      const off = onCurtain(fn);
      return () => {
        document.removeEventListener('visibilitychange', fn);
        off();
      };
    },
    addFrame: o.addFrame,
    now: () => performance.now(),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (h) => window.clearTimeout(h as number),
    // the display's refresh, learnt by the governor from the frames this page did not draw (settings/refresh.ts)
    period: () => governor.period(),
  }, quality);

  return {
    /** Every animation frame: its timestamp and whether it was drawn. */
    frame: (time: number, drawn: boolean) => governor.frame(time, drawn),
    /** Holds the probe back until what will be played is in the scene; returns the release. */
    hold: () => gate.hold(),
    /** The page has finished starting: the probe may open once nothing holds it. */
    ready: () => gate.ready(),
    probing: () => probe.running(),
    /** `AppContext.pauseProbe`. */
    pause(): () => void {
      const was = probe.running();
      if (was) probe.stop();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        if (was) probe.start(PROBE_AGAIN_MS);
      };
    },
    /** For `?debug`: the probe by hand, the governor on or off, and the rung it holds. */
    probe: (delayMs: number) => probe.start(delayMs),
    govern(on: boolean): void {
      governing = on;
    },
    level: () => governor.level(),
  };
}
