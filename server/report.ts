// What the server says of the table in its window at the start: counts, problems, the fog, the reveals still shown.

import path from 'node:path';
import { maskPoints } from '../shared/mask.ts';
import type { FileProblem } from '../shared/protocol.ts';
import type { Fog } from './fog.ts';
import type { PlaySessions } from './play-session.ts';
import { PLAYERS_FILE } from './player-keys.ts';
import type { PlayerKeys } from './player-keys.ts';
import type { Relay } from './relay.ts';
import type { SightStore } from './sight.ts';
import type { TableOptions } from './table-types.ts';
import type { OpenWorld, World } from './world.ts';

export function reportLines(o: Pick<TableOptions, 'scene' | 'sceneKind' | 'campaignDir'> & {
  world: World;
  opened: OpenWorld;
  assetProblems: Iterable<FileProblem>;
  sight: SightStore;
  fog: Fog;
  keys: PlayerKeys;
  relay: Relay;
  play: PlaySessions;
}): string[] {
  const { world: w, opened, assetProblems, sight, fog, keys, relay, play } = o;
  const lines = opened.report();
  for (const p of assetProblems) {
    const first = p.issues[0];
    if (first) lines.push(`  ${p.file} [${first.code}] ${first.msg}`);
  }
  const held = sight.current();
  // a flat map has its walls in the scene, nothing of this kind to wait for
  if (o.sceneKind !== '2d') lines.push(held
    ? `Геометрия обзора, треугольников: ${held.geometry.mesh.indices.length / 3} (campaign/sight/${o.scene}.bin)`
    : `Геометрии обзора нет: её пришлёт страница ведущего, или заранее: node tools/sight.mjs ${o.scene}`);
  if (fog.on()) lines.push(`Туман войны включён: память в campaign/fog/${o.scene}.bin`);
  const drawn = w.mask();
  if (drawn.base === 'closed' || drawn.actions.length > 0) {
    lines.push(`Ручной туман: ${drawn.base === 'closed' ? 'сцена закрыта' : 'сцена открыта'}, действий ${drawn.actions.length}, точек ${maskPoints(drawn)} (campaign/masks/${o.scene}.json)`);
  }
  for (const p of keys.problems()) {
    const first = p.issues[0];
    if (first) lines.push(`  ${p.file} [${first.code}] ${first.msg}`);
  }
  if (keys.keyed()) lines.push(`Вход по личным ссылкам: игроков в списке ${keys.list().length} (campaign/${PLAYERS_FILE})`);
  const shown = relay.shownIds();
  if (shown.length > 0) lines.push(`Уже раскрыто игрокам: ${shown.join(', ')}`);
  const file = play.file();
  if (file) lines.push(`Летопись: ${path.relative(o.campaignDir, file).split(path.sep).join('/')}`);
  return lines;
}
