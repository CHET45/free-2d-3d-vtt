// A scene's code may import a picture, as the build lets it: in Node, where the sight geometry is made, that is the
// address of the file, and nothing reads it.

import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { levelFiles } from './scene-node.mjs';

test('an imported picture is its address, and a texture of it does not stop the build', async (t) => {
  await levelFiles('example'); // the hooks and the stand-ins of a page
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'scene-node-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'wall.png'), Buffer.from([137, 80, 78, 71]));
  writeFileSync(join(dir, 'Roof.WEBP'), 'RIFF');
  writeFileSync(join(dir, 'scene.mjs'), "import wall from './wall.png';\nimport roof from './Roof.WEBP?url';\nexport { wall, roof };\n");
  const { wall, roof } = await import(pathToFileURL(join(dir, 'scene.mjs')).href);
  assert.equal(wall, pathToFileURL(join(dir, 'wall.png')).href);
  assert.equal(roof, pathToFileURL(join(dir, 'Roof.WEBP')).href);
  const { TextureLoader } = await import('three');
  assert.ok(new TextureLoader().load(wall).isTexture);
});
