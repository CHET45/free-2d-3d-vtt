// A GLB file looked at in the GM's browser before it is sent: judged as the server judges it, then opened as every page
// will open it, so that a file the pages cannot show is told of at once and not after the players have moved into it.
// Reached by a dynamic import of the scenes section (engine/gm/level-upload.ts), on a flat map's page too.

import * as THREE from 'three';
import { notMade, readLevelFile, sizedBy } from '../../shared/level-file.ts';
import type { LevelFacts, LevelFile, LevelFileRead } from '../../shared/level-file.ts';
import { placeLevel } from '../../shared/level.ts';
import { isDoor } from '../../shared/level-doors.ts';
import type { Seen } from '../../shared/level-doors.ts';
import { heard } from '../../shared/i18n.ts';
import { disposeScene } from '../core/glb.ts';
import { runSliced } from '../core/steps.ts';
import { loadAssets } from '../scene-assets.ts';
import { judgeSteps } from './judge.ts';
import { partsOf } from './model.ts';

const SKY = /(^|[^a-z])sky(box|dome|sphere|ball)?([^a-z]|$)|(^|[^а-яё])неб(о|есная|есный)([^а-яё]|$)/i;
/** One in a floor lies. */
const HATCH = /hatch|trap|люк/i;
/** The nodes called a sky, or their parents: an exporter puts the shape under a node of the name. */
function skiesOf(tree: readonly Seen[], above = '', out = new Set<string>()): Set<string> {
  for (const n of tree) {
    if (SKY.test(n.name) || SKY.test(above)) out.add(`n${n.i}`);
    skiesOf(n.children, n.name, out);
  }
  return out;
}

/** Whether the doors of the file lie on their backs, as they do in a model on its side, and none stands. */
function doorsLie(tree: readonly Seen[], side: number): boolean {
  let [lie, stand] = [0, 0];
  const look = (n: Seen): void => {
    if (n.box && isDoor(n.name) && !HATCH.test(n.name)) {
      const [w, h, d] = n.box.max.map((x, k) => x - n.box!.min[k]);
      // all the doors in one part are as wide as the level
      if (h <= d * 0.15 && w >= h * 2 && d >= w * 1.2 && d < side / 3) lie++;
      else if (h >= d && h >= w) stand++;
    }
    n.children.forEach(look);
  };
  tree.forEach(look);
  return lie > 0 && stand === 0;
}

function made(read: LevelFileRead): LevelFile {
  if (!read.ok) throw new Error(heard(notMade(read.msg)));
  return read.value;
}

/** What is in the file; throws with the reason in words when no level comes of it. `pictures: false`: for Node, which decodes none. */
export async function checkLevel(name: string, bytes: ArrayBuffer, o: { pictures?: boolean } = {}): Promise<LevelFacts> {
  const read = made(readLevelFile(new Uint8Array(bytes)));
  const { parts, tree } = read;
  // the copy the pages get, not the file as it came
  const whole = await new Blob(parts as BlobPart[]).arrayBuffer();
  const [model] = (await loadAssets({ [name]: '' }, { ...o, read: () => Promise.resolve(whole) })).values();
  const sky = skiesOf(tree);
  const side = Math.max(...read.box.max.map((x, k) => x - read.box.min[k]));
  const said = await runSliced(judgeSteps(partsOf(model, new THREE.Matrix4()), (tip, without) => sizedBy(tree, tip, without)!, { sky: (node) => sky.has(node), doorsLie: doorsLie(tree, side) }));
  disposeScene(model);
  // the server is told of it and makes the level as it is made here
  const { scale, box, doors, tip, hidden, guessed } = Object.keys(said).length === 0 ? read : made(readLevelFile(new Uint8Array(bytes), said));
  const [w, , d] = placeLevel({ scale, turn: 0, box }).size;
  return { size: [w, d], doors: doors.length, said, done: { tip: tip !== undefined, sky: hidden !== undefined, dry: guessed?.dry !== undefined } };
}
