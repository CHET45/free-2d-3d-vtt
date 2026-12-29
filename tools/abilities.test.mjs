import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { ROOT } from './config.mjs';
import { referenceState, repositoryIssues, timelineText } from './abilities.mjs';

const TOOL = join(ROOT, 'tools', 'abilities.mjs');
// copies of examples of the guide kept with the tests: the campaign's own files are whatever its GM made of them
const FIXTURES = join(ROOT, 'fixtures', 'campaign');
const STARTER = join(FIXTURES, 'abilities');

/** Runs the tool as the developer does, from the repository root. */
const run = (...args) => runIn('ru', ...args);

function runIn(lang, ...args) {
  const r = spawnSync(process.execPath, [TOOL, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VTT_LANG: lang } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const temps = [];
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'abilities-tool-'));
  temps.push(dir);
  return dir;
}
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

/** A campaign folder with these ability files, each given as its text. */
function campaign(files) {
  const dir = tempDir();
  mkdirSync(join(dir, 'abilities'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, 'abilities', name), text);
  return dir;
}

const starterText = (id) => readFileSync(join(STARTER, `${id}.json`), 'utf8');

describe('check', () => {
  test('the starter set passes with no error and no warning', () => {
    const ids = ['cursed-strike', 'cursed-bolt', 'shard-rain', 'closing-dome', 'flash-step', 'rush-strike'];
    const r = run('check', ...ids, '--dir', FIXTURES);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.out.trim(), `Проверено файлов: ${ids.length}. Ошибок: 0. Предупреждений: 0.`);
  });

  test('an fx error is an error with line, column, pointer and code, and the exit code is 1', () => {
    const text = starterText('cursed-bolt').replace('"shape": "bolt"', '"shpe": "bolt"');
    const dir = campaign({ 'cursed-bolt.json': text });
    const r = run('check', '--dir', dir);
    assert.equal(r.code, 1, r.out);
    const line = text.split('\n').findIndex((l) => l.includes('"shpe"')) + 1;
    assert.match(r.out, new RegExp(`abilities/cursed-bolt\\.json:${line}:\\d+ /fx/blocks/1/shpe \\[unknown-key\\] `));
    assert.match(r.out, /Ошибок: 1\. /);
  });

  test('an ability that takes the id of a code effect is an error (MD1)', () => {
    const text = starterText('cursed-strike').replace('"id": "cursed-strike"', '"id": "gate-ring"');
    const dir = campaign({ 'gate-ring.json': text });
    const r = run('check', 'gate-ring', '--dir', dir);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /abilities\/gate-ring\.json:3:\d+ \/id \[id\] .*gate-ring/);
  });

  test('a valid file that is not in canonical form is a warning that names the formatter; warnings exit 0', () => {
    const text = JSON.stringify(JSON.parse(starterText('cursed-strike')), null, 4);
    const dir = campaign({ 'cursed-strike.json': `${text}\n` });
    const r = run('check', 'cursed-strike', '--dir', dir);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /abilities\/cursed-strike\.json \[format\] .*node tools\/campaign\.mjs fmt/);
    assert.match(r.out, /Проверено файлов: 1\. Ошибок: 0\. Предупреждений: 1\./);
  });

  test('an id without a file and a broken file are errors; the others are still checked', () => {
    const dir = campaign({ 'broken.json': '{ "v": 1, "id": "broken",\n  "name": }\n', 'cursed-strike.json': starterText('cursed-strike') });
    const r = run('check', 'broken', 'nothing-here', 'cursed-strike', '--dir', dir);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /abilities\/broken\.json:2:\d+ \[syntax\] /);
    assert.match(r.out, /abilities\/nothing-here\.json \[missing\] /);
    assert.match(r.out, /Проверено файлов: 3\. Ошибок: 2\. /);
  });

  test('--json prints the CheckReport with paths relative to the working folder', () => {
    const text = starterText('cursed-bolt').replace('"dur": 0.45', '"dur": 9');
    const dir = campaign({ 'cursed-bolt.json': text });
    const r = run('check', 'cursed-bolt', '--dir', dir, '--json');
    assert.equal(r.code, 1);
    const report = JSON.parse(r.out);
    assert.equal(report.checked, 1);
    assert.equal(report.errors, 1);
    assert.equal(report.files.length, 1);
    assert.equal(report.files[0].issues[0].path, '/fx/blocks/1/dur');
    assert.equal(report.files[0].issues[0].code, 'range');
    assert.ok(!report.files[0].file.includes('\\'));
  });

  test('wrong arguments exit 2 with the usage', () => {
    assert.equal(run().code, 2);
    assert.equal(run('fmt').code, 2, 'v1 has no fmt here: node tools/campaign.mjs fmt formats');
    assert.equal(run('check', '--fast').code, 2);
    const r = run('timeline');
    assert.equal(r.code, 2);
    assert.match(r.err, /node tools\/abilities\.mjs check/);
  });
});

