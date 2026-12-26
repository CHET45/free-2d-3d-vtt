// A GLB file looked at in the GM's browser before it is sent: judged as the server judges it, then opened as every page
// will open it, so that a file the pages cannot show is told of at once and not after the players have moved into it.
// Reached by a dynamic import of the scenes section (engine/gm/level-upload.ts), on a flat map's page too.

import { notMade, readLevelFile } from '../../shared/level-file.ts';
import type { LevelFacts } from '../../shared/level-file.ts';
import { placeLevel } from '../../shared/level.ts';
import { heard } from '../../shared/i18n.ts';
import { disposeScene } from '../core/glb.ts';
import { loadAssets } from '../scene-assets.ts';

/** What is in the file; throws with the reason in words when no level comes of it. `pictures: false`: for Node, which decodes none. */
export async function checkLevel(name: string, bytes: ArrayBuffer, o: { pictures?: boolean } = {}): Promise<LevelFacts> {
  const read = readLevelFile(new Uint8Array(bytes));
  if (!read.ok) throw new Error(heard(notMade(read.msg)));
  const { parts, scale, box, doors } = read.value;
  // the copy the pages get, not the file as it came
  const whole = await new Blob(parts as BlobPart[]).arrayBuffer();
  for (const model of (await loadAssets({ [name]: '' }, { ...o, read: () => Promise.resolve(whole) })).values()) disposeScene(model);
  const [w, , d] = placeLevel({ scale, turn: 0, box }).size;
  return { size: [w, d], doors: doors.length };
}
