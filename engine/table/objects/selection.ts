// The thing chosen on this page, who hears of a change, and the frame round it on the game master's page.

import * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import type { Table3D as Table } from '../stage3d.ts';

const OUTLINE_COLOR = 0xe8d9a8;

export interface Selection {
  now(): Id | null;
  /** Chooses a thing (nothing, when it cannot be); the selection of a figurine goes. */
  set(id: Id | null): void;
  /** The chosen thing left, or gave way to a figurine: the listeners hear of it, nothing is drawn anew. */
  leave(): void;
  onChange(fn: (id: Id | null) => void): () => void;
  /** The frame follows what is drawn. */
  outline(): void;
  dispose(): void;
}

/** `can`: whether a thing can be chosen. `boxOf`: its box as drawn now, world metres. */
export function createSelection({ ctx, store, role }: Table, { can, boxOf }: { can(id: Id): boolean; boxOf(id: Id): THREE.Box3 | null }): Selection {
  let selected: Id | null = null;
  const listeners = new Set<(id: Id | null) => void>();
  let frame: THREE.Box3Helper | null = null;
  const emit = () => {
    for (const fn of [...listeners]) fn(selected);
  };
  const outline = () => {
    if (role !== 'gm') return;
    const box = selected !== null ? boxOf(selected) : null;
    if (!box) {
      if (frame) {
        frame.removeFromParent();
        frame.geometry.dispose();
        (frame.material as THREE.Material).dispose();
        frame = null;
      }
      return;
    }
    if (!frame) {
      frame = new THREE.Box3Helper(box.clone(), OUTLINE_COLOR);
      frame.name = 'objects-outline';
      ctx.scene.add(frame);
    } else {
      frame.box.copy(box);
    }
  };
  return {
    now: () => selected,
    set(id) {
      if (id !== null && !can(id)) return;
      if (id !== null && store.selection() !== null) store.select(null);
      if (id === selected) return;
      selected = id;
      outline();
      ctx.markDirty();
      emit();
    },
    leave() {
      if (selected === null) return;
      selected = null;
      outline();
      emit();
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    outline,
    dispose() {
      selected = null;
      outline();
      listeners.clear();
    },
  };
}
