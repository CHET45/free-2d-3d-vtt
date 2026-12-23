import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stale } from './deps.mjs';

test('npm install is asked for when a package is missing or of another version than the lock', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'deps-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (at, version) => {
    mkdirSync(join(root, at), { recursive: true });
    writeFileSync(join(root, at, 'package.json'), JSON.stringify({ version }));
  };
  writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { ws: '^8.0.0' }, devDependencies: { '@scope/a': '1.0.0' } }));
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({
    packages: {
      '': { name: 'table' },
      'node_modules/ws': { version: '8.23.4' },
      'node_modules/@scope/a': { version: '1.0.0' },
      'node_modules/@scope/a/node_modules/b': { version: '2.0.0' },
      'node_modules/only-mac': { version: '1.0.0' },
    },
  }));
  put('node_modules/ws', '8.23.4');
  assert.deepEqual(stale(root), { missing: ['@scope/a'], old: [] });
  put('node_modules/@scope/a', '1.0.0');
  put('node_modules/@scope/a/node_modules/b', '2.0.0');
  assert.deepEqual(stale(root), { missing: [], old: [] });
  put('node_modules/ws', '8.18.0');
  assert.deepEqual(stale(root), { missing: [], old: ['ws'] });
});
