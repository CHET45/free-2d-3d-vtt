// engine/settings/quality.ts
// The graphics settings of one browser, pure: four presets and the manual settings they are made of, what is kept in
// localStorage, the start settings, and the decision of the short frame-time probe that picks the start preset.
// Every preset draws the same geometry, obstacles, object states and sight: these settings only change how the scene
// is drawn on this screen (resolution, shadows, particles, effect detail, decorative motion, extra lights, shading,
// how far the scenery reaches). «Минимальное» is for a browser that draws without the video card (software.ts).

import { t } from '../../shared/i18n.ts';

export type PresetId = 'minimal' | 'low' | 'medium' | 'high';
/** Sun shadows: none, only big casters (radius from LARGE_CASTER_M), every caster. */
export type ShadowLevel = 'off' | 'large' | 'all';

export interface QualitySettings {
  /** Scene resolution: a share of the device pixels, capped at MAX_DPR. The DOM is never scaled. */
  scale: number;
  shadows: ShadowLevel;
  /** Share of every effect's particles that is drawn. */
  particles: number;
  /** Effect detail: 'low' keeps 40 % of particles, drops pooled lights, halos and patterns. */
  fx: 'low' | 'high';
  /** Decorative animation: the scene's ambient loops (dust, fans, flicker, blinking lamps) and zone motion. */
  decor: boolean;
  /** Extra lighting: the scene's dynamic lights and the effects' pooled lights. */
  lights: boolean;
  /**
   * Shading of the standard materials: 'full' is three.js's physical light (highlights, reflections of the sky, bump);
   * 'simple' lights them by their colour alone, sun and sky (engine/world/simple-shading.ts), several times cheaper per
   * pixel where the browser draws without the video card.
   */
  shading: Shading;
}

export type Shading = 'simple' | 'full';

/** Lowest first: the probe and the panel walk them in this order. */
export const PRESET_IDS: readonly PresetId[] = ['minimal', 'low', 'medium', 'high'];

export const PRESETS: Readonly<Record<PresetId, Readonly<QualitySettings>>> = {
  minimal: { scale: 0.5, shadows: 'off', particles: 0.25, fx: 'low', decor: false, lights: false, shading: 'simple' },
  low: { scale: 0.7, shadows: 'off', particles: 0.5, fx: 'low', decor: false, lights: false, shading: 'full' },
  medium: { scale: 0.85, shadows: 'large', particles: 0.75, fx: 'high', decor: true, lights: false, shading: 'full' },
  high: { scale: 1, shadows: 'all', particles: 1, fx: 'high', decor: true, lights: true, shading: 'full' },
};

export const PRESET_LABELS: Readonly<Record<PresetId, string>> = { minimal: t('Минимальное'), low: t('Низкое'), medium: t('Среднее'), high: t('Высокое') };

/** The choices the settings panel offers. */
export const SCALES: readonly number[] = [0.5, 0.6, 0.7, 0.85, 1];
export const DENSITIES: readonly number[] = [0.25, 0.5, 0.75, 1];
export const SHADOW_LEVELS: readonly ShadowLevel[] = ['off', 'large', 'all'];

/** The highest pixel ratio the scene is drawn at, as before the presets. */
export const MAX_DPR = 1.75;
/** A mesh whose world bounding sphere is at least this wide casts a shadow on «only large». */
export const LARGE_CASTER_M = 0.9;
export const STORAGE_KEY = 'dnd3d-quality';

/** 'auto': the probe picks the preset on every load; 'manual': the player's choice, never overridden. */
export type QualityMode = 'auto' | 'manual';

export interface StoredQuality {
  mode: QualityMode;
  /** auto: the preset the last probe picked, the first guess of the next load. */
  preset?: PresetId;
  /** manual: what the player chose. */
  settings?: QualitySettings;
}

