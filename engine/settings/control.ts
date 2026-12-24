// engine/settings/control.ts
// The graphics settings of one page. Three layers, the top one wins:
//   - a temporary layer, set only by scripts (the perf harness): a previewed preset, or the old switches «Качество»
//     and «Анимация» flipped through ctx.setToggle; never written, dropped by any choice of the player. A page loaded
//     after the browser took the graphics away (engine/context-loss.ts) starts with one of its own, «Низкое» at most;
//   - the player's manual choice, kept in localStorage, never overridden by the probe;
//   - in automatic mode, the preset the probe picked (its result is kept as the next load's first guess).
// Under them, the frame-time governor (governor.ts) may lower the settings in force for this page: never above the
// choice (lowerWithin), never kept, dropped by every new choice; the player's switch for it is kept in the browser.
// Every access to the storage is guarded: a private window only loses the memory of the choice.

import type { KeyValue } from '../shell/prefs.ts';
import {
  GOVERNOR_KEY, PRESETS, STORAGE_KEY,
  deviceGuess, legacyQuality, lowerWithin, parseStored, presetOf, presetSettings, sameSettings, serializeStored, startQuality,
  type PresetId, type QualityMode, type QualitySettings, type StoredQuality,
} from './quality.ts';

export interface QualityInfo {
  mode: QualityMode;
  /** The preset the settings in force are, or 'custom'. */
  preset: PresetId | 'custom';
  /** A script's switch is drawing over the kept settings. */
  transient: boolean;
}

export interface QualityControl {
  /** The settings in force (the choice, lowered by the governor): a copy. */
  get(): QualitySettings;
  /** The settings chosen: the player's, the automatic choice or a script's; the governor's ceiling. A copy. */
  chosen(): QualitySettings;
  /** The governor lowers the settings in force under the choice (only where the patch is lower); null gives the choice back. Never kept. */
  lower(patch: Partial<QualitySettings> | null): void;
  /** What the governor lowered now: the settings in force that differ from the choice, or null. */
  lowered(): Partial<QualitySettings> | null;
  /** The player's switch for the governor (default on), kept in the browser. */
  governor(): boolean;
  /** Off drops the lowering and refuses new ones. */
  setGovernor(on: boolean): void;
  info(): QualityInfo;
  /** In automatic mode, the preset under the temporary layer (where the probe starts); null in manual mode. */
  autoPreset(): PresetId | null;
  /** The player picks a preset: manual from now on, kept. */
  choose(preset: PresetId): void;
  /** The player changes settings: manual from now on, kept; the rest stays as it is drawn now. */
  set(patch: Partial<QualitySettings>): void;
  /** The player goes back to the automatic choice; the probe is asked to run again. */
  auto(): void;
  /** The probe draws a preset to measure it (automatic mode only). Not kept. */
  tryPreset(preset: PresetId): void;
  /** The probe's result (automatic mode only): applied and kept as the next first guess. */
  probed(preset: PresetId): void;
  /** A script (the perf harness) draws a preset, or takes it away with null: the temporary layer, never kept. */
  preview(preset: PresetId | null): void;
  /** A script flips the old switch «Качество» or «Анимация»: a temporary layer, never kept. */
  override(id: 'quality' | 'motion', value: boolean): void;
  /** After every change of the settings in force, the choice, the info or the governor's switch. */
  onChange(fn: (s: QualitySettings, info: QualityInfo) => void): () => void;
  /** When the probe should run again. */
  onAuto(fn: () => void): () => void;
}

/** The settings `s` with nothing above «Низкое»: what a page starts with after it lost its graphics. */
export function atMostLow(s: QualitySettings): QualitySettings {
  return { ...lowerWithin(s, PRESETS.low), fx: PRESETS.low.fx, lights: PRESETS.low.lights };
}

