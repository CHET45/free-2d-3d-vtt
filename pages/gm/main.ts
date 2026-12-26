import '../../engine/gm/lang/use.ts';
import '../../engine/gm/rescue.ts';
import scene from '@scene/scene';
import gm from '@scene/gm';
import * as rigs from '@scene/rig/index.ts';
import { startGmSession } from '../../engine/gm/net.ts';
import { withRigs } from '../../engine/scene.ts';
import { followScene } from '../../engine/net/scene-follow.ts';

declare const __SCENE_ID__: string;

startGmSession(withRigs(scene, rigs), gm);
followScene({ id: __SCENE_ID__ });
