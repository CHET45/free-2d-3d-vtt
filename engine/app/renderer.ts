// The renderer of the page: how it is set up, the size it follows, and what happens when the browser takes its context.

import * as THREE from 'three';
import { t } from '../../shared/i18n.ts';
import { lostText, watchContextLoss } from '../context-loss.ts';
import { setMaxAnisotropy } from '../core/textures.ts';
import { watchDpr } from '../dpr.ts';
import type { QualityControl } from '../settings/control.ts';
import type { KeyValue } from '../shell/prefs.ts';
import { showFatal } from '../ui.ts';

/** Puts the canvas into the page; throws when the browser makes no context. */
export function createRenderer(root: HTMLElement, o: { smoothing: boolean; exposure: number }): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: o.smoothing, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // The sun's map is cached: loop.ts asks for a shadow pass only when something that casts or receives changed
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = o.exposure;
  root.appendChild(renderer.domElement);
  setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());
  return renderer;
}

/** The page cannot run: the canvas goes, and the page says what is wrong. */
export function giveUp(root: HTMLElement, renderer: THREE.WebGLRenderer, title: string, text: string): void {
  renderer.domElement.remove();
  renderer.dispose();
  showFatal(root, title, text);
}

/** The canvas follows the size of its place, from now on. `before`: first of all, for the browser's zoom or another monitor. */
export function followSize(root: HTMLElement, renderer: THREE.WebGLRenderer, o: { before(): void; resized(w: number, h: number): void }): void {
  const resize = () => {
    const w = root.clientWidth;
    const h = root.clientHeight;
    o.before();
    renderer.setSize(w, h, false);
    o.resized(w, h);
  };
  new ResizeObserver(resize).observe(root);
  resize();
  watchDpr(resize);
}

/**
 * The loop stops at once; when the browser gives the context back the page loads again (the table is on the server).
 * Answers whether the context is lost.
 */
export function watchLoss(root: HTMLElement, renderer: THREE.WebGLRenderer, kv: KeyValue, quality: QualityControl): () => boolean {
  watchContextLoss(renderer.domElement, {
    stop: () => renderer.setAnimationLoop(null),
    lost: () => showFatal(root, t('Графика остановлена'), lostText(quality)),
    reload: () => location.reload(),
    kv,
    after: (fn, ms) => {
      const timer = window.setTimeout(fn, ms);
      return () => window.clearTimeout(timer);
    },
  });
  return () => renderer.getContext().isContextLost();
}
