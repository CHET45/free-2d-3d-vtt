// The data folder (tools/paths.mjs): one folder outside the project with everything that is the GM's own.
//
//   campaign/   characters, figurines, pictures, the journal, abilities and things
//   scenes/     the scenes made in the browser
//   state/      what is revealed on the scenes, which one was played last
//   gm-key      the key of the GM's link
//   starter.json  the abilities and things of the project this folder has been given, with their hashes
//
// Nothing of a campaign that lies in the project is moved or copied. It stays where it is and gets the same starter
// abilities and things (`refreshInside`).

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { CAMPAIGN, KIT_DIR, places, ROOT } from './paths.mjs';

/** What a new data folder takes from the project: a table without abilities and things has nothing to cast or place. */
const STARTER = ['abilities', 'library'];

/** The folder given on the command line, absolute. `"D:\my table\"` reaches a program with the quote at its end. Throws on one inside the project. */
export function dataFolder(given, root = ROOT) {
  const dir = resolve(given.replace(/"$/, ''));
  const rel = relative(root, dir);
  if (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
    throw new Error(`Папка данных должна лежать вне папки проекта, иначе она пропадёт вместе с ним при обновлении. Указана: ${dir}`);
  }
  return dir;
}

/**
 * Gives a campaign what came with a newer version: abilities and things it never had, and the new text of those the GM
 * has not changed. What the GM changed stays as it is, what the GM deleted is not brought back. `file`: what was given.
 */
function refresh(file, campaign, from) {
  const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
  let given = {};
  try {
    given = JSON.parse(readFileSync(file, 'utf8')) ?? {};
  } catch {
    // none yet, or not readable: what lies there and differs counts as the GM's
  }
  const now = { ...given };
  let [added, updated] = [0, 0];
  for (const kind of STARTER) {
    for (const name of existsSync(join(from, kind)) ? readdirSync(join(from, kind)) : []) {
      if (!name.endsWith('.json')) continue;
      const [theirs, mine, id] = [join(from, kind, name), join(campaign, kind, name), `${kind}/${name}`];
      const fresh = hash(theirs);
      const known = Object.hasOwn(given, id) ? given[id] : null;
      now[id] = fresh;
      if (known === fresh) continue;
      const there = existsSync(mine);
      if (there ? known === null || hash(mine) !== known : known !== null) continue;
      mkdirSync(join(campaign, kind), { recursive: true });
      cpSync(theirs, mine);
      if (there) updated++;
      else added++;
    }
  }
  if (JSON.stringify(now) !== JSON.stringify(given)) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
  return { added, updated };
}

/**
 * The same for a campaign inside the project, where Git tracked the starter abilities up to version 0.2: an update by
 * `git pull` takes them out of its folder, and they come back from `starter/`. Null: this copy has no such folder. A disk
 * that takes no file costs only that, the table starts all the same.
 */
export function refreshInside({ campaign = CAMPAIGN, from = KIT_DIR, file = join(ROOT, 'server', 'starter.json') } = {}) {
  if (from === campaign) return null;
  try {
    return refresh(file, campaign, from);
  } catch {
    return null;
  }
}

/**
 * Makes what is missing in the data folder. `made`: its campaign was made now; `added`, `updated`: how many abilities and
 * things of the project came into one that was there. `from`: where the project keeps them.
 */
export function prepareData(data, from = KIT_DIR) {
  const { campaignDir, scenesDir, stateDir } = places(data);
  const given = join(data, 'starter.json');
  try {
    for (const dir of [scenesDir, stateDir]) mkdirSync(dir, { recursive: true });
    // a folder that is there may still take no files: better said now than after the evening
    rmdirSync(mkdtempSync(join(data, '.writable-')));
    if (existsSync(campaignDir)) return { made: false, ...refresh(given, campaignDir, from) };
    // filled aside: a copy that breaks off must not look like a campaign the next time
    const aside = join(data, '.new-campaign');
    rmSync(aside, { recursive: true, force: true });
    mkdirSync(aside);
    for (const name of STARTER) if (existsSync(join(from, name))) cpSync(join(from, name), join(aside, name), { recursive: true });
    renameSync(aside, campaignDir);
    refresh(given, campaignDir, from);
    return { made: true, added: 0, updated: 0 };
  } catch (err) {
    throw new Error(`Папка данных ${data} не открывается: ${err?.message ?? err}`);
  }
}

/** Whether somebody has already played in this campaign: it has characters. */
export function played(campaign = CAMPAIGN) {
  const dir = join(campaign, 'characters');
  return existsSync(dir) && readdirSync(dir).some((n) => n.endsWith('.json'));
}
