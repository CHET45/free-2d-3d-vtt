// engine/settings/volume.ts
// The volume of every sound of this page («звук весь на вкладке уменьшать»): one number 0..1 that
// each player and the GM sets in the panel «Настройки», kept in this browser. The switch «Звук» still mutes it whole.

/** The steps the panel offers; the default is the volume the sounds always had. */
export const VOLUMES: readonly number[] = [0, 0.2, 0.4, 0.6, 0.8, 1];
export const DEFAULT_VOLUME = 0.6;
const KEY = 'dnd3d-volume';

const listeners = new Set<(v: number) => void>();

function storage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** The volume kept in this browser, 0..1; the default when none is kept or it does not read. */
export function pageVolume(): number {
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(KEY) ?? null;
  } catch {
    raw = null;
  }
  const v = raw === null ? NaN : Number(raw);
  return Number.isFinite(v) && v >= 0 && v <= 1 ? v : DEFAULT_VOLUME;
}

/** Keeps a new volume (cut to 0..1) and tells every listener at once; a blocked storage keeps it for this visit only. */
export function setPageVolume(value: number): void {
  if (!Number.isFinite(value)) return;
  const v = Math.min(1, Math.max(0, value));
  try {
    storage()?.setItem(KEY, String(v));
  } catch {
    // a private window: the listeners below still apply it now
  }
  memo = v;
  for (const fn of listeners) fn(v);
}

/** What was set in this visit wins over the storage (which a private window may refuse). */
let memo: number | null = null;
/** The volume in force on this page. */
export function volumeNow(): number {
  return memo ?? pageVolume();
}

/** Called with the new volume on every change; returns the removal. */
export function onPageVolume(fn: (v: number) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