/** `afterLoss`: the page before this one lost its WebGL context; it starts on «Низкое» at most, and the kept choice stays kept. */
export function createQualityControl(
  kv: KeyValue,
  device: { weak: boolean; reducedMotion: boolean; software?: boolean; afterLoss?: boolean },
): QualityControl {
  const read = (): StoredQuality | null => {
    try {
      return parseStored(kv.get(STORAGE_KEY));
    } catch {
      return null;
    }
  };
  const write = (s: StoredQuality) => {
    try {
      kv.set(STORAGE_KEY, serializeStored(s));
    } catch {
      // kept as long as this page then
    }
  };

  const readGovernor = (): boolean => {
    try {
      return kv.get(GOVERNOR_KEY) !== 'off';
    } catch {
      return true;
    }
  };

  const start = startQuality(read(), device);
  let mode: QualityMode = start.mode;
  let base: QualitySettings = start.settings;
  let transient: QualitySettings | null = null;
  if (device.afterLoss) {
    const low = atMostLow(base);
    if (!sameSettings(low, base)) transient = low;
  }
  /**
   * In automatic mode, the preset the settings come from. Kept, not derived: under reduced motion a preset's settings
   * have decor off and match no preset, which would read as 'custom' and stop the probe.
   */
  let autoId: PresetId | null = start.preset;
  /** The governor's lowering, applied under the choice by lowerWithin; null at the choice. */
  let lowering: Partial<QualitySettings> | null = null;
  let governed = readGovernor();
  const listeners = new Set<(s: QualitySettings, info: QualityInfo) => void>();
  const autoListeners = new Set<() => void>();

  /** The choice. */
  const current = (): QualitySettings => transient ?? base;
  /** The settings in force. */
  const effective = (): QualitySettings => (lowering ? lowerWithin(current(), lowering) : current());
  const shownPreset = (): PresetId | 'custom' => (transient === null && mode === 'auto' && autoId !== null ? autoId : presetOf(current()));
  const info = (): QualityInfo => ({ mode, preset: shownPreset(), transient: transient !== null });
  const snapshot = () => JSON.stringify([effective(), current(), info(), governed]);

  /** Runs a change and tells the listeners when anything they can see moved. */
  const change = (fn: () => void) => {
    const before = snapshot();
    fn();
    if (snapshot() === before) return;
    const s = { ...effective() };
    const i = info();
    for (const l of [...listeners]) l(s, i);
  };

  const manual = (s: QualitySettings) => change(() => {
    lowering = null;
    mode = 'manual';
    autoId = null;
    base = { ...s };
    transient = null;
    write({ mode: 'manual', settings: base });
  });

  return {
    get: () => ({ ...effective() }),
    chosen: () => ({ ...current() }),
    lower(patch) {
      change(() => {
        const next = governed && patch ? lowerWithin(current(), patch) : null;
        lowering = next && !sameSettings(next, current()) ? { ...patch } : null;
      });
    },
    lowered() {
      if (!lowering) return null;
      const now = effective();
      const was = current();
      const out: Partial<QualitySettings> = {};
      for (const k of Object.keys(now) as Array<keyof QualitySettings>) {
        if (now[k] !== was[k]) (out as Record<string, unknown>)[k] = now[k];
      }
      return Object.keys(out).length ? out : null;
    },
    governor: () => governed,
    setGovernor(on) {
      change(() => {
        governed = on;
        if (!on) lowering = null;
      });
      try {
        kv.set(GOVERNOR_KEY, on ? null : 'off');
      } catch {
        // kept as long as this page then
      }
    },
    info,
    autoPreset: () => (mode === 'auto' ? autoId : null),
    choose: (preset) => manual(PRESETS[preset]),
    set: (patch) => manual({ ...current(), ...patch }),
    auto() {
      change(() => {
        lowering = null;
        mode = 'auto';
        transient = null;
        // from a manual preset, that preset is the probe's first guess; from custom settings, the device's guess
        const was = presetOf(base);
        const preset: PresetId = was === 'custom' ? deviceGuess(device) : was;
        autoId = preset;
        base = presetSettings(preset, device.reducedMotion);
        write({ mode: 'auto', preset });
      });
      for (const l of [...autoListeners]) l();
    },
    tryPreset(preset) {
      if (mode !== 'auto') return;
      change(() => {
        lowering = null;
        autoId = preset;
        base = presetSettings(preset, device.reducedMotion);
      });
    },
    probed(preset) {
      if (mode !== 'auto') return;
      change(() => {
        lowering = null;
        autoId = preset;
        base = presetSettings(preset, device.reducedMotion);
      });
      write({ mode: 'auto', preset });
    },
    preview(preset) {
      change(() => {
        lowering = null;
        const next = preset === null ? null : { ...PRESETS[preset] };
        transient = next && !sameSettings(next, base) ? next : null;
      });
    },
    override(id, value) {
      change(() => {
        lowering = null;
        const now = current();
        let next: QualitySettings | null;
        if (id === 'quality') next = legacyQuality(base) === value ? null : { ...PRESETS[value ? 'high' : 'low'], decor: now.decor };
        else next = { ...now, decor: value };
        transient = next && !sameSettings(next, base) ? next : null;
      });
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onAuto(fn) {
      autoListeners.add(fn);
      return () => autoListeners.delete(fn);
    },
  };
}
