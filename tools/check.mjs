// The whole verification chain in one command: client types, server types, the border of the client zones, tests, the campaign's ability files (the
// tests read copies of a few), then the build with its leak guards. Stops at the first step that fails.
//
//   node tools/check.mjs [scene]     the scene to build; default: example

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT } from './paths.mjs';

const scene = process.argv[2] ?? 'example';
const tsc = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const steps = [
  ['Типы страниц', [tsc, '--noEmit', '-p', '.']],
  ['Типы сервера', [tsc, '-p', 'tsconfig.server.json']],
  ['Граница 2D и 3D', [join(ROOT, 'tools', 'zones.mjs')]],
  ['Переводы', [join(ROOT, 'tools', 'lang.mjs'), '--check']],
  ['Тесты', ['--test']],
  ['Способности', [join(ROOT, 'tools', 'abilities.mjs'), 'check']],
  [`Сборка «${scene}»`, [join(ROOT, 'tools', 'build.mjs'), scene]],
];

for (const [title, args] of steps) {
  console.log(`\n▸ ${title}`);
  // No shell: the project path contains "&"
  const { status, error } = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
  if (error) throw error;
  if (status !== 0) {
    console.error(`\n✗ ${title}: не прошло, дальше не проверяю.`);
    process.exit(status ?? 1);
  }
}
console.log('\n✓ Всё прошло.');
