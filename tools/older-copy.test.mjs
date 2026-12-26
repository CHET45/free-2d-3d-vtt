// An older copy of the program beside this one: what of the GM's it still holds, and the lines the window says about it.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { olderCopy, olderLines } from './older-copy.mjs';

const work = mkdtempSync(join(realpathSync.native(tmpdir()), 'older-'));
after(() => rmSync(work, { recursive: true, force: true }));
let folders = 0;
const put = (file, text = '') => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
};
/** Copies of the program in one folder: `[folder, version, files…]`. */
function shelf(...copies) {
  const dir = join(work, String(++folders));
  for (const [name, version, ...files] of copies) {
    put(join(dir, name, 'package.json'), JSON.stringify({ name: 'free-2d-3d-vtt', version }));
    put(join(dir, name, 'scenes', 'example', 'scene.ts'));
    for (const f of files) put(join(dir, name, f), f.includes('characters') ? '{"owner":"Mio"}' : '');
  }
  return (name) => join(dir, name);
}

test('an old folder beside with a 3D scene the new one lacks gives a line in the window', () => {
  const at = shelf(['new', '0.3.0'], ['old', '0.2.0', 'scenes/castle/scene.ts', 'scenes/_template/scene.ts', 'scenes/flat/map.json']);
  const data = join(at('new'), '..', 'data', 'scenes');
  const places = { root: at('new'), flat: data };
  const old = olderCopy(places);
  assert.deepEqual(old, { dir: at('old'), version: '0.2.0', scenes: ['castle'], flat: ['flat'], campaign: false });
  const said = olderLines(old, places).join('\n');
  assert.ok(said.includes('плоские сцены, которых здесь нет: flat') && said.includes(data), said);
  assert.ok(said.includes(at('old')) && said.includes('castle') && said.includes(join(at('new'), 'scenes')), said);
  put(join(at('new'), 'scenes', 'castle', 'scene.ts'));
  put(join(data, 'flat', 'map.json'));
  assert.equal(olderCopy(places), null, 'moved: nothing to say any more');
});

test('a campaign inside the old folder is named while a character of it is not here', () => {
  const at = shelf(['new', '0.3.0'], ['old', '0.2.0', 'campaign/characters/mio.json']);
  const places = { root: at('new'), flat: join(at('new'), 'scenes') };
  assert.deepEqual(olderCopy(places), { dir: at('old'), version: '0.2.0', scenes: [], flat: [], campaign: true });
  const lines = () => olderLines(olderCopy(places), places);
  assert.ok(lines().some((l) => l.includes(join(at('old'), 'campaign'))));
  assert.ok(!lines().some((l) => l.includes('.gm-key')), 'a key that is not there is not named');
  put(join(at('old'), 'server', '.gm-key'), 'secret');
  put(join(at('old'), 'server', 'state', 'last.txt'));
  assert.ok(lines().some((l) => l.includes(join(at('old'), 'server', '.gm-key')) && l.includes(join(at('old'), 'server', 'state'))));
  assert.ok(!lines().join().includes('secret'));
  const mine = join(at('new'), '..', 'data', 'campaign');
  // the first start puts the figurines of the example scene into the new campaign: that is no game yet
  put(join(at('new'), 'scenes', 'example', 'tokens.json'), '{"characters":[{"id":"innkeeper"}]}');
  put(join(mine, 'characters', 'innkeeper.json'), '{"owner":null,"abilities":[]}');
  assert.equal(olderCopy({ root: at('new'), campaign: mine })?.campaign, true);
  put(join(mine, 'characters', 'kei.json'), '{"owner":"Kei"}');
  assert.equal(olderCopy({ root: at('new'), campaign: mine })?.campaign, true, 'one character made here does not make the old campaign go');
  put(join(mine, 'characters', 'mio.json'), '{"owner":"Mio"}');
  assert.equal(olderCopy({ root: at('new'), campaign: mine }), null);
});

test('among thousands of other folders the old copy is found', () => {
  const at = shelf(['new', '0.3.0'], ['zz-old', '0.2.0', 'scenes/castle/scene.ts']);
  for (let i = 0; i < 600; i++) mkdirSync(at(`a${i}`));
  assert.deepEqual(olderCopy({ root: at('new') })?.scenes, ['castle']);
});

test('the same version, a newer one, another program and an old copy with nothing of the GM’s are passed over; of several the newest counts', () => {
  const at = shelf(['new', '0.3.0'], ['same', '0.3.0', 'scenes/a/scene.ts'], ['newer', '0.4.0', 'scenes/b/scene.ts'], ['bare', '0.2.0']);
  put(join(at('other'), 'package.json'), '{"name":"else","version":"0.1.0"}');
  put(join(at('other'), 'scenes', 'c', 'scene.ts'));
  put(join(at('broken'), 'package.json'), '{');
  assert.equal(olderCopy({ root: at('new') }), null);
  for (const [name, version] of [['v1', '0.1.0'], ['v2', '0.2.5']]) {
    put(join(at(name), 'package.json'), JSON.stringify({ name: 'free-2d-3d-vtt', version }));
    put(join(at(name), 'scenes', `of-${name}`, 'scene.ts'));
  }
  assert.equal(olderCopy({ root: at('new') })?.version, '0.2.5');
  assert.equal(olderCopy({ root: join(work, 'not-there') }), null);
});
