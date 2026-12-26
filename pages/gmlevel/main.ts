import '../../engine/gm/lang/use.ts';
import '../../engine/gm/rescue.ts';
import { openScene } from '../../engine/net/scene-data.ts';
import type { LevelFound } from '../../engine/level3d/scene.ts';
import type { LevelGmPage } from '../../shared/level.ts';

void openScene<LevelGmPage>(async (scene) => {
  // the engine reads the scene's id as it loads (tools/config.mjs), so it is loaded after the id is known
  (globalThis as { __sceneId?: string }).__sceneId = scene.id;
  // the sight geometry goes by the level's data as well as by the page's code (server/level.ts `sightBuild`)
  const build = document.querySelector<HTMLMetaElement>('meta[name="scene-build"]');
  if (build && scene.build) build.content = scene.build;
  const [{ startGmSession }, { sceneOfLevel }, { createLevelEditor }] = await Promise.all([
    import('../../engine/gm/net.ts'), import('../../engine/level3d/scene.ts'), import('../../engine/gm/level-editor.ts'),
  ]);
  let found: LevelFound = { roof: null, parts: new Map(), tree: [], *guess() { return { roof: null, entry: null }; } };
  startGmSession(sceneOfLevel(scene, (f) => { found = f; }), undefined, undefined,
    (table, blind) => createLevelEditor(table, scene, found, { reload: () => location.reload(), blind }));
}, true, 'level.json');
