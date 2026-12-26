// The figurine of the look editor, drawn by its own renderer through the same visual slot and the same caches as
// the table, so what the editor shows is what the table draws, the fallback and its message included.

import * as THREE from 'three';
import { baseRadius } from '../../shared/figure.ts';
import type { Look } from '../../shared/figure.ts';
import type { AssetId } from '../../shared/model.ts';
import { uiScale } from '../shell/ui-scale.ts';
import { createLights } from '../world/lights.ts';
import { createVisualSlot } from './figure/visual.ts';
import type { RigFactory } from './figure/rig-contract.ts';
import type { VisualEnv, VisualInfo, VisualSlot, VisualStats } from './figure/types.ts';
import { createBase } from './tokens/chrome.ts';
import { billboardAngles } from './tokens/math.ts';
import { t } from '../../shared/i18n.ts';

export interface PreviewEnv {
  assetUrl(id: AssetId): string;
  lighting: 'day' | 'dusk' | 'night';
  weak: boolean;
  /** The scene's rigs (the table's VisualEnv carries them); absent: a rig look is the grey pawn with its problem. */
  rig?(id: string): RigFactory | null;
}
export interface PreviewStatus {
  state: 'loading' | 'ready' | 'fallback';
  /** The slot's problem text, Russian; null when there is nothing to say. */
  message: string | null;
  stats: VisualStats | null;
}
export interface LookPreview {
  /** Insert this node; it holds the canvas. */
  readonly element: HTMLElement;
  /** Call on every edit; coalesced to the next frame. */
  set(look: Look, info: VisualInfo): void;
  onStatus(fn: (s: PreviewStatus) => void): () => void;
  dispose(): void;
}

const WIDTH = 280;
const HEIGHT = 340;
/** The table's exposure when a scene sets none (app/renderer.ts). */
const EXPOSURE = 1.05;
/** The camera stands this many metres away per unit of Look.scale. */
const DISTANCE = 3.2;
/** Slightly above the figurine. */
const ELEVATION = THREE.MathUtils.degToRad(10);
/** Share of the field of view the figurine's height takes, so the top and the base keep a margin. */
const FILL = 0.8;
/** Radians per second of the slow turn. */
const SPIN = 0.45;
/** Radians per CSS pixel of a horizontal drag. */
const DRAG = 0.012;
/** The turn resumes this long after a drag ends. */
const RESUME_MS = 4000;
/** A frame after a long pause does not jump. */
const MAX_DT = 0.1;
const FLOOR_COLOR = 0x5d6168;
const STOPPED = t('Предпросмотр остановлен');

/**
 * The visual environment of the preview: the table's own settings for this renderer, and the scene's rigs, so a look of
 * kind rig is drawn by its rig as on the table (it was the grey pawn with «В сцене нет рига …» before).
 */
export function previewVisualEnv(
  env: PreviewEnv,
  o: { anisotropy: number; width: number; height: number; invalidate(): void; warm?: VisualEnv['warm'] },
): VisualEnv {
  const v: VisualEnv = {
    assetUrl: env.assetUrl,
    quality: true,
    weak: env.weak,
    lighting: env.lighting,
    anisotropy: o.anisotropy,
    viewport: new THREE.Vector2(o.width, o.height),
    invalidate: o.invalidate,
  };
  if (o.warm) v.warm = o.warm;
  const rigOf = env.rig;
  if (rigOf) v.rig = (id) => rigOf.call(env, id);
  return v;
}

