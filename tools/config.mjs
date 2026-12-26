// Shared paths and the Vite setup used by both the build and the dev server.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, SCENES, sceneFolders } from './paths.mjs';
import { bootLoaderPlugin } from './boot-loader.mjs';
import { sceneKindOf } from './zones.mjs';

export { ROOT, SCENES };
export const TEMPLATE = '_template';
/**
 * The pages every level is played by, a scene made of a GLB file (server/level.ts): the name to build them by before there
 * is one, `node tools/build.mjs _level`. No scene is called so: a folder starting with "_" is none.
 */
export const LEVELS = '_level';

export const slash = (p) => p.replace(/\\/g, '/');

/**
 * The folder a scene lies in and its kind; null when there is no such scene. The kind: '3d' when the scene holds a
 * scene.ts (code that builds the geometry), '2d' when it holds a map.json (a picture with its width and grid, played by
 * the 2D client: plan v2 of the 2D engine), 'level' when it holds a level.json (a GLB file played by the 3D client); the
 * rule is tools/zones.mjs `sceneKindOf`, which the border of the zones asks too. `scenes`: a folder, or several
 * (tools/paths.mjs `sceneFolders`), of which only the last, the project's, may hold scenes of code: they are built with
 * the project.
 */
export function findScene(name, scenes = sceneFolders()) {
  const all = [scenes].flat();
  for (const folder of all) {
    const kind = sceneKindOf(join(folder, name));
    if (kind !== null && (kind !== '3d' || folder === all.at(-1))) return { folder, kind };
  }
  return null;
}

export const sceneKind = (name, scenes = sceneFolders()) => findScene(name, scenes)?.kind ?? null;
/** The kind of what is built under this name: a scene, or LEVELS. */
export const kindToBuild = (name) => (name === LEVELS ? 'level' : sceneKind(name));

/** Why a scene of this name cannot be opened: two folders hold one, and neither may stand in for the other; else null. */
export function sceneClash(name, scenes = sceneFolders()) {
  const found = [scenes].flat().filter((folder) => sceneKind(name, folder) !== null);
  return found.length < 2 ? null
    : `Сцена «${name}» есть в двух папках: ${found.map((f) => join(f, name)).join(' и ')}. Оставьте одну; если вы переносили игру, уберите ту, что в папке проекта. Не переименовывайте: фигурки сцены привязаны к имени папки.`;
}

/** Scene folders that hold a scene.ts, a map.json or a level.json; folders starting with "_" are templates. */
export function listScenes(scenes = sceneFolders()) {
  const names = [scenes].flat().flatMap((folder) => (existsSync(folder) ? readdirSync(folder) : []));
  return [...new Set(names)].filter((name) => !name.startsWith('_') && sceneKind(name, scenes) !== null).sort();
}

/** A page that raises a flat map (engine/map3d): the 3D engine on the map of a 2D scene. */
const raised = (page) => page?.endsWith('3d') === true;

/** The pages of a scene: a flat one has a second pair, its map raised, at `/3d/` and `/gm/3d/`. */
export const pagesOf = (kind) => (kind === '2d' ? ['player', 'gm', 'player3d', 'gm3d'] : ['player', 'gm']);

/**
 * The folder of a page's sources for a scene: `pages/player` and `pages/gm`, `pages/player2d` and `pages/gm2d`, or
 * `pages/playerlevel` and `pages/gmlevel`; a raised page's is its name.
 */
export function pageDir(name, page, scenes = sceneFolders()) {
  const kind = name === LEVELS ? 'level' : sceneKind(name, scenes);
  return kind === 'level' ? `${page}level` : kind === '2d' && !raised(page) ? `${page}2d` : page;
}

/**
 * The folder of a built page. A 3D scene is code and has a build of its own; every 2D scene is played by one build,
 * its map comes from the server as data (server/scene-data.ts), and by another with the map raised; every level by one.
 */
export function distDir(kind, name, page, dist = join(ROOT, 'dist')) {
  if (kind === 'level') return join(dist, LEVELS, page);
  if (kind !== '2d') return join(dist, name, page);
  return raised(page) ? join(dist, '_3d', page.slice(0, -2)) : join(dist, '_2d', page);
}

/** Whether two scenes are played out of one folder of `dist/`: every flat one is, every level is, a 3D one has its own. */
export function samePages(a, b) {
  const dirs = (name) => {
    try {
      const kind = kindToBuild(name);
      return kind === null ? [] : pagesOf(kind).map((page) => distDir(kind, name, page));
    } catch {
      // its folder is gone
      return [];
    }
  };
  const of = dirs(b);
  return dirs(a).some((d) => of.includes(d));
}

export function sceneDir(name, scenes = sceneFolders()) {
  // nothing lies there: these pages are of no one scene
  if (name === LEVELS) return join(SCENES, LEVELS);
  const clash = sceneClash(name, scenes);
  if (clash) throw new Error(clash);
  const found = findScene(name, scenes);
  if (found) return join(found.folder, name);
  const code = [scenes].flat().find((folder) => sceneKindOf(join(folder, name)) === '3d');
  if (code) throw new Error(`Сцена «${name}» объёмная, она собирается вместе с проектом. Перенесите её папку из ${code} в ${SCENES}`);
  throw new Error(`Нет сцены «${name}». Есть: ${listScenes(scenes).join(', ') || '(пусто)'}`);
}

