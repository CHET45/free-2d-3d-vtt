import '../../engine/net/tv/tv.css';
import { openScene } from '../../engine/net/scene-data.ts';

void openScene(async (scene) => {
  // the engine reads the scene's id as it loads (tools/config.mjs), so it is loaded after the id is known
  (globalThis as { __sceneId?: string }).__sceneId = scene.id;
  const { startRaisedPlayer } = await import('../../engine/map3d/player.ts');
  startRaisedPlayer(scene);
});
