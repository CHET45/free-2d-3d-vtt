// What a click on the empty scene means: a place under it, and close up with a second one; and the way back.

import type * as THREE from 'three';
import { t } from '../../shared/i18n.ts';
import { bindHome } from '../home-key.ts';
import { bindStageKeys } from '../stage-keys.ts';
import type { Input } from '../input.ts';
import type { Place } from '../scene.ts';
import { POP_ESCAPE_ORDER } from '../shell/pop.ts';
import type { UI } from '../ui.ts';
import type { CameraRig } from '../world/camera.ts';
import { isDouble } from '../world/camera-aim.ts';
import type { Looks } from './looks.ts';

/** The flight to a detail hears a click after the figurines (100) and before the objects (90) and the places (0). */
const DETAIL_ORDER = 98;

export interface ClicksHost {
  rig: CameraRig;
  ui: UI;
  state: Record<string, boolean>;
  looks: Looks;
  /** The place under a point of the page. */
  place(clientX: number, clientY: number): Place | null;
}

export function bindClicks(input: Input, { rig, ui, state, looks, place }: ClicksHost): void {
  // An open popover takes Escape before the tool mode and every other binding (input-core.ts, OVER_MODE).
  // A field inside the popover answers its own Escape (pop.ts).
  input.bindKey('Escape', () => ui.shell.pop.escape(), POP_ESCAPE_ORDER);
  input.layer({
    click: (p) => {
      looks.focus(place(p.x, p.y), true);
      return true;
    },
    hover: (p) => {
      const at = place(p.x, p.y);
      return at ? { tip: at.name, cursor: 'pointer' } : null;
    },
  }, 0);

  // A double click (or a double tap) on the scene flies close to what is under it. A click on a figurine stays the
  // figurines' own (a second one takes it in hand); the first click of the two still selects an object or a place.
  // Its ray is kept from the first click, which may already have started a flight to a place
  let lastClick: { x: number; y: number; t: number; ray: THREE.Ray; cutaway: boolean } | null = null;
  let detailHinted = false;
  input.layer({
    click: (p) => {
      const prev = lastClick;
      lastClick = null;
      if (prev && isDouble(prev, p)) {
        // A locked camera flies nowhere: the click goes on as an ordinary one, and nothing here changes
        if (rig.isLocked() || !looks.detail(prev.ray, prev.cutaway)) return false;
        if (!detailHinted) ui.flashHint(t('Назад к общему плану — клавиша Home или «Общий план» в меню сцены'));
        detailHinted = true;
        return true;
      }
      lastClick = { x: p.x, y: p.y, t: p.t, ray: rig.rayAt(p.x, p.y), cutaway: state.cutaway };
      return false;
    },
  }, DETAIL_ORDER);
  // «Общий план» in one key: the first view of the scene; not from a text field, nor a key a control used itself (the
  // turn bar's first portrait); a focused button does not keep it. Under the GM's lock the camera stays
  bindHome(input, { locked: () => rig.isLocked(), show: looks.home });
  // without a mouse: arrows move the camera across the view (a figurine in hand takes them first), «+» and «−» zoom it
  bindStageKeys(input, { pan: (dx, dy) => rig.nudge(dx, dy), zoom: (k) => rig.zoomStep(k), locked: () => rig.isLocked() });
}
