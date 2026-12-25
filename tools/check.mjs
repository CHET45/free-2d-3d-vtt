// The whole verification chain in one command: client types, server types, the border of the client zones, tests, the
// ability files that come with the table (the tests read copies of a few), then the build with its leak guards. What only reads
// goes side by side and is told whole, one after another; the tests and the build wait for it. Stops at the first step that fails.
//
//   node tools/check.mjs [scene] [--smoke]     the scene to build; default: example
//
// `--smoke`: then a short game on the example scenes in a real browser as well (tools/smoke.mjs).

import { spawn, spawnSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { kitIds } from '../server/kits.ts';
import { ROOT } from './paths.mjs';

const args = process.argv.slice(2);
const scene = args.find((a) => !a.startsWith('--')) ?? 'example';
const tsc = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
/** They read the sources and write nothing. */
const readers = [
  ['Типы страниц', [tsc, '--noEmit', '-p', '.']],
  ['Типы сервера', [tsc, '-p', 'tsconfig.server.json']],
  ['Граница 2D и 3D', [join(ROOT, 'tools', 'zones.mjs')]],
  ['Переводы', [join(ROOT, 'tools', 'lang.mjs'), '--check']],
  ['Способности', [join(ROOT, 'tools', 'abilities.mjs'), 'check', '--starter']],
  ...kitIds(join(ROOT, 'kits')).map((id) => [`Способности набора «${id}»`, [join(ROOT, 'tools', 'abilities.mjs'), 'check', '--dir', join(ROOT, 'kits', id)]]),
];
const steps = [
  ['Тесты', ['--test']],
  [`Сборка «${scene}»`, [join(ROOT, 'tools', 'build.mjs'), scene]],
  ...(args.includes('--smoke') ? [['Игра в браузере', [join(ROOT, 'tools', 'smoke.mjs')]]] : []),
];

const stop = (title, status) => {
  console.error(`\n✗ ${title}: не прошло, дальше не проверяю.`);
  process.exit(status ?? 1);
};

/** Runs one of the readers; what it said comes out whole, so two of them never mix. */
const read = ([title, command]) => new Promise((done, fail) => {
  const said = [];
  const child = spawn(process.execPath, command, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const [from, to] of [[child.stdout, 'stdout'], [child.stderr, 'stderr']]) from.on('data', (text) => said.push([to, text]));
  child.on('error', fail);
  child.on('close', (status) => {
    console.log(`\n▸ ${title}`);
    for (const [to, text] of said) process[to].write(text);
    done([title, status]);
  });
});

const queue = [...readers];
const ends = [];
await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism() - 1)) }, async () => {
  while (queue.length > 0) ends.push(await read(queue.shift()));
}));
const bad = ends.find(([, status]) => status !== 0);
if (bad) stop(...bad);

for (const [title, command] of steps) {
  console.log(`\n▸ ${title}`);
  // No shell: the project path contains "&"
  const { status, error } = spawnSync(process.execPath, command, { cwd: ROOT, stdio: 'inherit' });
  if (error) throw error;
  if (status !== 0) stop(title, status);
}
console.log('\n✓ Всё прошло.');
