// An assembled figure: the parts of a figure spec drawn onto the frames of a body and baked into one mesh, drawn
// with the toon material and an outline over the same geometry.

import * as THREE from 'three';
import { FIGURE_CATALOG, HUMAN_HEIGHT, figureKey, normalizeFigure } from '../../../shared/figure.ts';
import type { FigureSpec } from '../../../shared/figure.ts';
import { applySkin, createFigureMaterial, createOutlineMaterial } from './material.ts';
import { drawBody } from './parts/body.ts';
import { PARTS } from './parts/index.ts';
import type { PartContext, PartEntry, PartFlag } from './parts/types.ts';
import { createPen } from './pen.ts';
import type { BakedFigure } from './pen.ts';
import { rigFor } from './rig.ts';
import type { RigMetrics } from './rig.ts';
import type { FigurineVisual, VisualEnv, VisualKind, VisualMetrics } from './types.ts';

const NOTHING: PartEntry = { build() {} };
const SLOTS = ['body', 'head', 'face', 'hair', 'headwear', 'facewear', 'top', 'bottom', 'back', 'extra', 'held', 'offhand'] as const;

/** Pure: no DOM, no renderer, no three objects kept. `perSlot` holds the triangles each slot added. */
export function bakeFigure(spec: FigureSpec): BakedFigure & { rig: RigMetrics; perSlot: Record<string, number> } {
  const s = normalizeFigure(spec);
  const rig = rigFor(s.build, s.head);
  const pen = createPen(rig, s.colors);
  // extras are kept in the order they were added; the figure draws them in catalogue order
  const extras = FIGURE_CATALOG.extra.filter((p) => s.extras.includes(p.id)).map((p) => PARTS.extra[p.id]);
  const chosen: PartEntry[] = [
    PARTS.head[s.head], PARTS.face[s.face], PARTS.hair[s.hair], PARTS.headwear[s.headwear], PARTS.facewear[s.facewear],
    PARTS.top[s.top], PARTS.bottom[s.bottom], PARTS.back[s.back], ...extras, PARTS.held[s.held], PARTS.held[s.offhand],
  ];
  // every part may hide or trim another, whichever of them runs first
  const flags = new Set<PartFlag>(chosen.flatMap((entry) => entry.flags ?? []));
  const perSlot: Record<string, number> = Object.fromEntries(SLOTS.map((slot) => [slot, 0]));

  const draw = (slot: (typeof SLOTS)[number], entry: PartEntry, hand: PartContext['hand'] = null): void => {
    pen.reset();
    const before = pen.triangles();
    entry.build(pen, { spec: s, rig, has: (flag) => flags.has(flag), hand });
    perSlot[slot] += pen.triangles() - before;
  };
  draw('body', { build: drawBody });
  draw('head', PARTS.head[s.head]);
  draw('face', PARTS.face[s.face]);
  draw('hair', flags.has('hair-covered') ? NOTHING : PARTS.hair[s.hair]);
  draw('headwear', PARTS.headwear[s.headwear]);
  draw('facewear', PARTS.facewear[s.facewear]);
  draw('top', PARTS.top[s.top]);
  draw('bottom', PARTS.bottom[s.bottom]);
  draw('back', PARTS.back[s.back]);
  for (const extra of extras) draw('extra', extra);
  draw('held', PARTS.held[s.held], 'right');
  draw('offhand', PARTS.held[s.offhand], 'left');
  return { ...pen.bake(), rig, perSlot };
}

export interface FigureGeometry {
  /** Indexed; attributes position, normal, color, onormal, glow. Bounding sphere set. */
  geometry: THREE.BufferGeometry;
  rig: RigMetrics;
  triangles: number;
}

