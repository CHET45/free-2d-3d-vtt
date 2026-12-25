// One contract for every kind of figurine: the table, the look preview and the place ghost draw through it.

import type * as THREE from 'three';
import type { Look } from '../../../shared/figure.ts';
import type { AssetId } from '../../../shared/model.ts';
import type { Rig, RigFactory } from './rig-contract.ts';

export type VisualKind = 'figure' | 'standee' | 'model' | 'pawn' | 'rig';

/** Where and how a visual is drawn; the table has one, the preview has its own. */
export interface VisualEnv {
  assetUrl(id: AssetId): string;
  /** Outlines, body shadows, standees up to 2048 px instead of 1024, 1024 px model textures. */
  quality: boolean;
  /** A weak device: 512 px standees, 512 px model textures, half the texture budget. */
  weak: boolean;
  lighting: 'day' | 'dusk' | 'night';
  anisotropy: number;
  /** CSS-pixel size of the viewport; the owner keeps it current, visuals only read it (outline width). */
  viewport: THREE.Vector2;
  /** Compile shaders before the object is shown (renderer.compileAsync); optional. */
  warm?(object: THREE.Object3D): Promise<unknown>;
  /** An asynchronous load changed the picture: draw a frame. */
  invalidate(): void;
  /** The rig the scene offers under this id (`@scene/rig/index.ts`); absent or null: none, a grey pawn stands in. */
  rig?(id: string): RigFactory | null;
}

/** What a visual needs besides the look. */
export interface VisualInfo {
  /** For the monogram card: the character's name. */
  name: string;
  portrait: AssetId | null;
}

/** Metres above the floor the token stands on. */
export interface VisualMetrics {
  /** Top of the visual. */
  height: number;
  chest: number;
  head: number;
  /** Right hand in the token's frame (x is negative: the right side), for effects that start at a weapon. */
  hand: [number, number, number];
  /** Half-width of the footprint: picking tolerance. */
  radius: number;
}

export interface VisualStats { triangles: number; drawCalls: number; textureBytes: number }

/** Per-token appearance override. Neutral: opacity 1, tintAmount 0. */
export interface Skin { opacity: number; tint: THREE.Color; tintAmount: number }

/** One drawable thing of one kind. Feet at the origin, front along +Z, metres at Look.scale = 1. */
export interface FigurineVisual {
  readonly kind: VisualKind;
  readonly object: THREE.Object3D;
  /** At scale 1, without the base lift. */
  readonly metrics: VisualMetrics;
  /** True when the owner must turn it to the screen instead of to the token's facing. */
  readonly billboard: boolean;
  setSkin(skin: Skin): void;
  /** Outline and shadow casting on or off. */
  setQuality(high: boolean): void;
  stats(): VisualStats;
  /** Releases what it owns and its references to shared resources. Safe to call twice. */
  dispose(): void;
}

/** A visual that may still be loading. `object` is stable for the slot's whole life; its child is swapped. */
export interface VisualSlot {
  /** Add this to the scene graph. It carries Look.scale and sits 0.05 m up, on the base disc. */
  readonly object: THREE.Group;
  /** What is shown right now. */
  readonly kind: VisualKind;
  readonly status: 'loading' | 'ready' | 'fallback';
  /** Why the chosen kind is not shown, Russian, for the owner and the GM; null when all is well. */
  readonly problem: string | null;
  readonly billboard: boolean;
  /** Look.scale and the base lift applied. */
  readonly metrics: VisualMetrics;
  /** The rig drawn now, which its owner feeds a frame on every frame it animates; null for every other kind. */
  readonly rig: Rig | null;
  /** null: no look yet (the character card has not arrived): a grey pawn. Rebuilds only what changed. */
  setLook(look: Look | null, info: VisualInfo): void;
  setSkin(skin: Skin): void;
  setQuality(high: boolean): void;
  /** Try a failed download again now. */
  retry(): void;
  /** Fires after a swap or rebuild: kind, status, problem, billboard or metrics may have changed. */
  onChange(fn: () => void): () => void;
  stats(): VisualStats;
  dispose(): void;
}
