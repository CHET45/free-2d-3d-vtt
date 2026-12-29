// The phrase scan of the players' bundle runs on every start, also when the build is skipped as up to date.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, SCENES } from './config.mjs';
import { testScene } from './scenes-swept.mjs';
import { buildScene, GM_WORDS, gmModule, layoutNotePhrases, layoutPictureTest, textOf, titlesIn, translatedIn } from './build.mjs';
import { glbFile } from '../shared/level-testkit.ts';
import { SKILLS } from '../shared/sheet.ts';
import { HIDDEN_FEATURE, HIDDEN_ITEM, STAT_NAMES } from '../shared/sheet-calc.ts';

function stageScene(name, { playerJs, sceneTs = 'export default {};\n', gmTs }) {
  const scene = join(SCENES, name);
  const dist = join(ROOT, 'dist', name);
  mkdirSync(scene, { recursive: true });
  writeFileSync(join(scene, 'scene.ts'), sceneTs);
  if (gmTs !== undefined) writeFileSync(join(scene, 'gm.ts'), gmTs);
  writeFileSync(join(scene, 'forbidden.txt'), 'Истинное имя\n');
  for (const page of ['player', 'gm']) {
    mkdirSync(join(dist, page, 'assets'), { recursive: true });
    writeFileSync(join(dist, page, 'index.html'), '<script src="assets/index.js"></script>');
  }
  writeFileSync(join(dist, 'player', 'assets', 'index.js'), playerJs);
  // newer than every source, so upToDate() says the build can be skipped
  const later = new Date(Date.now() + 60_000);
  for (const page of ['player', 'gm']) utimesSync(join(dist, page, 'index.html'), later, later);
  return () => {
    rmSync(scene, { recursive: true, force: true });
    rmSync(dist, { recursive: true, force: true });
  };
}

/** Runs a script of ESM in a process of its own; `says` waits for a word of it. */
function script(t, body) {
  const kid = spawn(process.execPath, ['--input-type=module', '-e', body], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let out = '';
  for (const from of [kid.stdout, kid.stderr]) from.on('data', (d) => (out += d));
  const gone = new Promise((r) => kid.once('close', (code) => r(code)));
  t.after(() => kid.kill());
  const says = async (word) => {
    for (const end = Date.now() + 60_000; !out.includes(word); await new Promise((r) => setTimeout(r, 20))) {
      if (Date.now() > end || kid.exitCode !== null) assert.fail(`no «${word}» in:\n${out}`);
    }
  };
  return { kid, gone, says, out: () => out };
}
const moduleAt = (name) => JSON.stringify(new URL(name, import.meta.url).href);

test('ready pages wait for another window only while it is at these very pages, and not for long', { timeout: 120_000 }, async (t) => {
  const name = testScene('build-turn');
  t.after(stageScene(name, { playerJs: 'let a;' }));
  /** Another window that builds these folders. */
  const holds = async (what) => {
    const other = script(t, `import { awaitTurn } from ${moduleAt('./one-at-a-time.mjs')};
      const letGo = await awaitTurn(${JSON.stringify(join(ROOT, 'dist', '.building.json'))}, () => {}, { what: ${JSON.stringify(what)} });
      process.on('message', () => { letGo(); process.exit(0); });
      console.log('HOLDS');`);
    await other.says('HOLDS');
    return async () => { other.kid.send('go'); await other.gone; };
  };
  const start = (more = '') => script(t, `import { buildScene } from ${moduleAt('./build.mjs')};
    const give = new AbortController();
    process.on('message', () => give.abort(new Error('GIVEN UP')));
    await buildScene(${JSON.stringify(name)}, { ifNeeded: true, signal: give.signal, ${more} }).then(() => console.log('READY'), (e) => console.log(e.message));
    process.exit(0);`);
  let done = await holds(['dist/_none/player']);
  const past = start();
  await past.says('READY');
  assert.doesNotMatch(past.out(), /другое окно/);
  await done();
  done = await holds([`dist/${name}/player`]);
  const after = start('readyWaitMs: 60_000');
  await after.says(join('dist', '.building.json'));
  assert.match(after.out(), /Страницы уже собирает другое окно/);
  const gone = start('readyWaitMs: 60_000');
  await gone.says('другое окно');
  gone.kid.send('stay');
  await gone.says('GIVEN UP');
  await start('readyWaitMs: 300').says('READY');
  assert.doesNotMatch(after.out(), /READY/);
  await done();
  await after.says('READY');
});

test('pages that could not be squeezed stop no start, and the window hears of it once', { timeout: 120_000 }, async (t) => {
  const names = [testScene('build-plain-a'), testScene('build-plain-b')];
  for (const n of names) t.after(stageScene(n, { playerJs: 'let word = 1;\n'.repeat(400) }));
  const start = script(t, `import fs from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    const real = fs.writeFile;
    fs.writeFile = async (file, ...rest) => {
      if (/\\.tmp\\.(br|gz)$/.test(String(file))) throw Object.assign(new Error('ENOSPC: no space left'), { code: 'ENOSPC' });
      return real(file, ...rest);
    };
    syncBuiltinESMExports();
    const { buildScene } = await import(${moduleAt('./build.mjs')});
    for (const n of ${JSON.stringify(names)}) await buildScene(n, { ifNeeded: true });
    console.log('READY');`);
  assert.equal(await start.gone, 0, start.out());
  assert.match(start.out(), /READY/);
  assert.equal(start.out().split('Не все страницы удалось сжать (ENOSPC)').length - 1, 1, start.out());
});

test('a skipped build still refuses a players\' bundle that holds a forbidden phrase', async () => {
  const name = testScene('build-leak');
  const cleanup = stageScene(name, { playerJs: 'const note = `Истинное имя Рёмен`;' });
  const log = console.log;
  const err = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    await assert.rejects(buildScene(name, { ifNeeded: true }), /данные ведущего/);
  } finally {
    console.log = log;
    console.error = err;
    cleanup();
  }
});

