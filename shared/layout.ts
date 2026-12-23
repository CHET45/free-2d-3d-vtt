// The layout of a 2D scene's figurines, scenes/<scene>/tokens.json: the characters it needs and where each figurine
// stands. Only `node tools/campaign.mjs place` reads it (server/place.ts); no page and no build does. A place is `uv`,
// shares of the map picture from its top left corner, or `at`, metres on the floor (x to the right, z down): shares
// keep a layout where it is when the map's width in metres changes.

import type { Id } from './model.ts';

export interface LayoutChar {
  /** The file name in campaign/characters/; a character already there is used as it is. */
  id: Id;
  name: string;
  kind: 'pc' | 'npc';
  /** A template: one sheet, each figurine with its own hit points. Never for a pc. */
  template: boolean;
  /** A picture relative to the scene folder, the portrait of a new character; null: none. */
  image: string | null;
  /** The look's scale of a new character. */
  scale: number;
  subtitle: string;
  /** The GM's notes of a new character (never sent to players). */
  gmNotes: string;
  /** Hit points (and their maximum) of a new character; null: the default sheet's. */
  hp: number | null;
  /**
   * Only a character the campaign has: never made, and without its file its figurines are left out with a warning
   * (a character of one campaign, John say, that another campaign must not get as an empty sheet).
   */
  existing: boolean;
}

export interface LayoutToken {
  char: Id;
  /** Exactly one of `uv` and `at`. */
  uv?: [number, number];
  at?: [number, number];
  /** The figurine's label; with `char` it names the figurine for a later run. */
  label: string | null;
  hidden: boolean;
}

export interface LayoutFile { characters: LayoutChar[]; tokens: LayoutToken[] }

/** The size of the map on the floor, metres: its width from map.json, its height from the proportions of the picture. */
export interface MapSize { width: number; height: number }

/** The key a figurine of the layout is found by on the table: its character and its label. */
export const layoutKey = (char: Id, label: string | null): string => `${char}\n${label ?? ''}`;

const metres = (v: number): number => Math.round(v * 1000) / 1000 + 0;

/** Where a figurine of the layout stands, metres [x, z]; null for `uv` without a map. */
export function layoutPlace(t: LayoutToken, map: MapSize | null): [number, number] | null {
  if (t.at) return [t.at[0], t.at[1]];
  if (!t.uv || !map) return null;
  return [metres(t.uv[0] * map.width), metres(t.uv[1] * map.height)];
}
