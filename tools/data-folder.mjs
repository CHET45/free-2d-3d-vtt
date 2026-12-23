// The data folder (`--data`, tools/paths.mjs): one folder outside the project with everything that is the GM's own.
//
//   campaign/   characters, figurines, pictures, the journal, abilities and things
//   scenes/     the scenes made in the browser
//   state/      what is revealed on the scenes, which one was played last
//   gm-key      the key of the GM's link
//   starter.json  the abilities and things of the project this folder has been given, with their hashes
//
// Nothing of a campaign that lies in the project is moved or copied but the abilities and things that come with it.

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { CAMPAIGN, places, ROOT } from './paths.mjs';

/** What a new data folder takes from the project's campaign: a table without abilities and things has nothing to cast or place. */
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
 * Gives an old data folder what came with a newer version: abilities and things it never had, and the new text of those
 * the GM has not changed. What the GM changed stays as it is, what the GM deleted is not brought back.
 */
function refresh(data, campaign, from) {
  const file = join(data, 'starter.json');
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
 * Makes what is missing in the data folder. `made`: its campaign was made now; `added`, `updated`: how many abilities and
 * things of the project came into one that was there. `from`: the project's campaign.
 */
export function prepareData(data, from = CAMPAIGN) {
  const { campaignDir, scenesDir, stateDir } = places(data);
  try {
    for (const dir of [scenesDir, stateDir]) mkdirSync(dir, { recursive: true });
    if (existsSync(campaignDir)) return { made: false, ...refresh(data, campaignDir, from) };
    // filled aside: a copy that breaks off must not look like a campaign the next time
    const aside = join(data, '.new-campaign');
    rmSync(aside, { recursive: true, force: true });
    mkdirSync(aside);
    for (const name of STARTER) if (existsSync(join(from, name))) cpSync(join(from, name), join(aside, name), { recursive: true });
    renameSync(aside, campaignDir);
    refresh(data, campaignDir, from);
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
