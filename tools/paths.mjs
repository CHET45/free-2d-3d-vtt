// Where the project's folders are on disk, in one place for the server and every tool. Node built-ins only, so that
// server/server.mjs can import it before anything else loads.
//
// The campaign is one folder today: its content (abilities/, library/, forbidden.txt) and the saved game together.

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

/** The campaign folder a command works on: the one given (`--dir`, `--campaign`), else CAMPAIGN. */
export const campaignDir = (given) => (given !== undefined ? resolve(given) : CAMPAIGN);
