// engine/shell/prefs.ts
// The layout a player set up, kept in the browser. Everything read back is checked: the record may be old or edited by hand.

export type HudSize = 's' | 'm' | 'l';
export interface FloatRect { x: number; y: number; w: number; h: number }
export interface ShellPrefs {
  size: HudSize;
  /** Rows of cells of the bottom panel, 1..4. */
  rows: number;
  /** The rows were set by hand; without it a narrow tall screen has two (shell.ts). */
  rowsSet?: true;
  /** Cells in a row the player asked for, 3..40; the panel shows fewer when the stage is narrower (layout.ts panelForm). */
  cols: number;
  /** The camera flies to the figurine whose turn it is; null: the page's default (on for a player, off for the GM). */
  follow: boolean | null;
  /** Width of the dock per tab id, px. */
  widths: Record<string, number>;
  /** Where a tab floats, per tab id. */
  floats: Record<string, FloatRect>;
  /** Ids of the tabs that float; such a tab comes back floating, its window closed. */
  floating: string[];
}
export interface KeyValue {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
}

export const SHELL_KEY = 'dnd3d-shell';
const MAX_TABS = 16;
const MAX_ID = 40;

export const ROWS: readonly [number, number] = [1, 4];
export const COLS: readonly [number, number] = [3, 40];
export const DEFAULT_ROWS = 1;
export const DEFAULT_COLS = 6;

export const defaultPrefs = (): ShellPrefs => ({ size: 'm', rows: DEFAULT_ROWS, cols: DEFAULT_COLS, follow: null, widths: {}, floats: {}, floating: [] });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const within = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const whole = (v: unknown, [lo, hi]: readonly [number, number]): v is number => Number.isInteger(v) && within(v, lo, hi);

export function readPrefs(kv: KeyValue): ShellPrefs {
  const out = defaultPrefs();
  let raw: unknown;
  try {
    raw = JSON.parse(kv.get(SHELL_KEY) ?? 'null');
  } catch {
    return out;
  }
  if (!isRecord(raw)) return out;
  if (raw.size === 's' || raw.size === 'm' || raw.size === 'l') out.size = raw.size;
  if (whole(raw.rows, ROWS)) out.rows = raw.rows;
  if (raw.rowsSet === true) out.rowsSet = true;
  if (whole(raw.cols, COLS)) out.cols = raw.cols;
  if (typeof raw.follow === 'boolean') out.follow = raw.follow;
  if (isRecord(raw.widths)) {
    for (const [id, w] of Object.entries(raw.widths)) {
      if (Object.keys(out.widths).length >= MAX_TABS) break;
      if (id.length <= MAX_ID && within(w, 200, 4000)) out.widths[id] = Math.round(w);
    }
  }
  if (isRecord(raw.floats)) {
    for (const [id, r] of Object.entries(raw.floats)) {
      if (Object.keys(out.floats).length >= MAX_TABS) break;
      if (id.length > MAX_ID || !isRecord(r)) continue;
      if (within(r.x, -4000, 8000) && within(r.y, 0, 8000) && within(r.w, 320, 4000) && within(r.h, 220, 4000)) {
        out.floats[id] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
      }
    }
  }
  if (Array.isArray(raw.floating)) {
    for (const id of raw.floating) {
      if (out.floating.length >= MAX_TABS) break;
      if (typeof id === 'string' && id.length <= MAX_ID && !out.floating.includes(id)) out.floating.push(id);
    }
  }
  return out;
}

/** Where the turn strip kept its camera switch before the switch moved into this record. */
export const OLD_FOLLOW_KEY = 'dnd3d-turn-follow';

/**
 * Moves the strip's old switch into the record once: a value already in the record wins; the old key goes either way.
 * Reports whether it found the old key, so the caller writes the record.
 */
export function migrateFollow(kv: KeyValue, p: ShellPrefs): boolean {
  const old = kv.get(OLD_FOLLOW_KEY);
  if (old === null) return false;
  kv.set(OLD_FOLLOW_KEY, null);
  if (p.follow === null && (old === '1' || old === '0')) p.follow = old === '1';
  return true;
}

export function writePrefs(kv: KeyValue, p: ShellPrefs): void {
  kv.set(SHELL_KEY, JSON.stringify(p));
}
