// The whole verification chain in one command: client types, server types, the border of the client zones, tests, the
// ability files that come with the table (the tests read copies of a few), then the build with its leak guards. Stops at the first step that fails.
//
//   node tools/check.mjs [scene] [--smoke]     the scene to build; default: example
//
// `--smoke`: then a short game on the example scenes in a real browser as well (tools/smoke.mjs).

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { kitIds } from '../server/kits.ts';
import { ROOT } from './paths.mjs';

const args = process.argv.slice(2);
const scene = args.find((a) => !a.startsWith('--')) ?? 'example';
const tsc = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const steps = [
  ['Типы страниц', [tsc, '--noEmit', '-p', '.']],
  ['Типы сервера', [tsc, '-p', 'tsconfig.server.json']],
  ['Граница 2D и 3D', [join(ROOT, 'tools', 'zones.mjs')]],
  ['Переводы', [join(ROOT, 'tools', 'lang.mjs'), '--check']],
  ['Тесты', ['--test']],
  ['Способности', [join(ROOT, 'tools', 'abilities.mjs'), 'check', '--starter']],
  ...kitIds(join(ROOT, 'kits')).map((id) => [`Способности набора «${id}»`, [join(ROOT, 'tools', 'abilities.mjs'), 'check', '--dir', join(ROOT, 'kits', id)]]),
  [`Сборка «${scene}»`, [join(ROOT, 'tools', 'build.mjs'), scene]],
  ...(args.includes('--smoke') ? [['Игра в браузере', [join(ROOT, 'tools', 'smoke.mjs')]]] : []),
];

for (const [title, command] of steps) {
  console.log(`\n▸ ${title}`);
  // No shell: the project path contains "&"
  const { status, error } = spawnSync(process.execPath, command, { cwd: ROOT, stdio: 'inherit' });
  if (error) throw error;
  if (status !== 0) {
    console.error(`\n✗ ${title}: не прошло, дальше не проверяю.`);
    process.exit(status ?? 1);
  }
}
console.log('\n✓ Всё прошло.');