describe('the repository rules', () => {
  test('find Cyrillic under engine/fx/code and a marker word under engine/fx, engine/table and shared', () => {
    const root = tempDir();
    const put = (rel, text) => {
      mkdirSync(join(root, rel, '..'), { recursive: true });
      writeFileSync(join(root, rel), text);
    };
    put('engine/fx/code/ring.ts', 'export const a = 1;\nconst label = "Кольцо";\n');
    put('engine/fx/code/clean.ts', 'export const b = 2;\n');
    put('engine/table/ui/x.ts', `const id = "${'trap'}-door";\n`);
    put('shared/y.ts', `// ${'Reveal'}-all\n`);
    put('engine/net/z.ts', `const id = "${'trap'}-door";\n`);
    const issues = repositoryIssues(root);
    const lines = issues.map((f) => `${f.file.slice(root.length + 1).split('\\').join('/')} ${f.issues.map((i) => `${i.line}:${i.col} ${i.code} ${i.level}`).join(',')}`);
    assert.deepEqual(lines.sort(), [
      'engine/fx/code/ring.ts 2:16 text error',
      'engine/table/ui/x.ts 1:13 text error',
      'shared/y.ts 1:4 text error',
    ]);
  });

  test('hold for this repository', () => {
    assert.deepEqual(repositoryIssues(ROOT), []);
  });
});

describe('timeline', () => {
  test('cursed-bolt: the timing table, the worst-case peaks, the moments and the chart', () => {
    const r = run('timeline', 'cursed-bolt', '--dir', FIXTURES);
    assert.equal(r.code, 0, r.err);
    const lines = r.out.trimEnd().split('\n');
    assert.match(lines[0], /^cursed-bolt {2}Фигурка, до 18 м \(60 фт\) · целей: 1 · 1\.55 с$/);
    assert.match(lines[1], /^ +# +блок +id +экз +start +hit +end$/);
    const rows = lines.slice(2, 7).map((l) => l.trim().split(/\s+/));
    assert.deepEqual(rows, [
      ['0', 'particles', '-', '1', '0.00', '-', '0.50'],
      ['1', 'projectile', 'shot', '1', '0.50', '0.95', '1.05'],
      ['2', 'burst', '-', '1', '0.95', '-', '1.55', 'at', 'shot.hit'],
      ['3', 'react', '-', '1', '0.95', '-', '1.30', 'at', 'shot.hit'],
      ['4', 'shake', '-', '1', '0.95', '-', '1.15', 'at', 'shot.hit'],
    ]);
    assert.equal(lines[7], '  пик в худшем случае: отрисовок 7 из 60, частиц 30 из 3000, светильников 0 из 2, звуков 2 из 8, экземпляров 5 из 240');
    assert.equal(lines[8], '  кадры: 0.16 0.47 0.78 0.98 1.09 1.40');
    const bars = (from, n) => `${' '.repeat(from)}${'█'.repeat(n)}`;
    assert.deepEqual(lines.slice(9), [
      `   0 ${bars(0, 13)}`,
      `   1 ${bars(13, 14)}`,
      `   2 ${bars(25, 15)}`,
      `   3 ${bars(25, 9)}`,
      `   4 ${bars(25, 5)}`,
    ]);
  });

  test('--targets fans out over more figurines, and the printed function agrees with the command', () => {
    const text = timelineText(JSON.parse(starterText('lightning-line')), 4);
    assert.match(text.split('\n')[0], /· целей: 4 ·/);
    const burst = text.split('\n').find((l) => /^ +5 +burst/.test(l));
    assert.equal(burst.trim().split(/\s+/)[3], '4');
    assert.equal(run('timeline', 'lightning-line', '--targets', '4', '--dir', FIXTURES).out, text);
  });

  test('on an English table every line is in English, the aim among them', () => {
    const dir = campaign({ 'shard-rain.json': starterText('shard-rain') });
    const r = runIn('en', 'timeline', 'shard-rain', '--dir', dir);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^shard-rain  Spot, up to 60 ft \(18 m\), /);
    assert.doesNotMatch(r.out, /[А-Яа-яЁё]/);
  });

  test('an invalid file prints its errors and exits 1; a wrong --targets exits 2', () => {
    const dir = campaign({ 'cursed-bolt.json': starterText('cursed-bolt').replace('"dur": 0.45', '"dur": 9') });
    const r = run('timeline', 'cursed-bolt', '--dir', dir);
    assert.equal(r.code, 1);
    assert.match(r.out, /\/fx\/blocks\/1\/dur \[range\]/);
    assert.equal(run('timeline', 'cursed-bolt', '--targets', 'many', '--dir', FIXTURES).code, 2);
  });
});

