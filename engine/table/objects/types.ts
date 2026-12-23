// The objects of the scene on one page: what the layer offers to the rest of the page, the card and the GM's tab.

import type { nothing, TemplateResult } from 'lit-html';
import type * as THREE from 'three';
import type { Id, ObjectBody, PartMat, Piece } from '../../../shared/model.ts';
import type { Blocker } from '../../../shared/objects/blockers.ts';

export interface ObjectsOptions {
  /** A painted pattern by name, from stage C's primitives; absent: zones and wear are drawn without a map. */
  pattern?(name: string): THREE.Texture | null;
  /** The cue of a break. */
  sound?(name: 'shatter'): void;
}
export interface ObjectHit { id: Id; point: THREE.Vector3; normal: THREE.Vector3 }
/** Position, normal and colour per vertex. */
export interface ShapeMesh { mat: PartMat; geometry: THREE.BufferGeometry }
export interface ObjectsLayer {
  selected(): Id | null;
  /** Also drops the selection of a figurine. */
  select(id: Id | null): void;
  onSelect(fn: (id: Id | null) => void): () => void;
  /** The front-most object under a screen point that this page draws: by its mesh or by its debris. A zone is picked by its chip, which is an element of the page. */
  pick(clientX: number, clientY: number): ObjectHit | null;
  /** Box of an object or of its wreck as drawn now, world metres. */
  boxOf(id: Id): THREE.Box3 | null;
  /** Footprints of an object as if it were solid, hidden or not: what the contact notice and the row's «на нём стоят» read. */
  footprint(id: Id): Blocker[];
  /** A translucent copy of a body for placing, dragging and the tools. The caller adds, moves and disposes it. */
  ghost(body: Extract<ObjectBody, { kind: 'shape' | 'zone' }>): { object: THREE.Object3D; dispose(): void };
  /**
   * Triangles of what stands still inside a box, world metres (11.3). `hidden` false: nothing that players cannot see.
   * `without`: objects left out whole (the one that breaks). Resting wreck pieces are never
   * among the triangles: `looseNear` answers them.
   */
  staticNear(box: THREE.Box3, o: { hidden: boolean; without?: readonly Id[] }): Float32Array;
  /** The resting pieces inside a box, with the wreck each belongs to; `hidden` as above. Empty until stage F. */
  looseNear(box: THREE.Box3, o: { hidden: boolean }): Array<{ id: Id; i: number; piece: Piece }>;
  /** Camera to the object, showing its level, as Table.focusToken does for a figurine. */
  focus(id: Id): void;
  /** The GM's block at the end of the card; the GM page fills it. */
  setExtra(fn: ((id: Id) => TemplateResult | typeof nothing) | null): void;
  /** The GM's lines under an object's hover tip (the scene's hint); the GM page fills it. */
  setTipExtra(fn: ((id: Id) => string) | null): void;
  dispose(): void;
}
