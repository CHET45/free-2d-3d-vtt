// An older copy of the program in the folder this one lies in, as an update by an archive leaves it: what of the GM's it still
// holds and this copy lacks. Its own 3D scenes are built with the program, so no data folder keeps them; a campaign and flat
// scenes inside are of one begun before 0.3 (tools/paths.mjs). Only looks: nothing is copied or moved. Its silence is no word
// that the old folder may go (docs/guide/updating.md): it knows characters and scenes, not each file of a campaign.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ownCharacters } from '../server/kits.ts';
import { isNewer } from '../server/new-version.ts';
import { words } from '../server/window.mjs';
import { listScenes, sceneKind } from './config.mjs';

/** So many programs in one folder are looked at; folders that are no program do not count. */
const MOST = 500;

const foldersOf = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(dir, e.name));
  } catch {
    return [];
  }
};
const packageOf = (dir) => {
  try {
    const { name, version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return typeof name === 'string' && typeof version === 'string' ? { name, version } : null;
  } catch {
    return null;
  }
};
const programsBeside = (root) => foldersOf(dirname(resolve(root))).filter((dir) => existsSync(join(dir, 'package.json'))).slice(0, MOST);

/**
 * The newest older copy beside `root` that holds something this one lacks, or null. `campaign`: the campaign this table plays,
 * `flat`: the folder of its flat scenes; null when they are none yet. A campaign counts while a character of it is not here,
 * also after another one was begun here: what lies in the old folder goes with it.
 * @returns {{ dir: string, version: string, scenes: string[], flat: string[], campaign: boolean } | null}
 */
export function olderCopy({ root, campaign = null, flat = null }) {
  const own = packageOf(root);
  if (!own) return null;
  const project = join(root, 'scenes');
  const here = new Set(listScenes(flat === null || flat === project ? [project] : [flat, project]));
  // the figurines the example scenes bring are nobody's game
  const examples = foldersOf(project);
  const known = new Set(campaign === null ? [] : ownCharacters(campaign, examples));
  let found = null;
  for (const dir of programsBeside(root)) {
    const its = packageOf(dir);
    if (its?.name !== own.name || !isNewer(its.version, own.version) || (found && !isNewer(found.version, its.version))) continue;
    try {
      const scenes = join(dir, 'scenes');
      const lacking = listScenes(scenes).filter((id) => !here.has(id));
      const of = (kind) => lacking.filter((id) => sceneKind(id, scenes) === kind);
      const inside = ownCharacters(join(dir, 'campaign'), examples).some((name) => !known.has(name));
      if (lacking.length > 0 || inside) found = { dir, version: its.version, scenes: of('3d'), flat: of('2d'), campaign: inside };
    } catch {
      // a folder that does not read is no reason for the table not to start
    }
  }
  return found;
}

/** What the window says about it, in its language. `flat`: the folder this table keeps its flat scenes in. */
export function olderLines(old, { root, flat }) {
  const from = join(old.dir, 'scenes');
  // named, never opened: the key is the GM's
  const along = [join(old.dir, 'server', '.gm-key'), join(old.dir, 'server', 'state')].filter((p) => existsSync(p));
  return [
    words(`  ▶ Рядом лежит прежняя версия стола, ${old.version}: ${old.dir}`),
    ...(old.scenes.length > 0 ? [
      words(`  В ней ваши 3D-сцены, которых здесь нет: ${old.scenes.join(', ')}`),
      words(`  Чтобы играть на них, скопируйте их папки из ${from} в ${join(root, 'scenes')} и запустите стол заново`),
    ] : []),
    ...(old.flat.length > 0 ? [
      words(`  В ней ваши плоские сцены, которых здесь нет: ${old.flat.join(', ')}`),
      words(`  Их папки перенесите из ${from} в ${flat}`),
    ] : []),
    ...(old.campaign ? [
      words(`  В ней и ваша кампания, стол её отсюда не видит: ${join(old.dir, 'campaign')}`),
      ...(along.length > 0 ? [words(`  Вместе с ней перенесите ключ ведущего и то, что раскрыто на сценах: ${along.join(', ')}`)] : []),
    ] : []),
    ...(old.campaign || old.flat.length > 0 ? [words('  Как перенести: docs/guide/updating.md, «Вынести кампанию из папки программы»')] : []),
    words('  Пока не перенесли всё, прежнюю папку не удаляйте'),
  ];
}