describe('docs', () => {
  test('the committed reference is the one the registry writes', () => {
    const r = run('docs', '--check');
    assert.equal(r.code, 0, r.out);
    assert.equal(referenceState(ROOT).stale, false);
  });

  test('a stale or missing reference is reported, and reading its state writes nothing', () => {
    const root = tempDir();
    assert.equal(referenceState(root).stale, true);
    mkdirSync(join(root, 'docs'));
    writeFileSync(join(root, 'docs', 'fx-reference.md'), 'old\n');
    assert.equal(referenceState(root).stale, true);
    assert.equal(readFileSync(join(root, 'docs', 'fx-reference.md'), 'utf8'), 'old\n');
    const committed = readFileSync(join(ROOT, 'docs', 'fx-reference.md'), 'utf8');
    assert.equal(committed.split('\n')[0], '<!-- written by tools/abilities.mjs docs; do not edit -->');
  });
});

describe('remarks', () => {
  test('lists the open remarks with their moment and block, file by file, and never fails', () => {
    const base = JSON.parse(starterText('cursed-bolt'));
    base.remarks = [
      { at: 1794510000000, text: 'Снаряд пусть летит медленнее', done: false, t: 0.7, block: 'shot' },
      { at: 1794510000500, text: 'Уже исправлено', done: true, reply: 'dur 0.45' },
      { at: 1794510001000, text: 'Взрыв темнее', done: false, block: 2 },
    ];
    const dir = campaign({ 'cursed-bolt.json': JSON.stringify(base), 'broken.json': '{ "remarks": [' , 'cursed-strike.json': starterText('cursed-strike') });
    const r = run('remarks', '--dir', dir);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.out.trimEnd().split('\n'), [
      'cursed-bolt.json: 2',
      '  at 1794510000000 · 0.70 с · блок shot',
      '    Снаряд пусть летит медленнее',
      '  at 1794510001000 · блок 2',
      '    Взрыв темнее',
      'Открытых замечаний: 2. Файлов с замечаниями: 1. Не прочитано файлов: 1 (broken.json).',
    ]);
    assert.equal(run('remarks', 'cursed-strike', '--dir', dir).out.trim(), 'Открытых замечаний нет.');
  });
});

test('a file that is not there is named by its whole path; a folder with no campaign in it says that the starter abilities are read', () => {
  const data = tempDir();
  mkdirSync(join(data, 'campaign', 'abilities'), { recursive: true });
  const check = (VTT_DATA) => {
    const r = spawnSync(process.execPath, [TOOL, 'check', 'nosuch'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru', VTT_DATA } });
    assert.equal(r.status, 1);
    return [r.stdout, r.stderr];
  };
  const [out, err] = check(data);
  assert.ok(out.includes(`файла нет: ${join(data, 'campaign', 'abilities', 'nosuch.json')}`), out);
  assert.equal(err, '');
  assert.match(check(join(data, 'campaign'))[1], /нет папки campaign, взяты стартовые способности\. VTT_DATA называет папку, в которой лежит campaign/);
});
