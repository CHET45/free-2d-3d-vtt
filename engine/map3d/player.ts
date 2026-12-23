// The players' page of a 2D scene with its map raised.

import { startPlayer } from '../net/player.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { raiseMap } from './attach.ts';
import { sceneOfMap } from './scene.ts';

export const startRaisedPlayer = (page: ScenePage): void =>
  startPlayer(sceneOfMap(page), { extend: (table, resync) => raiseMap(table, page, { resync }) });
