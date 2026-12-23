// A new scene from the template: its scene.ts reads, and the GM's console lists it in «Сцены» by its meta.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createScene } from './new-scene.mjs';

const inTemp = (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'new-scene-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** The title literal of scene.ts, read back as the string it stands for. */
const titleOf = (sceneTs) => {
  const m = sceneTs.match(/^\s*title: ('(?:[^'\\\n]|\\.)*'),$/m);
  assert.ok(m, 'scene.ts has one title line with a single-quoted literal');
  return new Function(`return ${m[1]};`)();
};

test('a title with an apostrophe, quotes, a backslash or a dollar stays one valid string in scene.ts', () => {
  inTemp((into) => {
    const titles = [['lair', "Dragon's Lair"], ['quotes', 'Таверна «Пони» и "Гусь"'], ['slash', 'C:\\путь \\n'], ['dollar', 'Цена $& и $1']];
    for (const [name, title] of titles) {
      const dir = createScene(name, title, { into });
      assert.equal(titleOf(readFileSync(join(dir, 'scene.ts'), 'utf8')), title);
    }
  });
});

test('a new scene carries a meta.json with its title, so «Сцены» lists it', () => {
  inTemp((into) => {
    const dir = createScene('goblin-cave', 'Пещера гоблинов', { into });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')), { title: 'Пещера гоблинов' });
  });
});

test('without a title the folder name is the title of meta.json, and scene.ts keeps the template\'s', () => {
  inTemp((into) => {
    const dir = createScene('cave', '', { into });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')), { title: 'cave' });
    assert.equal(titleOf(readFileSync(join(dir, 'scene.ts'), 'utf8')), 'Новая сцена');
  });
});

test('a bad folder name or a taken one is refused', () => {
  inTemp((into) => {
    assert.throws(() => createScene('Goblin Cave', '', { into }), /латиница/);
    createScene('cave', '', { into });
    assert.throws(() => createScene('cave', '', { into }), /уже есть/);
  });
});
