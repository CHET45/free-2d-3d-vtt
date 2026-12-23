// The data folder (`--data`, tools/paths.mjs): one folder outside the project with everything that is the GM's own.
//
//   campaign/   characters, figurines, pictures, the journal, abilities and things
//   scenes/     the scenes made in the browser
//   state/      what is revealed on the scenes, which one was played last
//   gm-key      the key of the GM's link
//
// Nothing of a campaign that lies in the project is moved or copied but the abilities and things that come with it.

import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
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
 * Makes what is missing in the data folder. Answers true when its campaign was made now. `from`: the project's campaign.
 */
export function prepareData(data, from = CAMPAIGN) {
  const { campaignDir, scenesDir, stateDir } = places(data);
  try {
    for (const dir of [scenesDir, stateDir]) mkdirSync(dir, { recursive: true });
    if (existsSync(campaignDir)) return false;
    // filled aside: a copy that breaks off must not look like a campaign the next time
    const aside = join(data, '.new-campaign');
    rmSync(aside, { recursive: true, force: true });
    mkdirSync(aside);
    for (const name of STARTER) if (existsSync(join(from, name))) cpSync(join(from, name), join(aside, name), { recursive: true });
    renameSync(aside, campaignDir);
    return true;
  } catch (err) {
    throw new Error(`Папка данных ${data} не открывается: ${err?.message ?? err}`);
  }
}

/** Whether somebody has already played in this campaign: it has characters. */
export function played(campaign = CAMPAIGN) {
  const dir = join(campaign, 'characters');
  return existsSync(dir) && readdirSync(dir).some((n) => n.endsWith('.json'));
}
