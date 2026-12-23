import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export type WheelDevice = 'mouse' | 'touchpad';
export type WheelMode = 'auto' | WheelDevice;

export interface WheelInput {
  mode(): WheelMode;
  setMode(m: WheelMode): void;
  /** What the last scroll gesture looked like. */
  device(): WheelDevice;
  /** Called when auto-detection decides a different device is in use. */
  onDevice(fn: (d: WheelDevice) => void): void;
}

/** Wheel events further apart than this start a new gesture. */
const GESTURE_GAP = 250;

/**
 * A mouse wheel arrives in big notches (100+ px on Windows, or whole lines); a touchpad sends a stream
 * of small steps, often with some sideways movement. Only the first event of a gesture is judged by size,
 * since a fast two-finger swipe grows large later on.
 */
function looksLike(e: WheelEvent): WheelDevice {
  if (e.deltaMode !== 0) return 'mouse';
  const dx = Math.abs(e.deltaX);
  const dy = Math.abs(e.deltaY);
  if (dx > 0 && dy > 0) return 'touchpad';
  // Shift turns a mouse wheel sideways, so sideways alone counts only without it
  if (dx > 0 && !e.shiftKey) return 'touchpad';
  // Chrome and Safari on macOS report trackpad steps with this exact ratio
  const legacy = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  if (legacy && e.deltaY && legacy === -3 * e.deltaY) return 'touchpad';
  return Math.max(dx, dy) >= 50 ? 'mouse' : 'touchpad';
}

/**
 * Mouse: the wheel zooms (OrbitControls does it). Touchpad: two fingers pan, Shift + two fingers orbit,
 * a pinch zooms. The browser reports a pinch as a wheel event with Ctrl held, and OrbitControls already
 * treats it as zoom; here it only must never zoom the page. `aim` hears where a touchpad turn or pan starts (a new
 * gesture, or Shift pressed or let go in one), so the camera can turn about the point under the pointer and hold it.
 */
export function setupWheel(
  dom: HTMLElement,
  controls: OrbitControls,
  initial: WheelMode = 'auto',
  aim?: (kind: 'turn' | 'pan', clientX: number, clientY: number) => void,
): WheelInput {
  let mode = initial;
  let detected: WheelDevice = 'mouse';
  let gesture: WheelDevice = 'mouse';
  let last = -Infinity;
  let lastKind: 'turn' | 'pan' | null = null;
  const listeners: Array<(d: WheelDevice) => void> = [];

  const note = (d: WheelDevice) => {
    if (d === detected) return;
    detected = d;
    if (mode === 'auto') listeners.forEach((fn) => fn(d));
  };

  // Capture phase on the canvas runs before OrbitControls' own wheel listener
  dom.addEventListener('wheel', (e) => {
    const fresh = e.timeStamp - last > GESTURE_GAP;
    last = e.timeStamp;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      // A pinch comes in small steps; Ctrl + a real wheel in whole notches
      if (fresh && e.deltaMode === 0) note(Math.abs(e.deltaY) < 50 ? 'touchpad' : 'mouse');
      return;
    }
    const looks = looksLike(e);
    if (fresh) gesture = looks;
    else if (looks === 'touchpad') gesture = 'touchpad';
    note(gesture);

    const kind = mode === 'auto' ? gesture : mode;
    if (kind === 'mouse') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!controls.enabled) return;
    controls.dispatchEvent({ type: 'start' });
    const doing = e.shiftKey ? 'turn' : 'pan';
    if (fresh || doing !== lastKind) aim?.(doing, e.clientX, e.clientY);
    lastKind = doing;
    const h = dom.clientHeight || 1;
    if (e.shiftKey) {
      // With Shift some browsers move a vertical swipe into deltaX; either way it turns the view
      const sx = e.deltaX || 0;
      const sy = e.deltaX && !e.deltaY ? 0 : e.deltaY;
      controls.rotateLeft((-2 * Math.PI * sx * controls.rotateSpeed) / h);
      controls.rotateUp((-2 * Math.PI * sy * controls.rotateSpeed) / h);
    } else {
      controls.pan(-e.deltaX * controls.panSpeed, -e.deltaY * controls.panSpeed);
    }
    controls.dispatchEvent({ type: 'end' });
  }, { capture: true, passive: false });

  return {
    mode: () => mode,
    setMode(m) {
      mode = m;
    },
    device: () => (mode === 'auto' ? detected : mode),
    onDevice(fn) {
      listeners.push(fn);
    },
  };
}
