// The GM's page of a 2D scene with its map raised. The map itself, its walls and its fog are drawn on the flat page:
// «Настроить карту» leads there.

import * as THREE from 'three';
import { raiseMap } from '../map3d/attach.ts';
import { sceneOfMap } from '../map3d/scene.ts';
import { otherView } from '../net/view-switch.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { lookAtPoint } from '../net/marks.ts';
import { mountGmFloors } from './floors.ts';
import { startGmSession } from './net.ts';
import { isFreshScene, markFreshScene } from './scenes-tab.ts';
import { t } from '../../shared/i18n.ts';

export function startRaisedGm(page: ScenePage): void {
  const editFlat = (): void => {
    markFreshScene(page.id);
    location.assign(otherView('gm', true));
  };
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
          const { id, y } = floors.now();
          const { camera, controls } = ctx.rig;
          const target = controls.target.clone();
          // the players' pages tell the floor by the height of the spot looked at
          if (floors.of(target.y) !== floors.at()) {
            const way = target.clone().sub(camera.position);
            if (way.y < -0.01) target.copy(camera.position).addScaledVector(way, (y - camera.position.y) / way.y);
            target.y = y;
          }
          const everybody = id === null || floors.open(id);
          return {
            position: camera.position.toArray(), target: target.toArray(),
            said: everybody ? t('Камеры игроков летят к вашему виду') : t('К вашему виду летят камеры тех, кто знает этот этаж'),
          };
        },
      };
    },
  });
}
