// Whether the workshop page a table serves (dist/_workshop, tools/build-workshop.mjs --table) is built, and out of the
// sources as they are now. Asked by the server at each opening of the page, while people play: the disk is read beside it.

import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { slash, workshopRigs } from './config.mjs';
import { CAMPAIGN_FORBIDDEN, ROOT, SCENES, unfinished } from './paths.mjs';
import { BROWSER_SERVER } from './workshop-boundary.mjs';

export const TABLE_WORKSHOP = join(ROOT, 'dist', '_workshop');

/** Whether a file of scenes/ belongs to a rig lent to the workshop, by its path from the root. */
export const rigFileOf = (rigs) => (path) => rigs.some((r) => path.startsWith(`scenes/${r.scene}/rig/`) || (r.also ?? []).some((f) => path === `scenes/${r.scene}/${f}`));

/** Every file the page is built of, and what its build is checked by. */
async function sources() {
  const rigs = workshopRigs();
  const [ofRig, theirs] = [rigFileOf(rigs), [...new Set(rigs.map((r) => join(SCENES, r.scene)))]];
  const folders = [...['engine', 'shared', 'tools', join('pages', 'workshop')].map((d) => join(ROOT, d)), ...theirs];
  const found = await Promise.all(folders.map(async (dir) => (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name))
    .filter((f) => !theirs.includes(dir) || ofRig(slash(relative(ROOT, f))))));
  return [...found.flat().filter((f) => !/\.test\.[cm]?[jt]s$/.test(f)), ...BROWSER_SERVER.map((f) => join(ROOT, f)), ...[CAMPAIGN_FORBIDDEN].filter(existsSync)];
}

export async function workshopFresh(dir = TABLE_WORKSHOP) {
  const built = await stat(join(dir, 'index.html')).catch(() => null);
  if (built === null || existsSync(unfinished(dir))) return false;
  const times = await Promise.all((await sources()).map((f) => stat(f).then((s) => s.mtimeMs, () => 0)));
  return times.every((t) => t < built.mtimeMs);
}