/** A baked figure as a geometry the figure and outline materials read. */
export function geometryOf(baked: BakedFigure): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(baked.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(baked.normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(baked.color, 3));
  geometry.setAttribute('onormal', new THREE.BufferAttribute(baked.onormal, 3));
  geometry.setAttribute('glow', new THREE.BufferAttribute(baked.glow, 1));
  geometry.setIndex(new THREE.BufferAttribute(baked.index, 1));
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(...baked.min), new THREE.Vector3(...baked.max));
  geometry.computeBoundingSphere();
  return geometry;
}

interface Shared {
  value: FigureGeometry;
  users: number;
}

/** Figures and pawns by what they look like: a crowd of one template is one geometry. */
const shared = new Map<string, Shared>();

/** One reference to the geometry under `key`, made by `make` when nobody holds it. Release disposes it with the last user. */
export function shareGeometry(key: string, make: () => FigureGeometry): { value: FigureGeometry; release(): void } {
  let entry = shared.get(key);
  if (!entry) {
    entry = { value: make(), users: 0 };
    shared.set(key, entry);
  }
  entry.users++;
  const held = entry;
  let released = false;
  return {
    value: held.value,
    release() {
      if (released) return;
      released = true;
      if (--held.users > 0) return;
      if (shared.get(key) === held) shared.delete(key);
      held.value.geometry.dispose();
    },
  };
}

/** Reference-counted by figureKey(spec): ten tokens of one template share one geometry. Disposed when the last user releases it. */
export function acquireFigureGeometry(spec: FigureSpec): { value: FigureGeometry; release(): void } {
  const canonical = normalizeFigure(spec);
  return shareGeometry(`figure|${figureKey(canonical)}`, () => {
    const baked = bakeFigure(canonical);
    return { geometry: geometryOf(baked), rig: baked.rig, triangles: baked.triangles };
  });
}

/**
 * A body and its outline over one shared geometry, each in a material of its own. The outline shows while quality is
 * on and the skin is opaque; the body casts a shadow while quality is on and never receives one.
 */
export function figureVisual(kind: VisualKind, held: { value: FigureGeometry; release(): void }, metrics: VisualMetrics, env: VisualEnv): FigurineVisual {
  const geometry = held.value.geometry;
  const triangles = held.value.triangles;
  const material = createFigureMaterial();
  const outlineMaterial = createOutlineMaterial(env.viewport);
  const body = new THREE.Mesh(geometry, material);
  body.name = 'body';
  // at this size a shadow on itself is noise, and a figure in the shade of a wall should stay readable
  body.receiveShadow = false;
  const outline = new THREE.Mesh(geometry, outlineMaterial);
  outline.name = 'outline';
  outline.castShadow = false;
  outline.receiveShadow = false;
  const object = new THREE.Group();
  object.name = kind;
  object.add(body, outline);

  let quality = env.quality;
  let faded = false;
  const update = (): void => {
    body.castShadow = quality;
    outline.visible = quality && !faded;
  };
  update();

  let disposed = false;
  return {
    kind,
    object,
    metrics,
    billboard: false,
    setSkin(skin) {
      applySkin(material, skin);
      faded = skin.opacity < 1;
      update();
    },
    setQuality(high) {
      quality = high;
      update();
    },
    // a body that casts a shadow is drawn a second time, into the shadow map
    stats() {
      const passes = 1 + (body.castShadow ? 1 : 0) + (outline.visible ? 1 : 0);
      return { triangles: triangles * passes, drawCalls: passes, textureBytes: 0 };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      material.dispose();
      outlineMaterial.dispose();
      held.release();
    },
  };
}

/** The figure of `spec`: feet at the origin, front along +Z, as tall as a human at scale 1. */
export function createAssembledFigure(spec: FigureSpec, env: VisualEnv): FigurineVisual {
  const held = acquireFigureGeometry(spec);
  const rig = held.value.rig;
  const hand = rig.frames.handR.p;
  const metrics: VisualMetrics = { height: HUMAN_HEIGHT, chest: rig.chestY, head: rig.headY, hand: [hand[0], hand[1], hand[2]], radius: 0.3 };
  return figureVisual('figure', held, metrics, env);
}
