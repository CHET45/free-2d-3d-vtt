// Where the project's folders are on disk, in one place for the server and every tool. Node built-ins only, so that
// server/server.mjs can import it before anything else loads.
//
// What belongs to the GM (the campaign, the scenes made in the browser, the key, what is revealed) lies in one data folder
// outside the project: the one of `--data <folder>` (tools/run.mjs, tools/campaign.mjs), else of the environment variable
// VTT_DATA, else the usual place of the system (`ownFolder`). A copy whose campaign already lies in the project's own
// folder `campaign/` keeps it there for good (`campaignInside`). The programs settle this once, `settleData`, and say it in
// VTT_DATA, which `places` and every process they start read; what is only imported, a test, never leaves the project.

import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The project root, with a trailing separator. */
export const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** One folder per scene: scenes/<id>/scene.ts, gm.ts, meta.json, forbidden.txt. */
export const SCENES = join(ROOT, 'scenes');
/** The campaign the server and the tools use unless told another. */
export const CAMPAIGN = join(ROOT, 'campaign');
/**
 * The abilities and things that come with the table. Published they lie apart in `starter/` (publish/export.mjs), so that
 * Git tracks nothing of a campaign; at home, where there is no such folder, they are those of the campaign itself.
 */
export const KIT_DIR = existsSync(join(ROOT, 'starter')) ? join(ROOT, 'starter') : CAMPAIGN;
/** The content kits a GM may add to a campaign with a button: kits/<id>/ (server/kits.ts). */
export const KITS = join(ROOT, 'kits');
/** Beside the folder of a built page while the build writes it: one that was cut off must not pass for a whole one. */
export const unfinished = (dir) => `${dir}.building`;
/** Names the whole campaign keeps from players, one per line. */
export const CAMPAIGN_FORBIDDEN = join(CAMPAIGN, 'forbidden.txt');
/** The scene relay's state files (reveals, switches), outside the campaign. */
export const RELAY_STATE = join(ROOT, 'server', 'state');

/** The environment variable that names the data folder. */
export const DATA_ENV = 'VTT_DATA';

/** The data folder named in the environment, absolute; null: everything lies inside the project. */
export function dataDir(env = process.env) {
  const given = env[DATA_ENV]?.trim();
  return given ? resolve(given) : null;
}

/** What a file manager leaves in a folder it has shown: no sign of a campaign. */
const LITTER = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/** Whether a folder holds a file at any depth. One that cannot be read counts as holding: nobody's campaign may be taken for none. */
export function holdsFiles(dir) {
  try {
    if (!lstatSync(dir, { throwIfNoEntry: false })) return false;
    return readdirSync(dir, { withFileTypes: true }).some((e) => (e.isDirectory() ? holdsFiles(join(dir, e.name)) : !LITTER.has(e.name)));
  } catch {
    return true;
  }
}

/**
 * Whether the campaign of this copy of the program lies in the program's own folder: there it stays. So too between two of
 * the renames that put an archive in its place, when there is none (server/campaign-moves.ts).
 */
export const campaignInside = (root = ROOT) => holdsFiles(join(root, 'campaign')) || existsSync(join(root, '.restoring', 'moves.json'));

/**
 * Where a copy without a campaign in it keeps its data: the usual place for the data of programs, which no cloud
 * synchronises and no update touches. The name differs from the project's: people clone it into these folders too.
 */
export function ownFolder({ platform = process.platform, env = process.env, home } = {}) {
  const p = platform === 'win32' ? win32 : posix;
  const at = (v, ...usual) => (v && p.isAbsolute(v) ? v : p.join(home ?? homedir(), ...usual));
  const base = platform === 'win32' ? at(env.LOCALAPPDATA, 'AppData', 'Local')
    : platform === 'darwin' ? at(null, 'Library', 'Application Support') : at(env.XDG_DATA_HOME, '.local', 'share');
  return p.join(base, 'free-2d-3d-vtt-data');
}

/**
 * The data folder a program works on when no `--data` names one: of VTT_DATA, else none for a copy that has its campaign
 * inside, else the system's usual place, which may not be there yet.
 */
export function usualData({ env = process.env, root = ROOT, own = () => ownFolder({ env }) } = {}) {
  return dataDir(env) ?? (campaignInside(root) ? null : own());
}

/** For a tool started by hand: from here on it and what it starts work on the folder of `usualData`. */
export function settleData() {
  const data = usualData();
  if (data !== null) process.env[DATA_ENV] = data;
  return data;
}

/**
 * Where the GM's files are: `keyFile` holds the key of the GM's link, `crashLog` the errors nobody caught, `logFile` the
 * lines of the server's window, `starterFile` what the campaign was given of the starter set and the kits (server/kits.ts).
 */
export function places(data = dataDir()) {
  if (data === null) {
    return { campaignDir: CAMPAIGN, scenesDir: SCENES, stateDir: RELAY_STATE, keyFile: join(ROOT, 'server', '.gm-key'), crashLog: join(ROOT, 'server', 'crash.log'), logFile: join(ROOT, 'server', 'server.log'), starterFile: join(ROOT, 'server', 'starter.json') };
  }
  return { campaignDir: join(data, 'campaign'), scenesDir: join(data, 'scenes'), stateDir: join(data, 'state'), keyFile: join(data, 'gm-key'), crashLog: join(data, 'crash.log'), logFile: join(data, 'server.log'), starterFile: join(data, 'starter.json') };
}

/** A script of the project's folder as it is started on this computer: `start.cmd`, `./start.sh`. */
export const launcher = (name, platform = process.platform) => (platform === 'win32' ? `${name}.cmd` : `./${name}.sh`);

/** The folders scenes are looked for in. New ones are made in the first; with a data folder the project's come second. */
export const sceneFolders = (data = dataDir()) => (data === null ? [SCENES] : [places(data).scenesDir, SCENES]);

/** The campaign folder a command works on: the one given (`--dir`, `--campaign`), else the table's own. */
export const campaignDir = (given) => (given !== undefined ? resolve(given) : places().campaignDir);
