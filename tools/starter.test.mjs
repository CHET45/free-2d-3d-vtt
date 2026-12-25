// The English of the starter content (shared/starter.ts, the words of the example scene): every Russian text of the files
// that come with the table has one, and none is left of a text that is gone.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { textsOf, wordsProblems } from './lang.mjs';
import { KIT_DIR, ROOT } from './paths.mjs';
import { STARTER_EN, STARTER_IDS, STARTER_TITLES } from '../shared/lang/starter-en.ts';
import { STARTER_GM_EN, STARTER_GM_IDS } from '../engine/gm/lang/starter-en.ts';

const read = (f) => readFileSync(join(ROOT, f), 'utf8');

/** The files that came with the project, its kits among them; a GM's own abilities and things lie beside them and are of no concern here. */
function starterFiles() {
  // where the starter abilities lie: beside the campaign of a table that has its own, else in the campaign itself
  const abilities = readdirSync(join(ROOT, 'fixtures/campaign/abilities')).length > 5 ? 'fixtures/campaign/abilities' : 'campaign/abilities';
  const library = join(relative(ROOT, KIT_DIR), 'library').replaceAll('\\', '/');
  let list;
  try {
    list = execFileSync('git', ['ls-files', '-co', '--exclude-standard', abilities, library, 'kits', 'scenes/example-2d', 'scenes/example-crypt', 'scenes/example/meta.json'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
  } catch {
    return null;
  }
  return list.filter((f) => f.endsWith('.json') && !/\/made-[^/]*$/.test(f) && existsSync(join(ROOT, f)));
}

test('the starter content has its English, whole', (t) => {
  const files = starterFiles();
  if (!files?.length) return t.skip('no git here');
  const found = new Map();
  const walk = (v, file) => {
    if (typeof v === 'string') {
      if (/[А-Яа-яЁё]/.test(v)) found.set(v, file);
    } else if (v !== null && typeof v === 'object') Object.values(v).forEach((x) => walk(x, file));
  };
  for (const f of files) walk(JSON.parse(read(f)), f);
  const known = { ...STARTER_EN, ...STARTER_GM_EN };
  assert.deepEqual([...found].filter(([text]) => !Object.hasOwn(known, text)).map(([text, f]) => `${f}: ${text}`), []);
  assert.deepEqual(Object.keys(known).filter((k) => !found.has(k)), []);
});

test('the ids and the titles of the example scenes are the ones their files have; two texts have no English in common', () => {
  const ids = new Set(); const titles = new Set(); const secret = new Set();
  for (const id of ['example-2d', 'example-crypt', 'example']) {
    titles.add(JSON.parse(read(`scenes/${id}/meta.json`)).title);
    if (id === 'example') continue;
    const map = JSON.parse(read(`scenes/${id}/map.json`));
    if (map.ground) titles.add(map.ground);
    for (const f of [map, ...(map.floors ?? [])]) {
      if (f !== map) ids.add(f.id);
      for (const p of f.places) (p.gm ? secret : ids).add(p.id);
    }
    if (existsSync(join(ROOT, `scenes/${id}/tokens.json`))) for (const c of JSON.parse(read(`scenes/${id}/tokens.json`)).characters) ids.add(c.id);
  }
  assert.deepEqual([...STARTER_IDS].sort(), [...ids].sort());
  assert.deepEqual([...STARTER_GM_IDS].sort(), [...secret].sort());
  assert.deepEqual([...STARTER_TITLES].sort(), [...titles].sort());
  const en = Object.values({ ...STARTER_EN, ...STARTER_GM_EN });
  assert.deepEqual(en.filter((x, i) => en.indexOf(x) !== i), [], 'the text of the file is found again by its translation');
});

test('the example scene has its English, and the words of its GM stay out of the public list', async () => {
  const { default: ts } = await import('typescript');
  const keys = (f) => {
    const { keys: all, bare } = textsOf(ts, read(f), f);
    assert.deepEqual(bare, [], f);
    return new Set(all.map((k) => k.key));
  };
  const dict = (f) => {
    const words = Object.fromEntries([...read(f).matchAll(/^ {2}'((?:[^'\\]|\\.)*)': '((?:[^'\\]|\\.)*)',$/gm)].map((m) => [m[1], m[2]]));
    assert.deepEqual(wordsProblems(words), []);
    return Object.keys(words).sort();
  };
  assert.deepEqual(dict('scenes/example/words-en.ts'), [...keys('scenes/example/scene.ts')].sort());
  assert.deepEqual(dict('scenes/example/gm/words-en.ts'), [...keys('scenes/example/gm.ts')].sort());
});