/** null when a WebGL context cannot be created: the editor then says the preview is not available. */
export function createLookPreview(env: PreviewEnv, o: { width?: number; height?: number } = {}): LookPreview | null {
  const width = o.width ?? WIDTH;
  const height = o.height ?? HEIGHT;
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * uiScale());
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  renderer.setClearColor(0x000000, 0);

  const canvas = renderer.domElement;
  canvas.className = 'look-preview-canvas';
  const element = document.createElement('div');
  element.className = 'look-preview';
  element.appendChild(canvas);
  const notice = document.createElement('p');
  notice.className = 'look-preview-stopped';
  notice.textContent = STOPPED;
  notice.hidden = true;
  element.appendChild(notice);

  const scene = new THREE.Scene();
  // the table's own light preset, so a night scene reads in the editor as it will on the table
  createLights(scene, renderer, env.lighting, 4);
  const camera = new THREE.PerspectiveCamera(36, width / height, 0.05, 200);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: FLOOR_COLOR, roughness: 0.95 }),
  );
  floor.position.y = -0.002;
  scene.add(floor);

  // the token as the table builds it: a base with its notch, then the turn and the lean, then the slot
  const base = createBase();
  const turn = new THREE.Group();
  const lean = new THREE.Group();
  turn.add(lean);
  scene.add(base.mesh, turn);

  let slot: VisualSlot | null = null;
  let offSlot: (() => void) | null = null;
  let look: Look | null = null;
  let pending: { look: Look; info: VisualInfo } | null = null;
  const listeners = new Set<(s: PreviewStatus) => void>();

  let yaw = 0;
  let dirty = false;
  let dead = false;
  let lost = false;
  let frame = 0;
  let last = 0;
  let dragging: { id: number; x: number } | null = null;
  let resumeAt = 0;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  const angles = { azimuth: 0, tilt: 0 };
  const aim = new THREE.Vector3();
  const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  const visualEnv = previewVisualEnv(env, {
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    width,
    height,
    warm: (object) => renderer.compileAsync(object, camera, scene),
    invalidate: () => {
      dirty = true;
      kick();
    },
  });

  const status = (): PreviewStatus | null =>
    slot && { state: slot.status, message: slot.problem, stats: slot.stats() };

  function tell(): void {
    const s = status();
    if (!s) return;
    for (const fn of [...listeners]) fn(s);
  }

  /** Frames the camera on what is shown: 3.2 m per unit of scale away, the height filling most of the view. */
  function frameCamera(): void {
    const scale = look?.scale ?? 1;
    const tall = Math.max(0.4, slot?.metrics.height ?? 1.75 * scale);
    const distance = DISTANCE * scale;
    aim.set(0, tall / 2, 0);
    camera.position.set(0, aim.y + Math.sin(ELEVATION) * distance, Math.cos(ELEVATION) * distance);
    camera.lookAt(aim);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tall / 2 / FILL / distance));
    camera.near = distance / 50;
    camera.far = distance * 20;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    floor.scale.setScalar(Math.max(0.8, 1.2 * scale));
  }

  function apply(): void {
    if (!pending) return;
    const next = pending;
    pending = null;
    look = next.look;
    base.set(look.color, baseRadius(look), false);
    if (slot) {
      slot.setLook(look, next.info);
    } else {
      slot = createVisualSlot(look, next.info, visualEnv);
      lean.add(slot.object);
      offSlot = slot.onChange(() => {
        frameCamera();
        dirty = true;
        kick();
        tell();
      });
    }
    frameCamera();
    dirty = true;
    tell();
  }

  /** A hidden tab lays out at zero size: nothing is drawn there, and the resize observer wakes the preview. */
  const shown = () => element.isConnected && canvas.clientWidth > 0;
  const spins = (now: number) => !still?.matches && dragging === null && now >= resumeAt;

  function draw(): void {
    const card = slot?.billboard === true;
    billboardAngles(camera, angles);
    base.mesh.rotation.y = yaw;
    turn.rotation.y = card ? angles.azimuth : yaw;
    lean.rotation.x = card ? -angles.tilt : 0;
    renderer.render(scene, camera);
    dirty = false;
  }

  function tick(now: number): void {
    frame = 0;
    if (dead || lost) return;
    apply();
    if (!shown()) {
      last = 0;
      return;
    }
    const dt = last === 0 ? 0 : Math.min(MAX_DT, (now - last) / 1000);
    const turning = spins(now);
    if (turning) yaw += dt * SPIN;
    if (dirty || turning) draw();
    if (turning) {
      last = now;
      kick();
    } else {
      last = 0;
    }
  }

  function kick(): void {
    if (frame === 0 && !dead && !lost) frame = requestAnimationFrame(tick);
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    dirty = true;
    kick();
  }) : null;
  observer?.observe(element);

  const onDown = (e: PointerEvent): void => {
    if (e.button !== 0 || dragging !== null) return;
    dragging = { id: e.pointerId, x: e.clientX };
    canvas.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: PointerEvent): void => {
    if (dragging === null || e.pointerId !== dragging.id) return;
    yaw += (e.clientX - dragging.x) * DRAG;
    dragging.x = e.clientX;
    dirty = true;
    kick();
  };
  const onUp = (e: PointerEvent): void => {
    if (dragging === null || e.pointerId !== dragging.id) return;
    dragging = null;
    resumeAt = performance.now() + RESUME_MS;
    if (resumeTimer !== null) clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      resumeTimer = null;
      kick();
    }, RESUME_MS);
  };
  const onLost = (e: Event): void => {
    if (dead) return;
    e.preventDefault();
    lost = true;
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
    notice.hidden = false;
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('webglcontextlost', onLost);

  return {
    element,
    set(next, info) {
      if (dead) return;
      pending = { look: next, info: { name: info.name, portrait: info.portrait } };
      kick();
    },
    onStatus(fn) {
      const listener = (s: PreviewStatus): void => fn(s);
      listeners.add(listener);
      const now = status();
      if (now) listener(now);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      if (dead) return;
      dead = true;
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
      if (resumeTimer !== null) clearTimeout(resumeTimer);
      resumeTimer = null;
      listeners.clear();
      observer?.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('webglcontextlost', onLost);
      offSlot?.();
      slot?.object.removeFromParent();
      slot?.dispose();
      slot = null;
      base.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      scene.environment?.dispose();
      scene.environment = null;
      renderer.dispose();
      renderer.forceContextLoss();
      element.remove();
    },
  };
}
