// How far a figurine was moved: a ring where it stood, a path along the floor and then straight up or down,
// a dot where it is now, and the distance in a label. Shown only on the screen that moves the figurine.

import type { RingWay } from '../state/stride.ts';
import * as THREE from 'three';
import { wayMetres, wayOf } from '../../../shared/diagonal.ts';
import type { Vec3 } from '../../../shared/model.ts';
import { onFloor } from '../../../shared/surface.ts';
import { formatDistance } from '../../../shared/units.ts';
import { measureNow } from '../../settings/measure.ts';
import { layOn } from './math.ts';
import { t } from '../../../shared/i18n.ts';

/** Keeps the overlay off the floor it lies on. */
const LIFT = 0.03;
/** A move shorter than this, metres, is not worth a read-out. */
const SHORTEST = 0.05;
/** From this height difference on the label says how much higher or lower. */
const RISE_SHOWN = 0.3;
/** Above this relative luminance white letters no longer read on the colour of the token. */
const LIGHT = 0.4;
const DARK_INK = '#1d2224';

export interface MoveMeasure {
  readonly group: THREE.Group;
  /**
   * Distance from a to b; the label sits over `labelAt`. `aUp`, `bUp`: the surfaces at the two ends (+Y when absent):
   * the ring and the dot lie on them, and a path from a wall or a ceiling runs straight.
   */
  show(a: THREE.Vector3, b: THREE.Vector3, labelAt: THREE.Vector3, color: string, aUp?: Readonly<Vec3>, bUp?: Readonly<Vec3>): void;
  hide(): void;
  /**
   * One more line under the distance (the ring of speed: «осталось 3 м»), or null for none; `warn` draws the read-out
   * amber. It stays until changed, through every `show`. `way`: the move as the speed counts it, for the distance beside it.
   */
  note(text: string | null, warn?: boolean, way?: RingWay): void;
  /** After the camera is final. `lift`: pixels to raise the label by, to clear what is drawn at the same spot. */
  place(camera: THREE.Camera, width: number, height: number, lift?: number): void;
  dispose(): void;
}

export function createMoveMeasure(labelLayer: HTMLElement): MoveMeasure {
  const overlay = <T extends THREE.Material>(material: T): T => Object.assign(material, { depthTest: false, transparent: true, toneMapped: false });
  const startRing = new THREE.Mesh(
    new THREE.RingGeometry(0.24, 0.3, 40).rotateX(-Math.PI / 2),
    overlay(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })),
  );
  const endDot = new THREE.Mesh(
    new THREE.CircleGeometry(0.09, 24).rotateX(-Math.PI / 2),
    overlay(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })),
  );
  const pathGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]);
  const path = new THREE.Line(pathGeometry, overlay(new THREE.LineBasicMaterial()));
  // the path changes under a bounding sphere computed once: never cull it
  path.frustumCulled = false;
  const group = new THREE.Group();
  group.name = 'token-measure';
  for (const part of [startRing, endDot, path]) {
    part.renderOrder = 10;
    group.add(part);
  }
  group.visible = false;

  const label = document.createElement('div');
  label.className = 'ruler-label tk-measure hidden';
  labelLayer.appendChild(label);

  const anchor = new THREE.Vector3();
  const point = new THREE.Vector3();
  const linear = new THREE.Color();
  let text = '';
  let tint = '';
  /** Metres along the floor, and the line of the height under them. */
  let long = 0;
  let lines: string[] = [];
  let extra: string | null = null;
  let way: RingWay | null = null;

  const render = (): void => {
    const all = [way ? formatDistance(way.m, way.mark) : formatDistance(long), ...lines, ...(extra === null ? [] : [extra])];
    const next = all.join('\n');
    if (next === text) return;
    text = next;
    label.replaceChildren(...all.map((line) => Object.assign(document.createElement('div'), { textContent: line })));
  };

  const hide = () => {
    group.visible = false;
    label.classList.add('hidden');
  };

  return {
    group,
    show(a, b, labelAt, color, aUp, bUp) {
      const flat = Math.hypot(b.x - a.x, b.z - a.z);
      const rise = b.y - a.y;
      if (flat < SHORTEST && Math.abs(rise) < SHORTEST) {
        hide();
        return;
      }
      group.visible = true;
      const start = layOn([a.x, a.y, a.z], aUp, LIFT);
      const end = layOn([b.x, b.y, b.z], bUp, LIFT);
      startRing.position.fromArray(start.p);
      startRing.quaternion.fromArray(start.q);
      endDot.position.fromArray(end.p);
      endDot.quaternion.fromArray(end.q);
      const corners = pathGeometry.getAttribute('position') as THREE.BufferAttribute;
      corners.setXYZ(0, start.p[0], start.p[1], start.p[2]);
      // along the floor, then up or down; from a wall or a ceiling straight to the end
      if (onFloor(aUp) && onFloor(bUp)) corners.setXYZ(1, b.x, a.y + LIFT, b.z);
      else corners.setXYZ(1, start.p[0], start.p[1], start.p[2]);
      corners.setXYZ(2, end.p[0], end.p[1], end.p[2]);
      corners.needsUpdate = true;
      anchor.copy(labelAt);

      if (color !== tint) {
        tint = color;
        for (const part of [startRing, endDot, path]) part.material.color.set(color);
        label.style.setProperty('--tk', color);
        // three keeps colours in linear light, which is what luminance is weighed in
        linear.set(color);
        const luminance = 0.2126 * linear.r + 0.7152 * linear.g + 0.0722 * linear.b;
        label.style.setProperty('--tk-ink', luminance > LIGHT ? DARK_INK : '#fff');
      }
      long = wayMetres(wayOf(b.x - a.x, b.z - a.z), measureNow());
      lines = [];
      if (Math.abs(rise) >= RISE_SHOWN) lines.push(t`${rise > 0 ? t('выше') : t('ниже')} на ${formatDistance(Math.abs(rise))}`);
      render();
    },
    hide,
    note(next, warn = false, now) {
      label.classList.toggle('warn', warn && next !== null);
      extra = next;
      way = next === null ? null : now ?? null;
      if (group.visible) render();
    },
    place(camera, width, height, lift = 0) {
      if (!group.visible) {
        label.classList.add('hidden');
        return;
      }
      point.copy(anchor).applyMatrix4(camera.matrixWorldInverse);
      const behind = point.z >= 0;
      point.applyMatrix4(camera.projectionMatrix);
      if (behind || Math.abs(point.x) > 1.05 || Math.abs(point.y) > 1.05) {
        label.classList.add('hidden');
        return;
      }
      label.classList.remove('hidden');
      const x = (point.x * 0.5 + 0.5) * width;
      const y = (-point.y * 0.5 + 0.5) * height - lift;
      label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    },
    dispose() {
      group.removeFromParent();
      label.remove();
      for (const part of [startRing, endDot, path]) {
        part.geometry.dispose();
        part.material.dispose();
      }
    },
  };
}
