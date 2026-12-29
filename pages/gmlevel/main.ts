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
  const [{ startGmSession }, { sceneOfLevel }, { createLevelEditor }, { mountLevelFloors }, { mountSeeThrough }] = await Promise.all([
    import('../../engine/gm/net.ts'), import('../../engine/level3d/scene.ts'), import('../../engine/gm/level-editor.ts'), import('../../engine/level3d/floors.ts'), import('../../engine/level3d/see-through.ts'),
  ]);
  let found: LevelFound = { roof: null, storeys: null, parts: new Map(), tree: [], *guess() { return { roof: null, entry: null, storeys: [] }; }, *leaves() { return []; } };
  startGmSession(sceneOfLevel(scene, (f) => { found = f; }), undefined, undefined,
    {
      called: (part) => scene.nodes.find((n) => n.node === part)?.name ?? '',
      floors(table) {
        mountSeeThrough(table);
        return mountLevelFloors(table, scene);
      },
      editor: (table, sight) => createLevelEditor(table, scene, found, { reload: () => location.reload(), sight }),
    });
}, true, 'level.json');
