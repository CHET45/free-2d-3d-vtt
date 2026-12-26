// The id of the build of a scene's GM page: a hash of its sources, carried in the page's HTML; the server's view of
// the build it serves, from the sources in dev mode and from the built page otherwise.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { buildIdOf, buildMetaPlugin, sceneBuildId, servedBuild, withBuildMeta } from './build-id.mjs';
import { LEVELS, SCENES } from './config.mjs';
import { sweep, testScene } from './scenes-swept.mjs';
import { slugify } from '../shared/ids.ts';

const scene = testScene('build-id');
const dir = join(SCENES, scene);
const dist = mkdtempSync(join(tmpdir(), 'build-id-'));
after(() => rmSync(dist, { recursive: true, force: true }));

const PAGE = '<!doctype html>\n<html>\n  <head>\n    <meta charset="UTF-8" />\n  </head>\n  <body></body>\n</html>\n';

test('the id goes into the head of the page and is read back; a second one replaces the first', () => {
  const once = withBuildMeta(PAGE, '0123456789abcdef');
  assert.match(once, /<head>\n {4}<meta name="scene-build" content="0123456789abcdef" \/>/);
  assert.equal(buildIdOf(once), '0123456789abcdef');
  const twice = withBuildMeta(once, 'fedcba9876543210');
  assert.equal(buildIdOf(twice), 'fedcba9876543210');
  assert.equal(twice.match(/scene-build/g)?.length, 1);
  assert.equal(buildIdOf(PAGE), null);
  assert.equal(buildIdOf(buildMetaPlugin('00000000000000aa').transformIndexHtml(PAGE)), '00000000000000aa');
});

test('the id names the sources: the same sources the same id, a changed scene file another, a test file none', async () => {
  writeFileSync(join(dir, 'scene.ts'), 'export default { a: 1 };\n');
  const first = await sceneBuildId(scene);
  assert.match(first, /^[0-9a-f]{16}$/);
  assert.equal(await sceneBuildId(scene), first);
  writeFileSync(join(dir, 'scene.test.ts'), '// a test is not in the page\n');
  assert.equal(await sceneBuildId(scene), first);
  writeFileSync(join(dir, 'scene.ts'), 'export default { a: 2 };\n');
  const second = await sceneBuildId(scene);
  assert.notEqual(second, first);
  // dev mode: the server's view follows the sources
  assert.equal(await servedBuild(scene, { dev: true, gmDir: dist })(), second);
});

test('the levels share one id: what is in the folder of one is data, not a source', async () => {
  rmSync(dir, { recursive: true, force: true });
  testScene('build-id');
  writeFileSync(join(dir, 'level.json'), '{}');
  assert.equal(await sceneBuildId(scene), await sceneBuildId(LEVELS));
});

test('production: the server reads the id of the built GM page, null when the page carries none; a page missing or half written tells nothing', async () => {
  const served = servedBuild(scene, { dev: false, gmDir: dist });
  await assert.rejects(served(), 'no page');
  const whole = withBuildMeta(PAGE, 'abcdefabcdef0123');
  for (const part of ['', whole.slice(0, 20), whole.slice(0, -8)]) {
    writeFileSync(join(dist, 'index.html'), part);
    await assert.rejects(served(), `half written: ${part.length} characters`);
  }
  writeFileSync(join(dist, 'index.html'), PAGE);
  assert.equal(await served(), null, 'a page built before ids');
  writeFileSync(join(dist, 'index.html'), withBuildMeta(PAGE, 'abcdefabcdef0123'));
  assert.equal(await served(), 'abcdefabcdef0123');
  // a rebuild while the server runs moves the served build on
  writeFileSync(join(dist, 'index.html'), withBuildMeta(PAGE, '3210fedcba987654'));
  assert.equal(await served(), '3210fedcba987654');
});

test('the scenes of the tests go with their run, and with the next one when it was killed; no other folder does', () => {
  const scenes = join(dist, 'scenes');
  const mine = testScene('one', scenes, 11);
  testScene('two', scenes, 22);
  testScene('far', scenes, 11, 'another-machine');
  // the GM's own scenes: a name near to those of the tests, one that is like them to a letter, and a mark that says nothing
  const near = slugify('Zz. Крипта, этаж 11');
  assert.equal(near, 'zz-kripta-etazh-11');
  for (const name of [near, 'zz--crypt-11', 'zz--torn-11']) mkdirSync(join(scenes, name));
  writeFileSync(join(scenes, 'zz--torn-11', '.of-a-test.json'), '{');
  // even with a mark copied into it
  writeFileSync(join(scenes, near, '.of-a-test.json'), readFileSync(join(scenes, mine, '.of-a-test.json')));
  sweep((pid) => pid === 11, scenes);
  assert.deepEqual(readdirSync(scenes).sort(), ['zz--crypt-11', 'zz--far-11', 'zz--torn-11', 'zz--two-22', near].sort());
});