/** Files of the GM layer of a scene: gm.ts and anything in a gm/ folder. */
export function gmPaths(name) {
  const dir = sceneDir(name);
  return [join(dir, 'gm.ts'), join(dir, 'gm')].filter(existsSync);
}

export function walk(dir) {
  if (!existsSync(dir)) return [];
  if (!statSync(dir).isDirectory()) return [dir];
  return readdirSync(dir).flatMap((n) => walk(join(dir, n)));
}

/**
 * `@scene/...` points into the scene's folder; a scene without gm.ts gets an empty GM layer, a scene without
 * rig/index.ts no rigs.
 */
function scenePlugin(name) {
  const dir = slash(sceneDir(name));
  const EMPTY = '\0empty-gm';
  const NO_RIGS = '\0no-rigs';
  return {
    name: 'scene-alias',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (!id.startsWith('@scene/')) return null;
      const rest = id.slice('@scene/'.length);
      if (rest === 'gm' && !existsSync(join(dir, 'gm.ts')) && !existsSync(join(dir, 'gm', 'index.ts'))) return EMPTY;
      if (/^rig(\/index(\.ts)?)?$/.test(rest) && !existsSync(join(dir, 'rig', 'index.ts'))) return NO_RIGS;
      return this.resolve(`${dir}/${rest}`, importer, { skipSelf: true });
    },
    load(id) {
      if (id === NO_RIGS) return 'export const rigs = {};';
      return id === EMPTY ? 'export default undefined;' : null;
    },
  };
}

/**
 * The scenes whose rigs (`rig/index.ts`) the workshop's arena offers: those with a `rig/workshop.json`, whose `also`
 * names the other files of the scene the rigs import, relative to the scene. The example comes first, a later id wins.
 * Without any, the arena has no rigs and the workshop still builds.
 */
export const WORKSHOP_RIGS = readdirSync(SCENES)
  .filter((scene) => existsSync(join(SCENES, scene, 'rig', 'workshop.json')))
  .sort((a, b) => Number(b === 'example') - Number(a === 'example') || (a < b ? -1 : 1))
  .map((scene) => ({ scene, ...JSON.parse(readFileSync(join(SCENES, scene, 'rig', 'workshop.json'), 'utf8')) }));

/** The entries of WORKSHOP_RIGS whose scene has a rig/index.ts here. */
export const workshopRigs = (list = WORKSHOP_RIGS) => list.filter((r) => existsSync(join(SCENES, r.scene, 'rig', 'index.ts')));

/** `@workshop/rigs` of the workshop's page: `rigs`, those of workshopRigs() merged, `{}` when there are none. */
export function workshopRigsPlugin(list = WORKSHOP_RIGS) {
  const ID = '\0workshop-rigs';
  return {
    name: 'workshop-rigs',
    enforce: 'pre',
    resolveId: (id) => (id === '@workshop/rigs' ? ID : null),
    load(id) {
      if (id !== ID) return null;
      const found = workshopRigs(list);
      const imports = found.map((r, i) => `import { rigs as r${i} } from ${JSON.stringify(slash(join(SCENES, r.scene, 'rig', 'index.ts')))};\n`);
      return `${imports.join('')}export const rigs = { ${found.map((_, i) => `...r${i}`).join(', ')} };\n`;
    },
  };
}

const { version: VERSION } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

/** @param {{ page?: string, dev?: boolean, build?: string, plugins?: unknown[] }} [o] `build`: the id of the sources (build-id.mjs), shown in the menu beside the version */
export function viteConfig(name, { page, dev = false, build = '', plugins = [] } = {}) {
  const kind = kindToBuild(name);
  return {
    configFile: false,
    root: dev ? ROOT : join(ROOT, 'pages', pageDir(name, page)),
    base: dev ? '/' : './',
    logLevel: dev ? 'info' : 'warn',
    clearScreen: false,
    define: {
      // a page of a 2D scene or of a level learns its scene from the server (engine/net/scene-data.ts)
      __SCENE_ID__: kind !== '3d' ? 'globalThis.__sceneId' : JSON.stringify(name),
      __TABLE_VERSION__: JSON.stringify(`${VERSION} · ${dev ? 'dev' : build.slice(0, 7)}`),
    },
    plugins: [...(kind !== '3d' ? [] : [scenePlugin(name)]), bootLoaderPlugin(), ...plugins],
    // Campaign data and the relay state are written while the game runs; they are not sources
    server: { fs: { allow: [ROOT] }, watch: { ignored: ['**/campaign/**', '**/server/state/**'] } },
    // Pre-bundled at start: found on first use, lit-html would make the dev server reload the page
    optimizeDeps: {
      // the dev server serves these pages; the workshop's virtual @workshop/rigs would fail the scan and skip it all
      ...(dev ? { entries: pagesOf(kind).map((p) => `pages/${pageDir(name, p)}/index.html`) } : {}),
      include: ['lit-html', 'lit-html/directive.js', 'lit-html/directives/repeat.js', 'lit-html/directives/class-map.js', 'lit-html/directives/ref.js'],
    },
    build: {
      outDir: distDir(kind, name, page ?? 'player'),
      emptyOutDir: true,
      // how big a file came out and how long the plugins took is nothing to the person who starts a table and reads this window
      chunkSizeWarningLimit: Infinity,
      rolldownOptions: { checks: { bundlerTimings: false } },
      // a small model written into the code would hide its names from the leak check (tools/build.mjs `textOf`)
      assetsInlineLimit: (file) => (/\.glb$/i.test(file) ? false : undefined),
    },
  };
}
