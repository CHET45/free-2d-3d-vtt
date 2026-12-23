import scene from '@scene/scene';
import * as rigs from '@scene/rig/index.ts';
import { startPlayer } from '../../engine/net/player';
import { withRigs } from '../../engine/scene.ts';
import { followScene } from '../../engine/net/scene-follow.ts';

declare const __SCENE_ID__: string;

startPlayer(withRigs(scene, rigs));
followScene({ id: __SCENE_ID__ });
