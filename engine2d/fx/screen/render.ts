import type { ScreenFrame2d, ScreenLabel2d, ScreenLayer2d, ScreenView2d } from './types.ts';
import { mergeScreenFrames2d } from './composition.ts';

const FONT = '"Arial Black", Impact, "Segoe UI", system-ui, sans-serif';
const GAP = 2;
interface LabelNode { node: HTMLElement; main: HTMLElement; layout: string; width: number; height: number }

/** Clamp only text whose unmodified anchor is in view; never pull an offscreen world label into view. */
export function screenLabelInView2d(label: Pick<ScreenLabel2d, 'kind' | 'x' | 'y'>, viewport: { width: number; height: number }): boolean {
  return label.kind !== 'text' || (label.x >= 0 && label.x <= viewport.width && label.y >= 0 && label.y <= viewport.height);
}

/** No document/window use at import time. The root must already establish a positioned viewport. */
export function mountScreenLayer2d(root: HTMLElement, options: { applyView?: (view: ScreenView2d) => void } = {}): ScreenLayer2d {
  const doc = root.ownerDocument;
  const overlay = doc.createElement('div'); overlay.className = 'fx2d-screen';
  overlay.setAttribute('aria-hidden', 'true');
  Object.assign(overlay.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden', zIndex: '20' });
  root.append(overlay);
  const labels = new Map<string, LabelNode>();
  const films = new Map<string, HTMLElement>();
  const widths = new Map<string, number>();
  let measure: CanvasRenderingContext2D | null | undefined;
  let disposed = false;
  let previous = '';
  let lastView = '';

  function style(node: HTMLElement, name: 'left' | 'top' | 'transform' | 'opacity' | 'clipPath', value: string): void {
    if (node.style[name] !== value) node.style[name] = value;
  }

  /** Measure the selected browser font once per text/style, independent of animated font size. */
  function widthUnits(text: string, italic: boolean): number {
    const key = `${italic}:${text}`;
    const cached = widths.get(key); if (cached !== undefined) return cached;
    measure ??= doc.createElement('canvas').getContext('2d');
    let width = 0;
    if (measure) {
      measure.font = `${italic ? 'italic ' : ''}900 100px ${FONT}`;
      for (const line of text.split('\n')) {
        const m = measure.measureText(line);
        const ink = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
        width = Math.max(width, m.width, Number.isFinite(ink) ? ink : 0);
      }
    } else {
      const probe = doc.createElement('span'); probe.textContent = text;
      Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', font: `${italic ? 'italic ' : ''}900 100px ${FONT}` });
      overlay.append(probe); width = probe.getBoundingClientRect().width; probe.remove();
    }
    if (widths.size >= 256) widths.delete(widths.keys().next().value!);
    widths.set(key, width / 100);
    return width / 100;
  }

  function labelNode(label: ScreenLabel2d, key: string, viewport: { width: number; height: number }): LabelNode {
    let live = labels.get(key);
    if (!live) {
      const node = doc.createElement('div'); node.className = `fx2d-label fx2d-${label.kind}`;
      const main = doc.createElement('div'); main.className = 'fx2d-main';
      main.textContent = label.vertical ? Array.from(label.text).join('\n') : label.text;
      node.append(main);
      if (label.sub) {
        const sub = doc.createElement('div'); sub.className = 'fx2d-sub'; sub.textContent = label.sub;
        Object.assign(sub.style, { fontSize: '0.34em', marginTop: '0.6em', WebkitTextStrokeWidth: '0.7px' }); node.append(sub);
      }
      live = { node, main, layout: '', width: 0, height: 0 };
      labels.set(key, live); overlay.append(node);
    }
    const fittedScale = label.kind === 'text' ? Math.max(1, label.scale) : 1;
    const availableWidth = Math.max(1, Math.min(label.maxWidth, viewport.width - 2 * GAP) / fittedScale);
    const availableHeight = Math.max(1, Math.min(label.maxHeight, viewport.height - 2 * GAP) / fittedScale);
    const layout = JSON.stringify([label.align, label.size, label.color, label.outline, label.bar, availableWidth, availableHeight]);
    if (layout !== live.layout) {
      let fontSize = label.size;
      if (label.vertical) {
        fontSize = Math.min(fontSize, availableHeight / (Math.max(1, Array.from(label.text).length) * 1.05 + (label.sub ? 1 : 0) + (label.bar ? 0.4 : 0)));
      } else {
        const units = Math.max(widthUnits(label.text, label.kind === 'banner'), widthUnits(label.sub, label.kind === 'banner') * 0.34) + (label.bar ? 0.7 : 0);
        const lines = label.text.split('\n').length * 1.05 + (label.sub ? label.sub.split('\n').length * 0.34 * 1.05 + 0.204 : 0) + (label.bar ? 0.4 : 0);
        // Include both stroke edges and a rounding allowance. A long name remains one fitted line.
        fontSize = Math.min(fontSize, Math.max(1, availableWidth - 8) / Math.max(units, 0.01), Math.max(1, availableHeight - 8) / lines);
      }
      Object.assign(live.node.style, { position: 'absolute', transformOrigin: `${label.align} center`,
        color: label.color, fontSize: `${fontSize}px`, fontFamily: FONT, fontWeight: '900',
        fontStyle: label.kind === 'banner' ? 'italic' : 'normal', textAlign: label.align,
        lineHeight: '1.05', width: 'max-content', boxSizing: 'border-box',
        maxWidth: `${availableWidth}px`, maxHeight: `${availableHeight}px`,
        whiteSpace: 'pre', overflowWrap: 'normal', textShadow: `0 2px 3px ${label.outline}`,
        WebkitTextStroke: `${label.kind === 'banner' ? Math.min(3, fontSize * 0.04) : 1}px ${label.outline}`,
        paintOrder: 'stroke fill', background: label.bar ? 'rgba(0,0,0,0.55)' : '', padding: label.bar ? '0.2em 0.35em' : '0' });
      if (label.vertical) Object.assign(live.main.style, { whiteSpace: 'pre', textAlign: 'center', margin: 'auto' });
      live.layout = layout;
      live.width = live.node.offsetWidth;
      live.height = live.node.offsetHeight;
    }
    const anchor = label.align === 'left' ? 0 : label.align === 'right' ? 1 : 0.5;
    let x = label.x; let y = label.y;
    if (label.kind === 'text' || label.vertical) {
      const w = live.width * label.scale; const h = live.height * label.scale;
      x = Math.max(GAP + anchor * w, Math.min(viewport.width - GAP - (1 - anchor) * w, x));
      y = Math.max(GAP + h / 2, Math.min(viewport.height - GAP - h / 2, y));
    }
    style(live.node, 'left', `${x}px`); style(live.node, 'top', `${y}px`);
    style(live.node, 'transform', `translate(${-anchor * 100}%, -50%) scale(${label.scale})`);
    style(live.node, 'opacity', String(label.opacity));
    style(live.node, 'clipPath', label.reveal < 1 ? `inset(0 ${(1 - label.reveal) * 100}% 0 0)` : '');
    return live;
  }

  return {
    render(input: ScreenFrame2d) {
      if (disposed) return;
      const viewport = { width: root.clientWidth, height: root.clientHeight };
      // Direct callers receive the same impact/shake safeguards as the cast-frame merger.
      const frame = mergeScreenFrames2d([input], viewport);
      const fingerprint = JSON.stringify([viewport, frame]);
      if (fingerprint === previous) return;
      previous = fingerprint;
      const wanted: HTMLElement[] = [];
      const usedLabels = new Set<string>(); const usedFilms = new Set<string>();
      frame.films.forEach((film, i) => {
        const key = `${i}:${film.mode}:${film.color}`; usedFilms.add(key);
        let node = films.get(key);
        if (!node) {
          node = doc.createElement('div'); node.className = `fx2d-film fx2d-${film.mode}`;
          Object.assign(node.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
          if (film.mode === 'vignette') node.style.background = `radial-gradient(ellipse at center, transparent 50%, ${film.color} 100%)`;
          else if (film.mode === 'impact') node.style.backdropFilter = 'grayscale(1) contrast(3) invert(1)';
          else node.style.backgroundColor = film.color;
          films.set(key, node);
        }
        style(node, 'opacity', String(film.opacity)); wanted.push(node);
      });
      frame.labels.forEach((label, i) => {
        if (!screenLabelInView2d(label, viewport)) return;
        const key = JSON.stringify([i, label.kind, label.vertical, label.text, label.sub]);
        usedLabels.add(key); wanted.push(labelNode(label, key, viewport).node);
      });
      for (const [key, live] of labels) if (!usedLabels.has(key)) { live.node.remove(); labels.delete(key); }
      for (const [key, node] of films) if (!usedFilms.has(key)) { node.remove(); films.delete(key); }
      if (overlay.children.length !== wanted.length || wanted.some((node, i) => overlay.children[i] !== node)) overlay.replaceChildren(...wanted);
      const view = JSON.stringify([frame.dim, frame.shake.x, frame.shake.y]);
      if (view !== lastView) { lastView = view; options.applyView?.({ dim: frame.dim, shake: { ...frame.shake } }); }
    },
    dispose() {
      if (disposed) return; disposed = true; overlay.remove(); labels.clear(); films.clear(); widths.clear();
      options.applyView?.({ dim: 0, shake: { x: 0, y: 0 } });
    },
  };
}
