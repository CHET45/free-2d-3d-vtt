// The switches of the scene menu: which there are, their states (`AppContext.state`), and who hears of a change.

import type * as THREE from 'three';
import { t } from '../../shared/i18n.ts';
import type { BuiltScene } from '../scene.ts';
import { LOOSE } from '../surfaces.ts';
import type { QualityControl } from '../settings/control.ts';
import { legacyQuality, pageSwitches, type QualitySettings } from '../settings/quality.ts';
import type { ButtonDef, UI } from '../ui.ts';
import type { AppOptions } from './context.ts';
import { levelKey } from './levels.ts';

/** Whether the scene has something the cutaway takes away: a roof or walls, or loose geometry, where a wall is opened before a figurine (engine/level3d/hole.ts). */
export function hasCutawayOf(built: Pick<BuiltScene, 'roof' | 'walls' | 'levels'>): boolean {
  let roofHasMesh = false;
  built.roof.traverse((o) => (roofHasMesh ||= (o as THREE.Mesh).isMesh === true));
  return built.walls.length > 0 || roofHasMesh || built.levels.some((l) => LOOSE in l.group.userData);
}

/** The buttons of the menu and the states the page starts with. */
export function switchesOf(built: BuiltScene, o: { hasCutaway: boolean; storeys: boolean; coarse: boolean; quality: QualityControl; extra: NonNullable<AppOptions['toggles']> }): { buttons: ButtonDef[]; state: Record<string, boolean> } {
  const upper = built.levels.slice(1);
  const buttons: ButtonDef[] = [];
  if (o.hasCutaway) buttons.push({ id: 'cutaway', label: t('Срез'), tip: t('Скрывать крышу и стены, обращённые к камере') });
  if (!o.storeys) for (const l of upper) {
    buttons.push({ id: levelKey(l.def.id), label: l.def.toggle ?? l.def.name, tip: t`Показать или скрыть: ${l.def.name.toLowerCase()} и всё выше` });
  }
  if (built.places.length) buttons.push({ id: 'labels', label: t('Подписи'), tip: t('Названия мест поверх сцены') });
  // The ruler is a switch too, but its button is in «Инструменты» of the bottom panel (engine/table/table.ts)
  if (built.tickers.length) buttons.push({ id: 'motion', label: t('Анимация'), tip: t('Декоративное движение сцены: пыль, вентиляторы, мерцание') });
  for (const x of o.extra) buttons.push({ id: x.id, label: x.label, tip: x.tip });
  // «Качество» grew into the graphics settings (settings/panel.ts): the menu «⋯» → «Настройки»

  const state: Record<string, boolean> = {
    cutaway: true,
    labels: !o.coarse,
    ruler: false,
    motion: o.quality.get().decor,
    // the choice: the governor's lowering never flips «Качество» (dice, figurine textures, zones keep the choice)
    quality: legacyQuality(o.quality.chosen()),
  };
  for (const l of upper) state[levelKey(l.def.id)] = true;
  for (const x of o.extra) {
    if (Object.hasOwn(state, x.id)) throw new Error(`Switch id "${x.id}" is already taken`);
    state[x.id] = x.on ?? true;
  }
  return { buttons, state };
}

export interface SwitchesHost {
  state: Record<string, boolean>;
  ui: UI;
  quality: QualityControl;
  /** What the built-in switches do to the scene, before the listeners hear of it. */
  level(): void;
  cutaway(): void;
  ruler(on: boolean): void;
  markDirty(): void;
}

export interface Switches {
  /** `AppContext.setToggle`. */
  set(id: string, value: boolean): void;
  /** `AppContext.onToggle`. */
  onChange(fn: (id: string, value: boolean) => void): () => void;
  /** Tells the listeners alone of a state that was set past `set`. */
  tell(id: string, value: boolean): void;
  /** `quality` and `motion` follow the graphics settings in force. */
  follow(s: QualitySettings): void;
  /**
   * The menu's «Анимация» shows the choice, marked while the governor holds decor off; `state.motion` is in force
   * (the loops, zones and rigs follow it). A click is then always a real change of the choice.
   */
  showMotion(): void;
}

export function createSwitches({ state, ui, quality, level, cutaway, ruler, markDirty }: SwitchesHost): Switches {
  const listeners: Array<(id: string, value: boolean) => void> = [];
  const tell = (id: string, value: boolean): void => listeners.forEach((fn) => fn(id, value));
  const showMotion = (): void => {
    const sw = pageSwitches(quality.chosen(), quality.get());
    ui.setToggle('motion', sw.motionShown);
    ui.setToggleNote('motion', sw.motionLowered ? t('сейчас остановлена: кадры шли медленно') : null);
  };
  return {
    set(id, value) {
      // From a script (the perf harness): a temporary layer over the graphics settings, never kept; their change
      // listener (`follow`) sets the switch and tells the listeners
      if (id === 'quality' || id === 'motion') {
        quality.override(id, value);
        if (id === 'motion') showMotion();
        else ui.setToggle(id, state[id]);
        return;
      }
      if (state[id] === value && id !== 'ruler') {
        ui.setToggle(id, value);
        return;
      }
      state[id] = value;
      ui.setToggle(id, value);
      if (id.startsWith('level:')) level();
      if (id === 'cutaway') cutaway();
      if (id === 'ruler') ruler(value);
      tell(id, value);
      markDirty();
    },
    onChange(fn) {
      listeners.push(fn);
      return () => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    tell,
    follow(s) {
      const sw = pageSwitches(quality.chosen(), s);
      for (const [id, value] of [['quality', sw.quality], ['motion', sw.motion]] as const) {
        if (state[id] === value) continue;
        state[id] = value;
        if (id === 'quality') ui.setToggle(id, value);
        tell(id, value);
      }
    },
    showMotion,
  };
}