test('a skipped build of a clean bundle goes through', async () => {
  const name = testScene('build-clean');
  const cleanup = stageScene(name, { playerJs: 'const note = `Стол`;' });
  const log = console.log;
  console.log = () => {};
  try {
    await buildScene(name, { ifNeeded: true });
  } finally {
    console.log = log;
    cleanup();
  }
});

async function scan(name, playerJs, { gmTs, files = {} } = {}) {
  const cleanup = stageScene(name, { playerJs, gmTs });
  for (const [file, body] of Object.entries(files)) writeFileSync(join(ROOT, 'dist', name, 'player', file), body);
  const log = console.log;
  const err = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    await buildScene(name, { ifNeeded: true });
    return 'clean';
  } catch (e) {
    // only the scan's own refusal is a leak; anything else (a scene that failed to stage) fails the test
    if (/данные ведущего/.test(String(e?.message ?? e))) return 'leak';
    throw e;
  } finally {
    console.log = log;
    console.error = err;
    cleanup();
  }
}

test('the narrowed phrases still catch the GM panels they were meant for, and the public words of the sheet pass', async () => {
  // the GM's own text, as his panels write it: the object card's field
  const gmSources = {
    'Прочность объекта': ['engine/gm/objects/traits/hp.ts'],
  };
  for (const [phrase, files] of Object.entries(gmSources)) {
    // the same list as GM_OBJECT_PHRASES of the objects tab, which imports styles and so is read here as text
    assert.ok(GM_WORDS.includes(phrase), phrase);
    assert.ok(readFileSync(join(ROOT, 'engine/gm/objects/tab.ts'), 'utf8').includes(`'${phrase}'`), phrase);
    for (const f of files) assert.ok(readFileSync(join(ROOT, f), 'utf8').includes(phrase), `${f}: ${phrase}`);
  }
  // public words: the skills, the parts of the numbers, a counter of durability, as the players' page writes them
  const publicWords = [...SKILLS.map((s) => s.label), ...STAT_NAMES, HIDDEN_ITEM, HIDDEN_FEATURE, 'Прочность бронежилета', 'прочность'];
  for (const word of publicWords) {
    const hit = GM_WORDS.filter((p) => word.toLowerCase().includes(p.toLowerCase()));
    assert.deepEqual(hit, [], word);
  }
  assert.equal(await scan(testScene('build-pub'), `const s = [${publicWords.map((w) => `\`${w}\``).join(',')}];`), 'clean');
  assert.equal(await scan(testScene('build-tou'), 'const f = MX(`Прочность объекта`,t.tough);'), 'leak');
});

test('every phrase of GM_WORDS is still written by the GM layer, so none guards a text that is gone', async () => {
  const { walk } = await import('./config.mjs');
  const gm = [join(ROOT, 'engine', 'gm'), join(ROOT, 'engine2d', 'gm'), join(ROOT, 'pages', 'gm')].flatMap(walk).filter((f) => /\.(ts|html|css)$/.test(f));
  const text = gm.map((f) => readFileSync(f, 'utf8')).join('\n');
  assert.deepEqual(GM_WORDS.filter((w) => !text.includes(w)), []);
});

/** Runs a skipped build of a staged scene quietly; what it printed to the error stream comes back. */
async function quietBuild(name) {
  const log = console.log;
  const err = console.error;
  const said = [];
  console.log = () => {};
  console.error = (...a) => said.push(a.join(' '));
  try {
    await buildScene(name, { ifNeeded: true });
    return { ok: true, said };
  } catch (e) {
    return { ok: false, said, msg: String(e?.message ?? e) };
  } finally {
    console.log = log;
    console.error = err;
  }
}

const SECRET_SCENE = `export default {
  build(b) {
    b.object({ id: 'chest', name: 'Сундук', traits: { portable: {}, 'trap': { armed: true, note: 'Игла' } } }, () => {});
    b.object({ id: 'desk', name: 'Парта', traits: {
      container: { inside: 'Записка' },
    } }, () => {});
  },
};
`;

test('the build refuses a scene whose public scene.ts gives a thing a behaviour of the GM\'s own, naming file and behaviour', async () => {
  const name = testScene('build-secret');
  const cleanup = stageScene(name, { playerJs: 'const note = `Стол`;', sceneTs: SECRET_SCENE });
  try {
    const r = await quietBuild(name);
    assert.equal(r.ok, false);
    assert.match(r.msg, /g\.sheet/);
    assert.ok(r.said.some((l) => l.includes('scene.ts') && l.includes('trap')), r.said.join('\n'));
    assert.ok(r.said.some((l) => l.includes('scene.ts') && l.includes('container')), r.said.join('\n'));
  } finally {
    cleanup();
  }
});

test('the same behaviours in gm.ts, and public ones in scene.ts, build', async () => {
  const name = testScene('build-sheet');
  const cleanup = stageScene(name, {
    playerJs: 'const note = `Стол`;',
    sceneTs: "export default { build(b) { b.object({ id: 'crate', name: 'Ящик', traits: { portable: {}, control: { who: 'party', may: ['move'] } } }, () => {}); } };\n",
    gmTs: "export default (g) => { g.sheet('crate', { traits: { trap: { armed: true, note: 'Игла' }, container: { inside: 'Записка' } } }); };\n",
  });
  try {
    const r = await quietBuild(name);
    assert.equal(r.ok, true, r.msg);
  } finally {
    cleanup();
  }
});

test('the GM notes of a 2D layout are phrases of the scan: each line of a note, cut, short lines left out', () => {
  const dir = join(ROOT, 'dist', '_layout-notes-test');
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, 'tokens.json'), JSON.stringify({ characters: [
      { id: 'a', name: 'А', gmNotes: `Тайная цена лота — двадцать тысяч.\nкоротко\n${'Очень длинная строка заметки '.repeat(4)}` },
      { id: 'b', name: 'Б' },
    ] }));
    assert.deepEqual(layoutNotePhrases(dir), ['Тайная цена лота — двадцать тысяч.', 'Очень длинная строка заметки Очень длинная строка заметки Оч']);
    assert.ok(layoutNotePhrases(join(SCENES, 'example-2d')).length >= 8);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a picture of a 2D scene\'s figurines is known in the players\' build by its name, with Vite\'s hash or without', () => {
  const isPicture = layoutPictureTest(join(SCENES, 'example-2d'));
  assert.equal(isPicture('dist/example-2d/player/assets/stable-boy-Bq3xZ_9a.webp'), true);
  assert.equal(isPicture('dist/example-2d/player/assets/stable-boy.webp'), true);
  assert.equal(isPicture('dist/example-2d/player/assets/map-Bq3xZ_9a.webp'), false);
  assert.equal(isPicture('dist/example-2d/player/assets/stable-boy-Bq3xZ_9a.js'), false);
  assert.equal(layoutPictureTest(join(ROOT, 'no-such-scene'))('x.webp'), false);
});

test('the players\' guard knows a 2D scene\'s layout by its module id, a ?query or \\0 aside', () => {
  const dir = 'C:/p/scenes/example-2d';
  const banned = ['c:/p/engine/gm'];
  for (const id of [`${dir}/tokens.json`, `${dir}/tokens.json?raw`, `${dir}/TOKENS-old.json?url`, `${dir}/tokens/innkeeper.webp?url`,
    `${dir}/tokens/innkeeper.webp`, `${dir}/gm.json`, 'C:/p/engine/gm/net.ts', '\0C:/p/engine/gm/x.ts?inline']) {
    assert.equal(gmModule(id, banned, dir), true, id);
  }
  for (const id of [`${dir}/map.webp?url`, `${dir}/map.json`, 'C:/p/scenes/other/tokens.json', 'C:/p/engine/gmx.ts', 'C:/p/shared/validate/tokens.ts']) {
    assert.equal(gmModule(id, banned, dir), false, id);
  }
});

test('the scan reads every text file of the players\' build, whatever its name, and through escapes', async () => {
  const clean = 'let a;';
  for (const [i, [file, body]] of [
    ['map.json', '{"name":"Истинное имя"}'], ['escaped.json', '{"name":"\\u0418\\u0441\\u0442\\u0438\\u043d\\u043d\\u043e\\u0435 \\u0438\\u043c\\u044f"}'],
    ['plan.svg', '<svg><title>истинное имя</title></svg>'], ['notes.txt', 'Истинное имя'], ['LICENSE', 'Истинное имя'], ['app.webmanifest', '{"name":"Истинное имя"}'], ['app.js.map', 'Истинное имя'],
  ].entries()) {
    assert.equal(await scan(testScene(`build-txt${i}`), clean, { files: { [file]: body } }), 'leak', file);
  }
  assert.equal(await scan(testScene('build-txtc'), clean, { files: { 'map.json': '{"name":"Имя"}', 'face.webp': Buffer.from([82, 73, 0, 1, 255]) } }), 'clean');
  assert.equal(await scan(testScene('build-both'), 'const s={ru:"Следы сажи на полу"};', { gmTs: "g.reveal({ title: bothWords('Следы сажи на полу') });" }), 'leak');
  assert.equal(await scan(testScene('build-tpl'), 'const s="Решётка у стола номер "+n;', { gmTs: 'g.trap({ title: `Решётка у стола ${n}` });' }), 'leak');
});

test('the titles of a GM source: any quotes, t(), a template by its parts, escapes; none too short to look for', () => {
  assert.deepEqual(titlesIn("a({ title: 'Плита' }); b({ title: t('Тайник за камнем') }); c({ title: \"Яма\" });"), ['Плита', 'Тайник за камнем']);
  assert.deepEqual(titlesIn("a({ title: 'Дверь \\'к чёрту\\'' }); b({ title: '\\u042f\\u043c\\u0430 с кольями' });"), ["Дверь 'к чёрту'", 'Яма с кольями']);
  assert.deepEqual(titlesIn('a({ title: `Решётка ${n} у стола` }); b({ title: t`Пластины из щелей ${a} и ${b}` }); c({ title: `Рот на стене` });'), ['Пластины из щелей', 'Рот на стене']);
  assert.deepEqual(titlesIn("a({ title: bothWords('Следы сажи') }); b({ title: { ru: 'Тайник', en: \"A cache\" }, tag: 'Т' });"), ['Следы сажи', 'Тайник', 'A cache']);
  assert.deepEqual(titlesIn("a({ title: { ru: 'Тайник {15}', /* later */ en: `A cache of ${n} coins` } }); b({ title: bothWords(/* seen late */ 'Следы сажи') }); c({ title: // no quotes\n 'Люк в полу' });"),
    ['Следы сажи', 'Люк в полу', 'Тайник {15}', 'A cache of']);
  assert.deepEqual(translatedIn("'Яма': 'Trap'", ['Яма']), []);
  assert.deepEqual(translatedIn("addWords({\n  'Следы сажи': 'Soot marks',\n  'Удар': 'Strike',\n});", ['Следы сажи']), ['Soot marks']);
  assert.deepEqual(titlesIn("subtitle: 'Не то', title: name, title: 'вторая строка'"), ['вторая строка']);
  const long = `Длинное ${'о'.repeat(300)}`;
  assert.deepEqual(titlesIn(`x({ title: '${long}' })`), [long]);
});

test('a GLB file over what a page shows ends the build, named with the reason', async () => {
  const name = testScene('build-glb');
  const cleanup = stageScene(name, {
    playerJs: 'const note = `Стол`;', sceneTs: "export default { assets: { hall: new URL('./hall.glb', import.meta.url).href } };\n",
  });
  const log = console.log;
  console.log = () => {};
  const lie = (count) => glbFile({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ componentType: 5126, count, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] }],
  });
  try {
    writeFileSync(join(SCENES, name, 'hall.glb'), lie(9_000_000));
    await assert.rejects(buildScene(name, { ifNeeded: true }), /hall\.glb: слишком много треугольников: 3\s000\s000 /);
    writeFileSync(join(SCENES, name, 'hall.glb'), lie(9));
    utimesSync(join(SCENES, name, 'hall.glb'), 1, 1);
    await buildScene(name, { ifNeeded: true });
  } finally {
    console.log = log;
    cleanup();
  }
});

test('the leak check reads the names inside a GLB model, not its numbers', () => {
  const dir = join(ROOT, 'dist', 'test-glb-text');
  mkdirSync(dir, { recursive: true });
  try {
    const json = Buffer.from('{"asset":{"version":"2.0"},"nodes":[{"name":"Тайный ход"}]} ');
    const head = Buffer.alloc(20);
    head.write('glTF', 0, 'latin1');
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(json.length, 12);
    head.write('JSON', 16, 'latin1');
    const file = join(dir, 'hall-1a2b3c4d.glb');
    writeFileSync(file, Buffer.concat([head, json, Buffer.from([0, 0, 1, 2])]));
    assert.ok(textOf(file).includes('тайный ход'));
    writeFileSync(join(dir, 'picture.png'), Buffer.from([137, 80, 0, 0]));
    assert.equal(textOf(join(dir, 'picture.png')), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
