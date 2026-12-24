// Tells start.cmd and dev.cmd whether `npm install` has to run: exit code 1 when a package named in package.json is
// missing, or when an installed one is not of the version package-lock.json names (the project was updated); else 0.
//
//   node tools/deps.mjs
//   node tools/deps.mjs --failed    the word of a launcher whose `npm install` failed

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from './main.mjs';
import { ROOT } from './paths.mjs';

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

/**
 * The packages to install, by name: `missing`, and `old` for another version than the lock's. Only the project's own
 * packages count as missing: one they bring along may be for another system, and a new one comes with a new version
 * of the package that needs it.
 */
export function stale(root) {
  const pkg = json(join(root, 'package.json'));
  const own = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).map((name) => `node_modules/${name}`));
  const missing = [];
  const old = [];
  for (const [at, want] of Object.entries(json(join(root, 'package-lock.json')).packages)) {
    if (!at.startsWith('node_modules/')) continue;
    const name = at.slice(at.lastIndexOf('node_modules/') + 'node_modules/'.length);
    let version;
    try {
      ({ version } = json(join(root, at, 'package.json')));
    } catch {
      if (own.has(at)) missing.push(name);
      continue;
    }
    if (version !== want.version) old.push(name);
  }
  return { missing, old };
}

if (isMain(import.meta.url) && process.argv.includes('--failed')) {
  console.error('\nПакеты не установились, стол не запущен. Проверьте интернет и запустите снова; причина написана выше.');
  console.error('The packages were not installed, the table is not started. Check the internet and start again; the reason is above.\n');
} else if (isMain(import.meta.url)) {
  const { missing, old } = stale(ROOT);
  const line = (what, names) => console.log(`${what}: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` + ${names.length - 5}` : ''}`);
  if (missing.length) line('Не установлены пакеты · Packages to install', missing);
  if (old.length) line('Обновились пакеты · Packages to update', old);
  process.exitCode = missing.length || old.length ? 1 : 0;
}
