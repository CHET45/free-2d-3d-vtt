// Where the project's folders are on disk, in one place for the server and every tool. Node built-ins only, so that
// server/server.mjs can import it before anything else loads.
//
// What belongs to the GM (the campaign, the scenes made in the browser, the key, what is revealed) lies inside the project
// or, when told so, in one data folder outside it: `--data <folder>` of tools/run.mjs and tools/campaign.mjs, or the
// environment variable VTT_DATA, which the server's child process and the tools it starts read too.

import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The project root, with a trailing separator. */
export const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** One folder per scene: scenes/<id>/scene.ts, gm.ts, meta.json, forbidden.txt. */
export const SCENES = join(ROOT, 'scenes');
/** The campaign the server and the tools use unless told another. */
export const CAMPAIGN = join(ROOT, 'campaign');
/** Names the whole campaign keeps from players, one per line. */
export const CAMPAIGN_FORBIDDEN = join(CAMPAIGN, 'forbidden.txt');
/** The scene relay's state files (reveals, switches), outside the campaign. */
export const RELAY_STATE = join(ROOT, 'server', 'state');

/** The environment variable that names the data folder. */
export const DATA_ENV = 'VTT_DATA';

/** The data folder, absolute; null when everything lies inside the project. */
export function dataDir(env = process.env) {
  const given = env[DATA_ENV]?.trim();
  return given ? resolve(given) : null;
}

/**
 * Where the GM's files are: `keyFile` holds the key of the GM's link, `crashLog` the errors nobody caught, `logFile` the
 * lines of the server's window.
 */
export function places(data = dataDir()) {
  if (data === null) {
    return { campaignDir: CAMPAIGN, scenesDir: SCENES, stateDir: RELAY_STATE, keyFile: join(ROOT, 'server', '.gm-key'), crashLog: join(ROOT, 'server', 'crash.log'), logFile: join(ROOT, 'server', 'server.log') };
  }
  return { campaignDir: join(data, 'campaign'), scenesDir: join(data, 'scenes'), stateDir: join(data, 'state'), keyFile: join(data, 'gm-key'), crashLog: join(data, 'crash.log'), logFile: join(data, 'server.log') };
}

/** A script of the project's folder as it is started on this computer: `start.cmd`, `./start.sh`. */
export const launcher = (name, platform = process.platform) => (platform === 'win32' ? `${name}.cmd` : `./${name}.sh`);

/** The folders scenes are looked for in. New ones are made in the first; with a data folder the project's come second. */
export const sceneFolders = (data = dataDir()) => (data === null ? [SCENES] : [places(data).scenesDir, SCENES]);

/** The campaign folder a command works on: the one given (`--dir`, `--campaign`), else the table's own. */
export const campaignDir = (given) => (given !== undefined ? resolve(given) : places().campaignDir);
