// The GM's page of a 2D scene with its map raised. The map itself, its walls and its fog are drawn on the flat page:
// «Настроить карту» leads there.

import * as THREE from 'three';
import { raiseMap } from '../map3d/attach.ts';
import { sceneOfMap } from '../map3d/scene.ts';
import { otherView } from '../net/view-switch.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { lookAtPoint } from '../net/marks.ts';
import { calledLook } from './call-look.ts';
import { mountGmFloors } from './floors.ts';
import { startGmSession } from './net.ts';
import { replaySession } from './replay/run.ts';
import { isFreshScene, markFreshScene } from './scenes-tab.ts';
import { t } from '../../shared/i18n.ts';

export function startRaisedGm(page: ScenePage): void {
  const editFlat = (): void => {
    markFreshScene(page.id);
    location.assign(otherView('gm', true));
  };
  // a recorded session plays on the flat map: a player's eyes and the fog of the moment are drawn there
  if (replaySession()) return location.replace(otherView('gm', true) + location.search);
  // a scene just made: its map is set up first
  if (isFreshScene(page.id)) return editFlat();
  startGmSession(sceneOfMap(page), undefined, {
    editor: { open: editFlat },
    size: page.size,
    extend(table, resync) {
      const { ctx } = table;
      const { floors, buttons } = raiseMap(table, page, { resync, secretTip: t('Открыть потайную дверь: пока она закрыта, игроки видят стену') });
      const gridOn = (): boolean => table.store.settings().grid !== false;
      table.hudButtons.addTool({
        id: 'grid', label: t('Сетка'), icon: 'grid', setting: true, active: gridOn, toggle: () => table.store.setSettings({ grid: !gridOn() }),
      });
      table.store.on('settings', () => table.hudButtons.refresh());
      return {
        grouped: (group) => void mountGmFloors(table, { floors, buttons, map: page.map, size: page.size, look: (p) => lookAtPoint(ctx, new THREE.Vector3(...p)) }, group),
        call() {
          const { id } = floors.now();
          const everybody = id === null || floors.open(id);
          return {
            ...calledLook(ctx, floors),
            said: everybody ? t('Камеры игроков летят к вашему виду') : t('К вашему виду летят камеры тех, кто знает этот этаж'),
          };
        },
      };
    },
  });
}
