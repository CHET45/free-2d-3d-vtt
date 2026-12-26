import '../../engine/net/tv/tv.css';
import { openScene } from '../../engine/net/scene-data.ts';
import type { LevelPage } from '../../shared/level.ts';

void openScene<LevelPage>(async (scene) => {
  // the engine reads the scene's id as it loads (tools/config.mjs), so it is loaded after the id is known
  (globalThis as { __sceneId?: string }).__sceneId = scene.id;
  const [{ startPlayer }, { sceneOfLevel }, { mountLevelFloors }, { mountSeeThrough }] = await Promise.all([
    import('../../engine/net/player.ts'), import('../../engine/level3d/scene.ts'), import('../../engine/level3d/floors.ts'), import('../../engine/level3d/see-through.ts'),
  ]);
  startPlayer(sceneOfLevel(scene), {
    floors(table) {
      mountSeeThrough(table);
      return mountLevelFloors(table, scene);
    },
  });
}, false, 'level.json');
