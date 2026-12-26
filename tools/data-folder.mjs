// The data folder (tools/paths.mjs): one folder outside the project with everything that is the GM's own.
//
//   campaign/   characters, figurines, pictures, the journal, abilities and things
//   scenes/     the scenes made in the browser
//   state/      what is revealed on the scenes, which one was played last
//   gm-key      the key of the GM's link
//   starter.json  the abilities and things of the project and its kits this folder has been given, with their hashes
//
// Nothing of a campaign that lies in the project is moved or copied. It stays where it is and gets the same starter
// abilities and things (`refreshInside`).

import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { nodeVersionProblem } from './node-version.mjs';
import { CAMPAIGN, KIT_DIR, KITS, places, ROOT } from './paths.mjs';

// An old Node reads no TypeScript: it gets the words of run.mjs about its version instead of a syntax error from here.
const { KIT_KINDS, played: playedIn, recordOf, refreshCampaign } = nodeVersionProblem() ? {} : await import('../server/kits.ts');

/** The folder given on the command line, absolute. `"D:\my table\"` reaches a program with the quote at its end. Throws on one inside the project. */
export function dataFolder(given, root = ROOT) {
  const dir = resolve(given.replace(/"$/, ''));
  const rel = relative(root, dir);
  if (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
    throw new Error(`Папка кампании должна лежать вне папки проекта, иначе она пропадёт вместе с ним при обновлении. Указана: ${dir}`);
  }
  return dir;
}

/**
 * Gives a campaign what came with a newer version: abilities and things it never had, and the new text of those the GM
 * has not changed, of the starter set and of every kit it took (server/kits.ts). What the GM changed stays as it is,
 * what the GM deleted is not brought back. `file`: what was given.
 */
const refresh = (file, campaign, from, kits = KITS) => refreshCampaign({ campaign, base: from === campaign ? null : from, kits, record: file });

/** `RestoreTo.starter` of server/campaign-restore.ts for the folders `at` (`places`). */
export const starterOf = (at, from = KIT_DIR) => ({ file: at.starterFile, of: (campaign) => recordOf({ campaign, base: from === at.campaignDir ? null : from }) });

/**
 * The same for a campaign inside the project, where Git tracked the starter abilities up to version 0.2: an update by
 * `git pull` takes them out of its folder, and they come back from `starter/`. Null: this copy has no such folder. A disk
 * that takes no file costs only that, the table starts all the same.
 */
export function refreshInside({ campaign = CAMPAIGN, from = KIT_DIR, file = join(ROOT, 'server', 'starter.json'), kits = KITS } = {}) {
  try {
    // where the starter set is the campaign itself only the kits it took are renewed
    const counts = refresh(file, campaign, from, kits);
    return from === campaign ? null : counts;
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
    // a table without abilities and things has nothing to cast or place
    for (const name of KIT_KINDS) if (existsSync(join(from, name))) cpSync(join(from, name), join(aside, name), { recursive: true });
    renameSync(aside, campaignDir);
    refresh(given, campaignDir, from);
    return { made: true, added: 0, updated: 0 };
  } catch (err) {
    throw new Error(`Папка кампании ${data} не открывается: ${err?.message ?? err}`);
  }
}

/** Whether somebody has already played in this campaign: it has characters. */
export const played = (campaign = CAMPAIGN) => playedIn(campaign);
