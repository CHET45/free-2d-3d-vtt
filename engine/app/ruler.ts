// The ruler for movement, a path of clicked points: the tool of the switch `ruler` and of the key R.

import type * as THREE from 'three';
import { t } from '../../shared/i18n.ts';
import type { Input, InputMode } from '../input.ts';
import type { FrameHooks } from '../loop.ts';
import type { UI } from '../ui.ts';
import type { CameraRig } from '../world/camera.ts';
import { createRuler, type FigureUnder } from '../world/ruler.ts';

export interface RulerHost {
  canvas: HTMLCanvasElement;
  rig: CameraRig;
  ui: UI;
  /** Worked with fingers: the words speak of touches. */
  coarse: boolean;
  scene: THREE.Scene;
  input: Input;
  pick(clientX: number, clientY: number): THREE.Vector3 | null;
  figureAt: FigureUnder;
  addFrame(hooks: FrameHooks): () => void;
  /** The switch, as the player sees it. */
  on(): boolean;
  set(on: boolean): void;
}

/** Returns what the switch does to the tool. */
export function attachRuler({ canvas, rig, ui, coarse, scene, input, pick, figureAt, addFrame, on, set }: RulerHost): (on: boolean) => void {
  const ruler = createRuler({ canvas, rig, labelLayer: ui.labelLayer, pick, figureAt });
  scene.add(ruler.group);
  const mode: InputMode = {
    id: 'ruler',
    bodyClass: 'measuring',
    click: (p) => ruler.click(p.x, p.y, !p.mouse),
    hover: () => ({ tip: ruler.hint(), cursor: 'crosshair' }),
    // Escape with nothing measured comes back unused, and the arbiter ends the mode
    key: (k) => ruler.key(k.code),
    exit: (why) => {
      if (why !== 'leave') set(false);
    },
  };
  addFrame({ tick: () => ruler.step(), place: (w, h) => ruler.place(w, h), shadows: false });
  input.bindKey('KeyR', (k) => {
    if (k.repeat) return false;
    set(!on());
    return true;
  });
  return (active) => {
    ruler.setActive(active);
    if (active) {
      input.enter(mode);
      ui.flashHint(coarse
        ? t('Линейка: касайтесь точек пути; второе касание последней — конец')
        : t('Линейка: щёлкайте по точкам пути, двойной щелчок — конец, Esc — стереть'));
    } else {
      input.leave('ruler');
    }
  };
}
