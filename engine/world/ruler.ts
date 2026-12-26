import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { wayMetres, wayOver, withRise } from '../../shared/diagonal.ts';
import { formatDistance, formatFeet, metresToFeet } from '../../shared/units.ts';
import { measureNow } from '../settings/measure.ts';
import type { CameraRig } from './camera';
import { t } from '../../shared/i18n.ts';

export interface Ruler {
  group: THREE.Group;
  setActive(on: boolean): void;
  isActive(): boolean;
  /** Handles a plain click on the scene, `finger`: made with one; returns true when the ruler used it. */
  click(clientX: number, clientY: number, finger?: boolean): boolean;
  /** What a click would do now, for the tooltip. */
  hint(): string;
  /** A key by KeyboardEvent.code: Escape clears the path, Backspace drops its last point. False when there was nothing to do. */
  key(code: string): boolean;
  /** Applies the latest pointer move; returns true when the scene needs a redraw. */
  step(): boolean;
  /** Keeps the read-out in place and the line width right; call after the camera has moved. */
  place(width: number, height: number): void;
}

/** The figurine under a point of the screen: where it stands on its floor and how high over it, metres. */
export type FigureUnder = (clientX: number, clientY: number) => { id: string; p: THREE.Vector3; lift: number } | null;

interface Options {
  canvas: HTMLCanvasElement;
  rig: CameraRig;
  labelLayer: HTMLElement;
  /** World point under a screen position, or null over the sky. */
  pick(clientX: number, clientY: number): THREE.Vector3 | null;
  /** A click on a figurine means its feet, where they are drawn; absent, or null from it: the scene's own point. */
  figureAt?: FigureUnder;
}

const COLOR = 0xffd166;
const LIFT = 0.04;
/** A click this close to the last point on screen ends the path; a finger covers more. */
const CLOSE_PX = 12;
const CLOSE_TOUCH_PX = 24;
/** A double click on the last point: its first press has ended the path, and the second, this soon, must not wipe it. */
const DOUBLE_MS = 450;

function dotTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#1d2224';
  g.beginPath();
  g.arc(32, 32, 30, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(32, 32, 21, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Measures a path for movement: click point after point, the read-out sums the legs.
 * Double click (or a click on the last point) ends the path; Backspace drops the last point, Esc clears.
 */
export function createRuler(o: Options): Ruler {
  const group = new THREE.Group();
  group.name = 'ruler';
  group.visible = false;

  const lineMat = new LineMaterial({ color: COLOR, linewidth: 3.5, depthTest: false, transparent: true, toneMapped: false });
  const previewMat = new LineMaterial({
    color: COLOR, linewidth: 2.5, dashed: true, dashSize: 0.35, gapSize: 0.22, depthTest: false, transparent: true, opacity: 0.85, toneMapped: false,
  });
  const line = new Line2(new LineGeometry(), lineMat);
  const preview = new Line2(new LineGeometry(), previewMat);
  for (const l of [line, preview]) {
    l.renderOrder = 12;
    l.frustumCulled = false;
    l.visible = false;
  }
  const dotsGeo = new THREE.BufferGeometry();
  const dotsMat = new THREE.PointsMaterial({
    color: COLOR, map: dotTexture(), size: 13, sizeAttenuation: false, transparent: true, alphaTest: 0.4, depthTest: false, toneMapped: false,
  });
  const dots = new THREE.Points(dotsGeo, dotsMat);
  dots.renderOrder = 13;
  dots.frustumCulled = false;
  group.add(line, preview, dots);

  const label = document.createElement('div');
  label.className = 'ruler-label path hidden';
  o.labelLayer.appendChild(label);

  const pts: THREE.Vector3[] = [];
  const cursor = new THREE.Vector3();
  /** Of the points that are a figurine's feet: whose, and how high over its floor, metres. */
  const figures = new WeakMap<THREE.Vector3, { id: string; lift: number }>();
  const liftOf = (p: THREE.Vector3): number => figures.get(p)?.lift ?? 0;
  /** What the pointer means, written to `out`; false over the sky. */
  const spotAt = (x: number, y: number, out: THREE.Vector3): boolean => {
    const f = o.figureAt?.(x, y) ?? null;
    const p = f?.p ?? o.pick(x, y);
    figures.delete(out);
    if (!p) return false;
    out.copy(p);
    if (f) {
      out.y += f.lift;
      figures.set(out, { id: f.id, lift: f.lift });
    }
    return true;
  };
  let hasCursor = false;
  let done = false;
  /** When the path was ended, performance.now(). */
  let endedAt = 0;
  let active = false;
  let pendingHover: { x: number; y: number } | null = null;
  let changed = false;
  const tmp = new THREE.Vector3();
  const camDir = new THREE.Vector3();

  const lifted = (p: THREE.Vector3) => [p.x, p.y + LIFT, p.z];
  const setLine = (l: Line2, from: THREE.Vector3[]) => {
    l.visible = from.length >= 2;
    if (!l.visible) return;
    l.geometry.dispose();
    l.geometry = new LineGeometry().setPositions(from.flatMap(lifted));
    if ((l.material as LineMaterial).dashed) l.computeLineDistances();
  };
  const floorOf = (p: THREE.Vector3): number => p.y - liftOf(p);
  /** How much higher the end stands than the start when one of them is a figurine over its floor, metres: with the floors under both, one side of one more diagonal (as `reachFt`). */
  const airRise = (a: THREE.Vector3, b: THREE.Vector3): number => (liftOf(a) === 0 && liftOf(b) === 0 ? 0 : b.y - a.y);
  // With a rule of the cells the way over them counts, and the rise of the floors is told apart. The height of a figurine
  // counts as on the flat map: what the ends differ by is one more side of a diagonal
  const length = (list: THREE.Vector3[]): number => {
    const measure = measureNow();
    const [first, last] = [list[0], list[list.length - 1]];
    const up = airRise(first, last);
    if (measure.rule !== 'straight') return withRise(wayMetres(wayOver(list.map((p) => [p.x, p.z])), measure), up, measure);
    const leg = (p: THREE.Vector3, q: THREE.Vector3): number => Math.hypot(p.x - q.x, floorOf(p) - floorOf(q), p.z - q.z);
    const way = list.reduce((sum, p, i) => (i ? sum + leg(p, list[i - 1]) : 0), 0);
    if (liftOf(first) === 0 && liftOf(last) === 0) return way;
    // what the floors differ by is in `up` already
    const climb = floorOf(last) - floorOf(first);
    return withRise(Math.sqrt(Math.max(0, way * way - climb * climb)), up, measure);
  };

  const redraw = () => {
    const tail = !done && hasCursor && pts.length ? cursor : null;
    setLine(line, pts);
    setLine(preview, tail ? [pts[pts.length - 1], tail] : []);
    dotsGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap(lifted), 3));
    dotsGeo.computeBoundingSphere();
    group.visible = active && pts.length > 0;

    const all = tail ? [...pts, tail] : pts;
    if (all.length < 2) {
      label.replaceChildren();
      label.classList.add('hidden');
    } else {
      const total = length(all);
      const lines = [done ? t`Путь: ${formatDistance(total)}` : formatDistance(total)];
      const legs = all.length - 1;
      if (legs > 1) lines.push(t`последний отрезок ${formatDistance(length(all.slice(legs - 1)))}`);
      const high = Math.abs(airRise(all[0], all[legs]));
      const rise = floorOf(all[legs]) - floorOf(all[0]);
      // heights over one floor are the whole feet given to the figurines
      if (high > 0) lines.push(t`с разницей высот ${Math.abs(rise) < 0.01 ? formatFeet(Math.round(metresToFeet(high))) : formatDistance(high)}`);
      if (liftOf(all[0]) === 0 && liftOf(all[legs]) === 0 && Math.abs(rise) >= 0.3) lines.push(t`${rise > 0 ? t('выше') : t('ниже')} старта на ${formatDistance(Math.abs(rise))}`);
      label.replaceChildren(...lines.map((t) => Object.assign(document.createElement('div'), { textContent: t })));
    }
    changed = true;
  };

  const clear = () => {
    pts.length = 0;
    done = false;
    redraw();
  };

  const screenOf = (p: THREE.Vector3) => {
    const rect = o.canvas.getBoundingClientRect();
    tmp.copy(p).project(o.rig.camera);
    return [rect.left + (tmp.x * 0.5 + 0.5) * rect.width, rect.top + (-tmp.y * 0.5 + 0.5) * rect.height];
  };

  o.canvas.addEventListener('pointermove', (e) => {
    if (active && e.buttons === 0) pendingHover = { x: e.clientX, y: e.clientY };
  });
  o.canvas.addEventListener('pointerleave', () => {
    if (!active || !hasCursor) return;
    hasCursor = false;
    redraw();
  });

  return {
    group,
    setActive(on) {
      if (on === active) return;
      active = on;
      hasCursor = false;
      pendingHover = null;
      clear();
    },
    isActive: () => active,
    click(clientX, clientY, finger = false) {
      if (!active) return false;
      const nearLast = () => {
        const last = pts[pts.length - 1];
        const on = figures.get(last);
        if (on !== undefined && o.figureAt?.(clientX, clientY)?.id === on.id) return true;
        const [lx, ly] = screenOf(last);
        return Math.hypot(clientX - lx, clientY - ly) < (finger ? CLOSE_TOUCH_PX : CLOSE_PX);
      };
      if (done) {
        if (performance.now() - endedAt < DOUBLE_MS && nearLast()) return true;
        // A finished path stays on screen until the next click starts a new one
        pts.length = 0;
        done = false;
      }
      if (pts.length > 0 && nearLast()) {
        if (pts.length > 1) {
          done = true;
          endedAt = performance.now();
        } else {
          pts.length = 0;
        }
        redraw();
        return true;
      }
      const p = new THREE.Vector3();
      if (spotAt(clientX, clientY, p)) {
        pts.push(p);
        cursor.copy(p);
        hasCursor = false;
      }
      redraw();
      return true;
    },
    hint() {
      if (!pts.length || done) return t('Линейка: щёлкните, откуда идёт персонаж');
      if (pts.length === 1) return t('Щёлкните следующую точку пути');
      return t('Следующая точка; двойной щелчок — конец пути');
    },
    key(code) {
      if (!active || !pts.length) return false;
      if (code === 'Escape') {
        clear();
        return true;
      }
      if (code !== 'Backspace') return false;
      pts.pop();
      done = false;
      redraw();
      return true;
    },
    step() {
      if (pendingHover && active) {
        const { x, y } = pendingHover;
        pendingHover = null;
        if (pts.length && !done) {
          hasCursor = spotAt(x, y, cursor);
          redraw();
        }
      }
      const result = changed;
      changed = false;
      return result;
    },
    place(width, height) {
      lineMat.resolution.set(width, height);
      previewMat.resolution.set(width, height);
      const anchor = !done && hasCursor && pts.length ? cursor : pts[pts.length - 1];
      if (!group.visible || !anchor || !label.childElementCount) {
        label.classList.add('hidden');
        return;
      }
      tmp.copy(anchor).setY(anchor.y + 0.45);
      o.rig.camera.getWorldDirection(camDir);
      const behind = tmp.clone().sub(o.rig.camera.position).dot(camDir) < 0;
      tmp.project(o.rig.camera);
      if (behind || Math.abs(tmp.x) > 1.05 || Math.abs(tmp.y) > 1.05) {
        label.classList.add('hidden');
        return;
      }
      label.classList.remove('hidden');
      const x = (tmp.x * 0.5 + 0.5) * width;
      const y = (-tmp.y * 0.5 + 0.5) * height;
      label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    },
  };
}
