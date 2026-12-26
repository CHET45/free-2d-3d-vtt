// Where a tool that reads or writes a campaign begins: which folder it is, and that there is a campaign in it at all. While
// an archive takes the place of a campaign (server/campaign-moves.ts) there is none between two renames, and a tool that
// made one there would stand in the way of both.

import { dirname } from 'node:path';
import { finishMoves } from '../server/campaign-moves.ts';
import { complain, say } from '../server/window.mjs';
import { campaignDir, settleData } from './paths.mjs';

/** The campaign folder of a tool: the one `given`, else the table's own. A change of campaigns a power cut broke off is ended first; one that does not end ends the tool. */
export async function settleCampaign(given) {
  if (given === undefined) settleData();
  const dir = campaignDir(given);
  try {
    await finishMoves(dirname(dir), { waiting: say });
  } catch (e) {
    complain(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
  return dir;
}
