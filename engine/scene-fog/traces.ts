// What the viewer's characters saw and see no more, on a 3D scene: a pale figurine or thing standing where it was last
// seen, with its name under the pointer. It is a memory and nothing else: it cannot be chosen, aimed at or moved, and
// no list knows of it. The server says which there are (server/fog.ts `traces`), and takes one back when its place is
// seen empty or the figurine itself is seen again.

import * as THREE from 'three';
import { t } from '../../shared/i18n.ts';
import { normalizeLook } from '../../shared/figure.ts';
import type { FogGhost } from '../../shared/protocol.ts';
import { surfaceQuat, UP } from '../../shared/surface.ts';
import { objectsLayer } from '../table/objects/attach.ts';
import type { Table3D } from '../table/stage3d.ts';
import { tokenLayer } from '../table/tokens/attach.ts';
import './traces.css';
import { uiScale } from '../shell/ui-scale.ts';

/** The grey a remembered figurine is mixed with. */
const PALE = { color: 0x7d8792, amount: 0.3, opacity: 0.6 };
/** The name stands over a figurine's head, metres from its feet; over a thing at its middle. */
const HEAD = 2;

interface Trace { text: string; ghost: FogGhost; object: THREE.Object3D; dispose(): void }

export interface Traces {
  show(list: readonly FogGhost[]): void;
  dispose(): void;
}

export function createTraces(table: Table3D): Traces {
  const { ctx } = table;
  const held = new Map<string, Trace>();
  const label = document.createElement('div');
  label.className = 'sh-glass trace-name';
  label.hidden = true;
  ctx.ui.hud.appendChild(label);
  let live = true;

  function make(g: FogGhost): { object: THREE.Object3D; dispose(): void } | null {
    if (g.figure !== undefined) {
      const { name, portrait } = g.figure;
      return tokenLayer(ctx)?.manager.ghost(normalizeLook(g.figure.look), { name, portrait }, PALE) ?? null;
    }
    if (g.thing === undefined) return null;
    const made = objectsLayer(ctx)?.ghost(g.thing.body) ?? null;
    made?.object.scale.setScalar(g.thing.s);
    return made;
  }

  function show(list: readonly FogGhost[]): void {
    if (!live) return;
    const next = new Set(list.map((g) => g.key));
    for (const [key, x] of held) {
      if (next.has(key)) continue;
      x.dispose();
      held.delete(key);
    }
    for (const g of list) {
      const text = JSON.stringify(g);
      const was = held.get(g.key);
      if (was?.text === text) continue;
      was?.dispose();
      held.delete(g.key);
      const made = make(g);
      if (made === null) continue;
      const { object } = made;
      object.position.set(...g.p);
      object.quaternion.set(...surfaceQuat(g.up ?? UP));
      // a figurine's picture turns to the camera by itself
      if (g.thing !== undefined) object.rotateY(g.ry);
      object.visible = ctx.shownAt(g.p[1]);
      ctx.scene.add(object);
      held.set(g.key, { text, ghost: g, object, dispose: () => { object.removeFromParent(); made.dispose(); } });
    }
    point(null);
    ctx.markShadows();
  }

  // ── The name under the pointer ────────────────────────────────────────────
  const ray = new THREE.Raycaster();
  const at = new THREE.Vector3();
  let over: Trace | null = null;

  function place(): void {
    if (over === null) return;
    const { p, up } = over.ghost;
    const n = up ?? UP, h = over.ghost.figure === undefined ? 0.5 : HEAD;
    at.set(p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h).project(ctx.rig.camera);
    const box = ctx.renderer.domElement.getBoundingClientRect(), width = box.width / uiScale(), height = box.height / uiScale();
    label.style.transform = `translate(${Math.round((at.x + 1) / 2 * width)}px, ${Math.round((1 - at.y) / 2 * height)}px) translate(-50%, -100%)`;
  }
  function point(next: Trace | null): void {
    if (next === over) return;
    over = next;
    label.hidden = next === null;
    if (next === null) return;
    const name = next.ghost.figure?.name;
    label.textContent = name ? t`${name}: видели здесь` : t('Видели здесь');
    place();
  }
  function onMove(e: PointerEvent): void {
    if (held.size === 0 || e.buttons !== 0 || e.pointerType === 'touch') return point(null);
    const box = ctx.renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), ctx.rig.camera);
    let best: Trace | null = null, near = Infinity;
    for (const x of held.values()) {
      if (!x.object.visible) continue;
      const hit = ray.intersectObject(x.object, true)[0];
      if (hit !== undefined && hit.distance < near) [best, near] = [x, hit.distance];
    }
    point(best);
  }
  const canvas = ctx.renderer.domElement;
  const onLeave = () => point(null);
  canvas.addEventListener('pointermove', onMove, { passive: true });
  canvas.addEventListener('pointerleave', onLeave);
  const offs = [
    ctx.addFrame({ place }),
    ctx.onToggle((id) => {
      if (id.startsWith('level:')) for (const x of held.values()) x.object.visible = ctx.shownAt(x.ghost.p[1]);
    }),
  ];

  return {
    show,
    dispose() {
      show([]);
      live = false;
      for (const off of offs) off();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      label.remove();
    },
  };
}
