import '../../engine/gm/lang/use.ts';
import '../../engine/gm/rescue.ts';
import { openScene } from '../../engine/net/scene-data.ts';

void openScene(async (scene) => {
  // the engine reads the scene's id as it loads (tools/config.mjs), so it is loaded after the id is known
  (globalThis as { __sceneId?: string }).__sceneId = scene.id;
  const { startRaisedGm } = await import('../../engine/gm/raised.ts');
  startRaisedGm(scene);
}, true);
