// What is drawn over the picture (banners, floating text, flashes) and the CSS of the WebGL canvas (shake,
// impact frame): screen effects look the same from every camera.
import * as THREE from 'three';
import './fx.css';
import type { FxHost } from './host.ts';

export interface ScreenLayer {
  /** Size of the picture in CSS pixels. */
  readonly width: number;
  readonly height: number;
  /** Queue a drawing for this frame. It runs in paint(), with a context scaled to CSS pixels, after the camera is final. */
  draw(fn: (g: CanvasRenderingContext2D, width: number, height: number) => void): void;
  /** World point to CSS pixels; null behind the camera. Valid inside a queued drawing. */
  project(p: THREE.Vector3): { x: number; y: number } | null;
  /** Add to this frame's shake, in fractions of the smaller screen side. */
  shake(dx: number, dy: number): void;
  /** Ask for the inverted impact frame this frame. */
  impact(): void;
  /** End of tick: write transform and filter of the WebGL canvas and the overlay; empty strings when nobody asked. */
  apply(): void;
  /** In place(): clear the overlay and run the queued drawings. */
  paint(width: number, height: number): void;
  dispose(): void;
}

/** Largest shake, as a fraction of the smaller side; the 4% zoom hides the edges it would uncover. */
const SHAKE_MAX = 0.02;
const IMPACT = 'grayscale(1) contrast(3) invert(1)';

const clamp = (v: number, m: number): number => (v > m ? m : v < -m ? -m : v);

export function createScreen(host: Pick<FxHost, 'root' | 'renderer' | 'camera'>): ScreenLayer {
  const overlay = document.createElement('canvas');
  overlay.className = 'fx-overlay';
  host.root.appendChild(overlay);
  const g = overlay.getContext('2d');
  const canvasStyle = host.renderer.domElement.style;
  // Whatever the canvas carried before is what it gets back, so a stopped effect leaves no trace in its style.
  const base = { transform: canvasStyle.transform, filter: canvasStyle.filter };

  let width = host.root.clientWidth;
  let height = host.root.clientHeight;
  const queue: Array<(g: CanvasRenderingContext2D, w: number, h: number) => void> = [];
  // Set by apply(): a drawing queued after it belongs to a new frame, and the old frame was never painted.
  let sealed = false;
  let drawn = false;
  let sx = 0;
  let sy = 0;
  let hit = false;
  let written = { transform: '', filter: '' };
  const v = new THREE.Vector3();

  function write(transform: string, filter: string): void {
    if (transform === written.transform && filter === written.filter) return;
    written = { transform, filter };
    canvasStyle.transform = transform || base.transform;
    canvasStyle.filter = filter || base.filter;
    overlay.style.transform = transform;
  }

  return {
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    draw(fn) {
      if (sealed) {
        queue.length = 0;
        sealed = false;
      }
      queue.push(fn);
    },
    project(p) {
      v.copy(p).applyMatrix4(host.camera.matrixWorldInverse);
      if (v.z >= 0) return null;
      v.applyMatrix4(host.camera.projectionMatrix);
      return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height };
    },
    shake(dx, dy) {
      sx += dx;
      sy += dy;
    },
    impact() {
      hit = true;
    },
    apply() {
      let transform = '';
      if (sx !== 0 || sy !== 0) {
        const side = Math.min(width, height);
        const x = Math.round(clamp(sx, SHAKE_MAX) * side * 100) / 100;
        const y = Math.round(clamp(sy, SHAKE_MAX) * side * 100) / 100;
        transform = `translate(${x}px, ${y}px) scale(1.04)`;
      }
      write(transform, hit ? IMPACT : '');
      sx = 0;
      sy = 0;
      hit = false;
      sealed = true;
    },
    paint(w, h) {
      if (queue.length === 0 && !drawn) return;
      width = w;
      height = h;
      if (!g) {
        queue.length = 0;
        return;
      }
      const dpr = Math.min((globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1, 2);
      const bw = Math.round(w * dpr);
      const bh = Math.round(h * dpr);
      if (overlay.width !== bw || overlay.height !== bh) {
        overlay.width = bw;
        overlay.height = bh;
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      for (const fn of queue) {
        g.save();
        try {
          fn(g, w, h);
        } catch {
          // a drawing runs every frame: one that fails would flood the console, and the next drawing must still run
        }
        g.restore();
      }
      drawn = queue.length > 0;
      queue.length = 0;
      sealed = false;
    },
    dispose() {
      queue.length = 0;
      canvasStyle.transform = base.transform;
      canvasStyle.filter = base.filter;
      overlay.remove();
    },
  };
}
