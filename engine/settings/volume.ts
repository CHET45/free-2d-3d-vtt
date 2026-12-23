// The two volumes of this page, 0..1, that each player and the GM sets for himself: the sounds of abilities, and the
// music with the noise of the place. Kept in this browser. The switch «Звук» still mutes both.

/** The steps the rows offer (volume-view.ts); the default is the volume the sounds always had. */
export const VOLUMES: readonly number[] = [0, 0.2, 0.4, 0.6, 0.8, 1];
export const DEFAULT_VOLUME = 0.6;

function storage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

export interface Volume {
  /** The volume in force on this page. */
  now(): number;
  /** Keeps a new volume (cut to 0..1) and tells every listener at once; a blocked storage keeps it for this visit only. */
  set(value: number): void;
  /** Called with the new volume on every change; returns the removal. */
  onChange(fn: (v: number) => void): () => void;
}

function createVolume(key: string): Volume {
  const listeners = new Set<(v: number) => void>();
  /** What was set in this visit wins over the storage (which a private window may refuse). */
  let memo: number | null = null;
  const kept = (): number => {
    let raw: string | null = null;
    try {
      raw = storage()?.getItem(key) ?? null;
    } catch {
      raw = null;
    }
    const v = raw === null ? NaN : Number(raw);
    return Number.isFinite(v) && v >= 0 && v <= 1 ? v : DEFAULT_VOLUME;
  };
  return {
    now: () => memo ?? kept(),
    set(value) {
      if (!Number.isFinite(value)) return;
      const v = Math.min(1, Math.max(0, value));
      try {
        storage()?.setItem(key, String(v));
      } catch {
        // a private window: the listeners below still apply it now
      }
      memo = v;
      for (const fn of listeners) fn(v);
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** The sounds of abilities. */
const effects = createVolume('dnd3d-volume');
export const volumeNow = effects.now;
export const setPageVolume = effects.set;
export const onPageVolume = effects.onChange;

/** The music of the table and the noise of the place (engine/table/sound.ts). */
export const musicVolume = createVolume('dnd3d-music');
