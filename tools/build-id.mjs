// The id of the build of a scene's GM page: which scene code a GM page runs, so the server takes the sight geometry
// (server/sight.ts) only from a page of the build it serves now, never from an open tab of an older one.
//
// The id is a hash of the sources the GM page is built from: engine/, shared/, pages/gm/, a 3D scene's folder (tests
// left out) and the version of three.js. The levels share one page and one id, and server/level.ts makes of it another for
// each. It travels in the page's HTML as <meta name="scene-build" content="…">:
//   - production: tools/build.mjs writes it into dist/<scene>/gm/index.html at build time; the server reads it back
//     from that file, so a rebuild while it runs moves the served build on;
//   - dev mode: server/server.mjs writes it into the GM page each time it serves the page, from the sources as they are
//     then; the server computes it again from the sources at each check, so a saved file makes every open tab stale
//     until it reloads (Vite reloads it on its own).

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { kindToBuild, pageDir, sceneDir, slash } from './config.mjs';
import { ROOT } from './paths.mjs';

export const BUILD_META = 'scene-build';

async function files(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await files(p)));
    else if (e.isFile() && !/\.test\.[cm]?[jt]s$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Sixteen hex digits naming the sources of the scene's GM page as they are now. */
export async function sceneBuildId(scene) {
  const dirs = [join(ROOT, 'engine'), join(ROOT, 'shared'), join(ROOT, 'pages', pageDir(scene, 'gm'))];
  // the folder of a 2D scene or of a level is data its pages ask for, not a source of theirs
  const kind = kindToBuild(scene);
  if (kind !== 'level') dirs.push(kind === '2d' ? join(ROOT, 'engine2d') : sceneDir(scene));
  const list = (await Promise.all(dirs.map(files))).flat();
  list.push(join(ROOT, 'node_modules', 'three', 'package.json'));
  const named = list.map((f) => [slash(relative(ROOT, f)), f]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const h = createHash('sha256');
  for (const [name, file] of named) {
    let bytes;
    try {
      bytes = await readFile(file);
    } catch {
      continue;
    }
    h.update(name).update('\0').update(String(bytes.length)).update('\0').update(bytes);
  }
  return h.digest('hex').slice(0, 16);
}

/** The page's HTML with the build id in its head (replacing one it may already carry). */
export function withBuildMeta(html, id) {
  const tag = `<meta name="${BUILD_META}" content="${id}" />`;
  const cleaned = html.replace(new RegExp(`\\s*<meta name="${BUILD_META}"[^>]*>`, 'g'), '');
  return /<head[^>]*>/i.test(cleaned) ? cleaned.replace(/<head[^>]*>/i, (m) => `${m}\n    ${tag}`) : `${tag}\n${cleaned}`;
}

/** The build id an HTML page carries; null without one. */
export function buildIdOf(html) {
  const m = new RegExp(`<meta name="${BUILD_META}" content="([0-9a-f]{16})"`).exec(html);
  return m ? m[1] : null;
}

/**
 * The build a GM page loaded now would run, for the server: in dev mode the id of the sources as they are; otherwise
 * the id the built page carries (`gmDir`/index.html), null when it carries none (built before ids). Rejects when the
 * page cannot be read or is half written (a build is putting it there): that says nothing about the build.
 */
export function servedBuild(scene, { dev, gmDir }) {
  if (dev) return () => sceneBuildId(scene);
  return async () => {
    const html = await readFile(join(gmDir, 'index.html'), 'utf8');
    if (!/<\/html>/i.test(html)) throw new Error('index.html is half written');
    return buildIdOf(html);
  };
}

/** A Vite plugin for the production build of the GM page: the id goes into its index.html. */
export function buildMetaPlugin(id) {
  return { name: 'scene-build-meta', transformIndexHtml: (html) => withBuildMeta(html, id) };
}
