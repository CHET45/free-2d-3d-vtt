// What the scroll gestures come from, a mouse or a touchpad: the player's choice, kept in the browser, and the hints.

import { t } from '../../shared/i18n.ts';
import type { UI } from '../ui.ts';
import type { WheelInput, WheelMode } from '../world/wheel.ts';

const WHEEL_KEY = 'dnd3d-wheel';

function loadWheelMode(): WheelMode {
  try {
    const v = localStorage.getItem(WHEEL_KEY);
    return v === 'mouse' || v === 'touchpad' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

function saveWheelMode(mode: WheelMode): void {
  try {
    localStorage.setItem(WHEEL_KEY, mode);
  } catch {
    /* private mode: back to auto next time */
  }
}

const WHEEL_HINTS = {
  touchpad: t('Тачпад: два пальца — сдвиг, щипок — приближение, Shift + два пальца — поворот'),
  mouse: t('Мышь: колесо — приближение, левая кнопка — поворот, правая — сдвиг'),
};

/** Puts the kept choice in force; returns what the help card's row calls with a new one. */
export function bindWheel(wheel: WheelInput, ui: UI): (mode: WheelMode) => void {
  wheel.setMode(loadWheelMode());
  ui.setWheel(wheel.mode(), wheel.device());
  // Each device's controls are hinted once, the first time it is noticed
  const hinted = new Set<string>();
  wheel.onDevice((d) => {
    ui.setWheel(wheel.mode(), d);
    if (!hinted.has(d)) ui.flashHint(WHEEL_HINTS[d]);
    hinted.add(d);
  });
  return (mode) => {
    wheel.setMode(mode);
    saveWheelMode(mode);
    ui.setWheel(mode, wheel.device());
    if (mode !== 'auto') ui.flashHint(WHEEL_HINTS[mode]);
  };
}
