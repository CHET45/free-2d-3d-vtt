import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { goes, nameOf, refusal } from './pack.mjs';
import { ROOT } from './paths.mjs';

test('the archive has what the table runs on and leaves out what only a developer needs', () => {
  for (const file of ['start.cmd', 'start.command', 'LICENSE', 'server/server.mjs', 'scenes/example-2d/map.json', 'starter/abilities/fireball.json', 'docs/en/quick-start.md']) assert.ok(goes(file), file);
  for (const file of ['.github/workflows/check.yml', '.gitignore', 'Dockerfile', 'compose.yaml', 'fixtures/campaign/library/door.json', 'server/ops.test.ts', 'tools/pack.test.mjs']) assert.ok(!goes(file), file);
});

test('the name says the version, the system and the processor', () => {
  assert.equal(nameOf('1.2.3', 'win32', 'x64'), 'free-2d-3d-vtt-1.2.3-windows-x64');
  assert.equal(nameOf('1.2.3', 'darwin', 'arm64'), 'free-2d-3d-vtt-1.2.3-macos-arm64');
  assert.equal(nameOf('1.2.3', 'linux', 'x64'), 'free-2d-3d-vtt-1.2.3-linux-x64');
});

test('a copy somebody plays in is not packed, nor one with other packages', () => {
  const root = mkdtempSync(join(tmpdir(), 'pack-'));
  try {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { one: '1' } }));
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/one': { version: '1.0.0' } } }));
    assert.match(refusal(root), /npm ci/);
    mkdirSync(join(root, 'node_modules', 'one'), { recursive: true });
    writeFileSync(join(root, 'node_modules', 'one', 'package.json'), JSON.stringify({ version: '1.0.0' }));
    assert.equal(refusal(root), null);
    mkdirSync(join(root, 'campaign'));
    assert.match(refusal(root), /campaign/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('every launcher takes the Node of the archive before it looks for one', () => {
  for (const name of ['start', 'dev', 'new-scene']) {
    const cmd = readFileSync(join(ROOT, `${name}.cmd`), 'utf8');
    const sh = readFileSync(join(ROOT, `${name}.sh`), 'utf8');
    assert.ok(cmd.includes('%~dp0runtime;') && cmd.indexOf('%~dp0runtime;') < cmd.indexOf('where node'), `${name}.cmd`);
    assert.ok(sh.includes('$PWD/runtime:') && sh.indexOf('$PWD/runtime:') < sh.indexOf('command -v node'), `${name}.sh`);
  }
});
