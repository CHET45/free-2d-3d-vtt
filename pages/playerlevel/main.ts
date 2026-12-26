import '../../engine/net/tv/tv.css';
import { openScene } from '../../engine/net/scene-data.ts';
import type { LevelPage } from '../../shared/level.ts';

void openScene<LevelPage>(async (scene) => {
  // the engine reads the scene's id as it loads (tools/config.mjs), so it is loaded after the id is known
  (globalThis as { __sceneId?: string }).__sceneId = scene.id;
  const [{ startPlayer }, { sceneOfLevel }] = await Promise.all([import('../../engine/net/player.ts'), import('../../engine/level3d/scene.ts')]);
  startPlayer(sceneOfLevel(scene));
}, false, 'level.json');