const SHADOW_SET = new Set<string>(SHADOW_LEVELS);
const isPreset = (v: unknown): v is PresetId => typeof v === 'string' && (PRESET_IDS as readonly string[]).includes(v);
const fraction = (v: unknown, lo: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= 1;

/** Settings read from storage, or null when anything is off. A record kept before `shading` existed reads as full. */
export function parseSettings(v: unknown): QualitySettings | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!fraction(o.scale, 0.25) || !fraction(o.particles, 0)) return null;
  if (typeof o.shadows !== 'string' || !SHADOW_SET.has(o.shadows)) return null;
  if (o.fx !== 'low' && o.fx !== 'high') return null;
  if (typeof o.decor !== 'boolean' || typeof o.lights !== 'boolean') return null;
  if (o.shading !== undefined && o.shading !== 'simple' && o.shading !== 'full') return null;
  const shading: Shading = o.shading === 'simple' ? 'simple' : 'full';
  return { scale: o.scale, shadows: o.shadows as ShadowLevel, particles: o.particles, fx: o.fx, decor: o.decor, lights: o.lights, shading };
}

/** The stored record, or null for nothing stored, broken JSON or an unknown shape. */
export function parseStored(raw: string | null): StoredQuality | null {
  if (raw === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (o.mode === 'manual') {
    const settings = parseSettings(o.settings);
    return settings ? { mode: 'manual', settings } : null;
  }
  if (o.mode === 'auto') return isPreset(o.preset) ? { mode: 'auto', preset: o.preset } : { mode: 'auto' };
  return null;
}

export function serializeStored(s: StoredQuality): string {
  return JSON.stringify(s.mode === 'manual' ? { v: 1, mode: 'manual', settings: s.settings } : { v: 1, mode: 'auto', preset: s.preset });
}

export function sameSettings(a: QualitySettings, b: QualitySettings): boolean {
  return a.scale === b.scale && a.shadows === b.shadows && a.particles === b.particles && a.fx === b.fx && a.decor === b.decor
    && a.lights === b.lights && a.shading === b.shading;
}

/** The preset these settings are, or 'custom'. */
export function presetOf(s: QualitySettings): PresetId | 'custom' {
  return PRESET_IDS.find((id) => sameSettings(PRESETS[id], s)) ?? 'custom';
}

/** A preset as the page applies it: under reduced motion an automatic choice keeps decorative motion off. */
export function presetSettings(id: PresetId, reducedMotion: boolean): QualitySettings {
  const s = { ...PRESETS[id] };
  if (reducedMotion) s.decor = false;
  return s;
}

/**
 * The device's own guess: the lowest preset where the browser draws without the video card, low on a weak device,
 * high elsewhere.
 */
export function deviceGuess(device: { weak: boolean; software?: boolean }): PresetId {
  return device.software ? PRESET_IDS[0] : device.weak ? 'low' : 'high';
}

/**
 * The probe's first guess: the last probe's result, else the device's guess. Without the video card always the lowest
 * preset: a result kept from before (the probe stepping down at 2 frames a second) is no start for such a page.
 */
export function firstGuess(stored: StoredQuality | null, weak: boolean, software = false): PresetId {
  if (software) return PRESET_IDS[0];
  if (stored?.mode === 'auto' && stored.preset) return stored.preset;
  return deviceGuess({ weak });
}

export interface StartQuality {
  mode: QualityMode;
  /** auto: the preset the settings come from. */
  preset: PresetId | null;
  settings: QualitySettings;
}

/** What the page starts with: a manual choice as it was kept, else the first guess of the probe. */
export function startQuality(stored: StoredQuality | null, device: { weak: boolean; reducedMotion: boolean; software?: boolean }): StartQuality {
  if (stored?.mode === 'manual' && stored.settings) return { mode: 'manual', preset: null, settings: { ...stored.settings } };
  const preset = firstGuess(stored, device.weak, device.software === true);
  return { mode: 'auto', preset, settings: presetSettings(preset, device.reducedMotion) };
}

/** Pixel ratio of the scene's canvas. */
export function pixelRatio(dpr: number, scale: number): number {
  const base = Math.min(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, MAX_DPR);
  return Math.round(Math.max(0.5, base * scale) * 100) / 100;
}

/** Whether a mesh that was built to cast a shadow casts one at this level. */
export function castsAt(level: ShadowLevel, radius: number): boolean {
  if (level === 'off') return false;
  return level === 'all' || radius >= LARGE_CASTER_M;
}

/** The sun's shadow map for a level: 2048 for every caster, 1024 for large ones, none when off. */
export function sunShadow(level: ShadowLevel): 'high' | 'low' | 'off' {
  return level === 'all' ? 'high' : level === 'large' ? 'low' : 'off';
}

/**
 * The old switch «Качество», which the figurines, objects and zones still read: on while every caster casts.
 * Figurines are small casters, so «only large» turns their shadows and outlines off with it.
 */
export function legacyQuality(s: QualitySettings): boolean {
  return s.shadows === 'all';
}

/**
 * The old switches from the choice and the settings in force. «Качество» (`quality`) follows the choice: the dice,
 * figurine textures and zones it drives stay as the player chose while the governor lowers shadows. «Анимация»
 * (`motion`) runs as in force (the loops stop when the governor takes decor), and the menu shows the choice
 * (`motionShown`) with a mark while the governor holds it off (`motionLowered`): a click is then a real change of the
 * choice, never a manual choice made by accident.
 */
export function pageSwitches(chosen: QualitySettings, inForce: QualitySettings): {
  quality: boolean; motion: boolean; motionShown: boolean; motionLowered: boolean;
} {
  return { quality: legacyQuality(chosen), motion: inForce.decor, motionShown: chosen.decor, motionLowered: chosen.decor && !inForce.decor };
}

/**
 * The detail of distance, which follows the scene resolution («Разрешение сцены»): `scale` multiplies the distances of
 * the map parts and of decorative loops (engine/parts.ts), `anisotropy` is the texture filtering of far, slanted
 * surfaces, `half` draws the scene's textures at half their resolution. Full resolution keeps everything; «Среднее»
 * thins far detail; «Низкое» and under halves textures and filters them plainly.
 */
export interface Detail { scale: number; anisotropy: number; half: boolean }

export function detailOf(s: QualitySettings, maxAnisotropy: number): Detail {
  const cap = (n: number) => Math.max(1, Math.min(n, Math.floor(maxAnisotropy) || 1));
  if (s.scale >= 1) return { scale: 1, anisotropy: cap(8), half: false };
  if (s.scale >= 0.85) return { scale: 0.75, anisotropy: cap(4), half: false };
  return { scale: 0.5, anisotropy: 1, half: true };
}

/**
 * How far the scenery reaches (engine/scenery-cells.ts): at the lowest detail (scene resolution 50 % and under, as on
 * «Минимальное») the cells of the scenery past NEAR_SCENERY_M from the camera are not drawn, and the fog closes in
 * over that edge; null elsewhere: all of it is drawn.
 */
export const NEAR_SCENERY_M = 65;

export function sceneryReach(s: QualitySettings): number | null {
  return s.scale <= 0.5 ? NEAR_SCENERY_M : null;
}

/** Particles drawn of `n` at a density: at least one, at least 4 when n had them. */
export function densityCount(n: number, density: number): number {
  const count = Math.max(1, Math.round(n));
  if (density >= 1) return count;
  return Math.min(count, Math.max(4, Math.round(count * Math.max(0, density))));
}

// ── The probe ─────────────────────────────────────────────────────────────────

/** Frames the probe lets pass after a preset is applied (shader compiles, shadow maps), then frames it measures. */
export const PROBE_WARMUP = 12;
export const PROBE_FRAMES = 45;
/** Median frame time above this is too slow for the preset (under 40 frames a second). */
export const PROBE_SLOW_MS = 25;
/** At or under this the screen keeps up with a 60 Hz display: there is room to try the next preset up. */
export const PROBE_FAST_MS = 18;
/**
 * Frames this many times over the slow line are hopeless (at 60 Hz over 100 ms, under ten a second: a browser drawing
 * without the video card). The probe stops measuring such a preset after PROBE_HOPELESS_RUN of them in a row instead of
 * waiting out all its frames, and goes straight to the lowest preset: the presets in between would be hopeless too.
 */
export const PROBE_HOPELESS = 4;
export const PROBE_HOPELESS_RUN = 4;
/** The first frames after a preset is applied may hold its shader compiles and uploads: the hopeless run skips them. */
export const PROBE_HOPELESS_SKIP = 2;

export function median(values: readonly number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const rank = (id: PresetId) => PRESET_IDS.indexOf(id);

/** The line over which a frame of the probe is hopeless, at the display's refresh `period` (see PROBE_HOPELESS). */
export function hopelessLine(period = 1000 / 60): number {
  return refreshLines(period, PROBE_SLOW_MS, PROBE_FAST_MS).slow * PROBE_HOPELESS;
}

/**
 * Whether a preset's frame intervals so far, in order, end in a hopeless run: PROBE_HOPELESS_RUN intervals in a row
 * over the hopeless line, not counting the first PROBE_HOPELESS_SKIP. The probe then stops measuring it.
 */
export function hopelessRun(intervals: readonly number[], period = 1000 / 60): boolean {
  const line = hopelessLine(period);
  const counted = intervals.slice(PROBE_HOPELESS_SKIP);
  if (counted.length < PROBE_HOPELESS_RUN) return false;
  return counted.slice(-PROBE_HOPELESS_RUN).every((ms) => ms > line);
}

/**
 * The lines frame times are judged by at a display's refresh period (refresh.ts learns it). Slow: most frames miss a
 * refresh (1.5 periods), never under `slowBase`; cheap: frames keep up with the display (1.1 periods), never under
 * `cheapBase`. On a 30 Hz cap 33 ms frames are cheap and only 50 ms ones slow; on 50 Hz 20 ms frames are cheap.
 */
export function refreshLines(period: number, slowBase = 26, cheapBase = 18): { slow: number; cheap: number } {
  return { slow: Math.max(slowBase, 1.5 * period), cheap: Math.max(cheapBase, 1.1 * period) };
}

/**
 * The next step of the probe from what it measured so far, in order. Slow steps down and stops on a preset that was
 * already measured (hopeless, PROBE_HOPELESS times the slow line, goes straight to the lowest); fast steps up once to a
 * preset not measured yet; anything else stays. Slow and fast are judged at the display's refresh `period` (default
 * 60 Hz): on 50 Hz 20 ms frames are fast, on a 30 Hz cap 33 ms are not slow.
 */
export function decideProbe(
  history: ReadonlyArray<{ preset: PresetId; ms: number }>,
  period = 1000 / 60,
): { preset: PresetId; done: boolean } {
  const lines = refreshLines(period, PROBE_SLOW_MS, PROBE_FAST_MS);
  const last = history[history.length - 1];
  if (!last) return { preset: 'high', done: false };
  const measured = (id: PresetId) => history.some((h) => h.preset === id);
  const r = rank(last.preset);
  if (!(last.ms <= lines.slow)) {
    if (r === 0) return { preset: PRESET_IDS[0], done: true };
    const lower = last.ms > lines.slow * PROBE_HOPELESS ? PRESET_IDS[0] : PRESET_IDS[r - 1];
    return { preset: lower, done: measured(lower) };
  }
  if (last.ms <= lines.cheap && r < PRESET_IDS.length - 1) {
    const upper = PRESET_IDS[r + 1];
    if (!measured(upper)) return { preset: upper, done: false };
  }
  return { preset: last.preset, done: true };
}

// ── The frame-time governor's layer (governor.ts) ────────────────────────────

/** Kept in localStorage: 'off' when the player turned the governor off; nothing while it is on (the default). */
export const GOVERNOR_KEY = 'dnd3d-governor';

const SHADOW_RANK: Readonly<Record<ShadowLevel, number>> = { off: 0, large: 1, all: 2 };

/**
 * The settings `ceiling` with `patch` applied only where it lowers them: the governor can never raise anything above
 * what the player (or the automatic choice) set. Effect quality and extra lighting are not the governor's to change.
 */
export function lowerWithin(ceiling: QualitySettings, patch: Partial<QualitySettings>): QualitySettings {
  const s = { ...ceiling };
  if (patch.scale !== undefined && patch.scale < s.scale) s.scale = patch.scale;
  if (patch.shadows !== undefined && SHADOW_RANK[patch.shadows] < SHADOW_RANK[s.shadows]) s.shadows = patch.shadows;
  if (patch.particles !== undefined && patch.particles < s.particles) s.particles = patch.particles;
  if (patch.decor === false) s.decor = false;
  return s;
}
