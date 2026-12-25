import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';
import { abilityTag } from '../shared/approval.ts';
import type { Ability, Character } from '../shared/model.ts';
import { HOOKS } from '../shared/schema.ts';
import { printAbility } from '../shared/stable-json.ts';
import { checkCampaign, formatReport } from './check.ts';
import type { CheckReport } from './check.ts';
import { copyFixture, FIXTURES, makeAbility, makeChar, makeToken, pngBytes, removeScratch, scratch, testHooks, writeCampaign } from './testkit.ts';

after(removeScratch);

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = path.join(ROOT, 'tools', 'campaign.mjs');

function run(...args: string[]): { code: number; out: string; err: string } {
  return runWith({}, ...args);
}
function runWith(env: Record<string, string>, ...args: string[]): { code: number; out: string; err: string } {
  const r = spawnSync(process.execPath, [TOOL, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru', ...env } });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
}

const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join('/');
const lines = (s: string) => s.trim().split('\n');

/** Every file of a folder with its bytes, to see that a run changed nothing. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.readFileSync(p).toString('base64');
    }
  };
  walk(dir);
  return out;
}

describe('the campaign tool in English', () => {
  const en = (...args: string[]) => {
    const r = spawnSync(process.execPath, [TOOL, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VTT_LANG: 'en' } });
    return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
  };

  test('check: the places and the codes stay, the words are English', () => {
    const r = en('check', '--dir', 'server/fixtures/broken');
    assert.equal(r.code, 1, r.err);
    assert.match(r.out, /characters\/range\.json:6:21 \/stats\/2 \[range\] a number from 0 to 99, here 400/);
    assert.match(r.out, /Files checked: 7\. Errors: 7\. Warnings: 0\./);
    assert.doesNotMatch(r.out, /[А-Яа-яЁё]/);
  });

  test('--json is for a program and stays as it was', () => {
    const args = ['check', '--dir', 'server/fixtures/broken', '--json'];
    assert.equal(en(...args).out, run(...args).out);
  });

  test('wrong arguments: the reason and the whole help', () => {
    const r = en('bless');
    assert.notEqual(r.code, 0);
    assert.match(r.err + r.out, /node tools\/campaign\.mjs check \[file…\]/);
    assert.doesNotMatch(r.err + r.out, /[А-Яа-яЁё]/);
  });

  test('a campaign that has its language decides over the computer', () => {
    const dir = scratch('lang');
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ v: 1, lang: 'ru' }));
    assert.match(en('check', '--dir', dir).out, /Проверено файлов/);
  });
});

describe('check', () => {
  test('the good fixture campaign passes with nothing to say', () => {
    const r = run('check', '--dir', 'server/fixtures/good');
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(r.out.trim(), 'Проверено файлов: 6. Ошибок: 0. Предупреждений: 0.');
  });

  test('one broken fixture per kind of error: the expected line, and exit 1', () => {
    const broken = path.join(FIXTURES, 'broken');
    const cases: Array<[string, string]> = [
      ['characters/syntax.json', 'characters/syntax.json:5:3 [syntax] ошибка JSON в строке 5, столбце 3'],
      ['characters/range.json', 'characters/range.json:6:21 /stats/2 [range] число от 0 до 99, а здесь 400'],
      ['characters/Bad-Name.json', 'characters/Bad-Name.json [name] имя файла должно быть id'],
      ['characters/mismatch.json', 'characters/mismatch.json:3:9 /id [id-mismatch] id не совпадает с именем файла'],
      ['characters/newer.json', 'characters/newer.json:2:8 /v [version] файл создан более новой версией'],
      ['characters/invariant.json', 'characters/invariant.json:5:13 /unique [invariant] персонаж игрока всегда уникален'],
      ['abilities/fx-number.json', 'abilities/fx-number.json:19:9 /fx [type] ожидался объект'],
    ];
    for (const [file, line] of cases) {
      const r = run('check', '--dir', rel(broken), rel(path.join(broken, file)));
      assert.equal(r.code, 1, file);
      assert.ok(lines(r.out)[0].startsWith(`server/fixtures/broken/${line}`), `${file}: ${r.out}`);
      assert.match(lines(r.out).at(-1)!, /^Проверено файлов: 1\. Ошибок: 1\. Предупреждений: 0\.$/);
    }
    const syntax = run('check', '--dir', rel(broken), rel(path.join(broken, 'characters', 'syntax.json')));
    assert.match(lines(syntax.out)[1], /^ {4}\S/, 'the parser\'s own words follow on an indented line');
    const whole = run('check', '--dir', rel(broken));
    assert.equal(whole.code, 1);
    assert.match(lines(whole.out).at(-1)!, /^Проверено файлов: 7\. Ошибок: 7\./);
  });

  test('a path written from the campaign folder is taken as well as one from the current folder', () => {
    const r = run('check', '--dir', 'server/fixtures/broken', 'characters/range.json');
    assert.equal(r.code, 1, r.out + r.err);
    assert.doesNotMatch(r.out, /не из папки кампании/);
    assert.ok(r.out.includes('/stats/2 [range]'), r.out);
  });

  test('encodings: UTF-16 and cp1251 are named, a byte order mark is forgiven', async () => {
    const dir = path.join(scratch('check-encoding'), 'campaign');
    const json = '{ "kind": "npc", "name": "Тень" }';
    writeCampaign(dir, {
      files: {
        'characters/utf16.json': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, 'utf16le')]),
        'characters/cp1251.json': Buffer.from([0x7b, 0x22, 0x6e, 0x61, 0x6d, 0x65, 0x22, 0x3a, 0x22, 0xd2, 0xe5, 0xed, 0xfc, 0x22, 0x7d]),
        'characters/bom.json': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json.replace('{', '{\r\n'))]),
      },
    });
    const report = await checkCampaign(dir, testHooks());
    const byFile = Object.fromEntries(report.files.map((f) => [path.basename(f.file), f.issues.map((i) => `${i.code} ${i.msg}`)]));
    assert.deepEqual(byFile, {
      'cp1251.json': ['encoding файл не в UTF-8'],
      'utf16.json': ['encoding файл в UTF-16, сохраните как UTF-8'],
    });
    assert.equal(report.checked, 3);
  });

  test('warnings do not fail the check: unknown keys, references nowhere, twins, an ability changed after approval', async () => {
    const dir = path.join(scratch('check-warnings'), 'campaign');
    const changed = makeAbility('changed', { status: 'approved' });
    changed.approvedTag = abilityTag({ ...changed, range: 99 });
    writeCampaign(dir, {
      chars: [
        { ...makeChar('rin', { name: 'Рин', abilities: ['ghost'], portrait: 'ffffffffffffffffffff.png' }), extraNote: 'из файла' } as Character,
        makeChar('rin-2', { name: 'рин' }),
      ],
      abilities: [changed, makeAbility('quiet', { description: '' })],
      table: { scene: 'example', tokens: [makeToken('t-1', 'nobody')] },
    });
    const report = await checkCampaign(dir, testHooks());
    assert.equal(report.errors, 0);
    const text = formatReport(report, dir);
    for (const want of [
      // the members of version 2 stand between the abilities and what the schema does not know
      'characters/rin.json:119:16 /extraNote [unknown-key] неизвестное поле (сохранится как есть)',
      'characters/rin.json:31:17 /abilities/0 [ref] способности с таким id нет',
      'characters/rin.json:9:15 /portrait [ref] такой картинки нет среди файлов кампании',
      'characters/rin.json:7:11 /name [invariant] то же имя у персонажа rin-2',
      'characters/rin-2.json:7:11 /name [invariant] то же имя у персонажа rin',
      'abilities/changed.json:6:18 /approvedTag [invariant] изменена после проверки',
      'abilities/quiet.json:11:18 /description [missing] нет описания для игроков',
      'tables/example.json:7:15 /tokens/0/char [ref] персонажа с таким id нет',
    ]) assert.ok(text.includes(want), `missing: ${want}\n${text}`);
    const r = run('check', '--dir', dir);
    assert.equal(r.code, 0);
    assert.match(lines(r.out).at(-1)!, /Ошибок: 0\. Предупреждений: 8\.$/);
  });

  test('the roster of players is checked as the server reads it, and its errors never quote a key', async () => {
    const dir = path.join(scratch('check-players'), 'campaign');
    const key = 'AAAAAAAAAAAAAAAAAAAAAA';
    writeCampaign(dir, { files: { 'players.json': JSON.stringify({ v: 1, players: [{ name: 'Мио', key }, { name: 'мио', key }] }, null, 2) } });
    const report = await checkCampaign(dir, testHooks());
    assert.equal(report.checked, 1);
    assert.equal(report.errors, 2);
    const text = formatReport(report, dir);
    assert.ok(text.includes('players.json:9:15 /players/1/name [invariant] имя «мио» уже есть в списке'), text);
    assert.ok(!text.includes(key), text);
  });

  test('--json prints the report with paths as given', () => {
    const r = run('check', '--json', '--dir', 'server/fixtures/broken', 'server/fixtures/broken/characters/range.json');
    assert.equal(r.code, 1);
    const report = JSON.parse(r.out) as CheckReport;
    assert.equal(report.checked, 1);
    assert.equal(report.files[0].file, 'server/fixtures/broken/characters/range.json');
    assert.deepEqual(report.files[0].issues[0], {
      path: '/stats/2', code: 'range', msg: 'число от 0 до 99, а здесь 400', level: 'error', line: 6, col: 21,
    });
  });

  test('wrong arguments exit 2 with the usage', () => {
    for (const args of [[], ['nope'], ['check', '--nope'], ['seed'], ['seed', '.', '--kind', 'boss'], ['check', '--dir'], ['check', '--dir', 'no/such/folder']]) {
      const r = run(...args);
      assert.equal(r.code, 2, args.join(' '));
      assert.match(r.err, /Как запускать:/);
    }
  });

  test('where nobody has played yet a check says so, and a command without its name still tells how to run it', () => {
    const none = { VTT_DATA: path.join(scratch('no-campaign'), 'data') };
    for (const command of ['check', 'fmt', 'migrate']) assert.match(runWith(none, command).err, /^Кампании ещё нет: /, command);
    for (const command of ['seed', 'place', 'restore']) {
      const r = runWith(none, command);
      assert.equal(r.code, 2, command);
      assert.match(r.err, /Как запускать:/, command);
    }
  });
});

describe('seed', () => {
  test('one character per folder, the first picture as the portrait; the second run changes nothing', () => {
    const root = scratch('seed');
    const dir = path.join(root, 'campaign');
    const from = path.join(root, 'party');
    const picture = pngBytes(256, 320, 'рин');
    const put = (file: string, data: string | Buffer) => {
      fs.mkdirSync(path.dirname(path.join(from, file)), { recursive: true });
      fs.writeFileSync(path.join(from, file), data);
    };
    put('Рин/2-portrait.png', picture);
    put('Рин/10-other.png', pngBytes(10, 10, 'другая'));
    put('Рин/notes.txt', 'не картинка');
    put('Ада/readme.md', 'без картинки');
    put('Битый/a.png', Buffer.from('not a picture at all'));
    const dry = run('seed', from, '--dir', dir, '--owner', 'Мио', '--dry');
    assert.equal(dry.code, 1, dry.out);
    assert.equal(fs.existsSync(path.join(dir, 'characters')), false);
    const first = run('seed', from, '--dir', dir, '--owner', 'Мио');
    assert.equal(first.code, 1, first.out);
    assert.match(first.out, /^ошибка: «Битый»: a\.png: это не картинка png, jpg или webp$/m);
    assert.match(lines(first.out).at(-1)!, /^Создано: 2\. Пропущено: 0\. Ошибок: 1\.$/);
    const rin = JSON.parse(fs.readFileSync(path.join(dir, 'characters', 'rin.json'), 'utf8')) as Character;
    assert.equal(rin.kind, 'pc');
    assert.equal(rin.owner, 'Мио');
    assert.equal(rin.look.kind, 'standee');
    assert.match(String(rin.portrait), /^[0-9a-f]{20}\.png$/);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'assets', String(rin.portrait))), picture);
    const aoi = JSON.parse(fs.readFileSync(path.join(dir, 'characters', 'ada.json'), 'utf8')) as Character;
    assert.equal(aoi.portrait, null);
    assert.equal(run('check', '--dir', dir).code, 0);
    const before = snapshot(dir);
    const second = run('seed', from, '--dir', dir, '--owner', 'Мио');
    assert.match(lines(second.out).at(-1)!, /^Создано: 0\. Пропущено: 2\. Ошибок: 1\.$/);
    assert.deepEqual(snapshot(dir), before);
  });

  test('a taken id gets a suffix; NPCs without an owner', () => {
    const root = scratch('seed-npc');
    const dir = path.join(root, 'campaign');
    writeCampaign(dir, { chars: [makeChar('ten', { name: 'Другой' })] });
    fs.mkdirSync(path.join(root, 'npcs', 'Тень'), { recursive: true });
    const r = run('seed', path.join(root, 'npcs'), '--dir', dir, '--kind', 'npc');
    assert.equal(r.code, 0, r.out);
    const made = JSON.parse(fs.readFileSync(path.join(dir, 'characters', 'ten-2.json'), 'utf8')) as Character;
    assert.equal(made.kind, 'npc');
    assert.equal(made.unique, false);
    assert.equal(made.owner, null);
  });
});

describe('fmt', () => {
  test('rewrites valid files in canonical form, once; broken files are left alone', () => {
    const dir = copyFixture('good');
    const file = path.join(dir, 'characters', 'rin.json');
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    const shuffled = Object.fromEntries(Object.entries(value).reverse());
    fs.writeFileSync(file, `\u{feff}${JSON.stringify(shuffled, null, 4).replace(/\n/g, '\r\n')}`);
    const ability = path.join(dir, 'abilities', 'cursed-strike.json');
    const canonicalAbility = fs.readFileSync(ability, 'utf8');
    fs.writeFileSync(ability, JSON.stringify(JSON.parse(canonicalAbility)));
    fs.writeFileSync(path.join(dir, 'characters', 'broken.json'), '{ "kind": "npc", ');
    const brokenBefore = fs.readFileSync(path.join(dir, 'characters', 'broken.json'));
    const check = run('fmt', '--check', '--dir', dir);
    assert.equal(check.code, 1);
    assert.match(check.out, /не в каноническом виде: .*characters\/rin\.json/);
    const once = run('fmt', '--dir', dir);
    assert.equal(once.code, 1, 'the broken file is reported');
    assert.match(once.out, /переписан: .*abilities\/cursed-strike\.json/);
    assert.match(once.out, /переписан: .*characters\/rin\.json/);
    assert.match(once.out, /characters\/broken\.json:1:18 \[syntax\]/);
    assert.equal(fs.readFileSync(ability, 'utf8'), canonicalAbility);
    assert.equal(fs.readFileSync(file, 'utf8'), fs.readFileSync(path.join(FIXTURES, 'good', 'characters', 'rin.json'), 'utf8'));
    assert.deepEqual(fs.readFileSync(path.join(dir, 'characters', 'broken.json')), brokenBefore);
    fs.rmSync(path.join(dir, 'characters', 'broken.json'));
    const twice = run('fmt', '--dir', dir);
    assert.equal(twice.code, 0);
    assert.equal(twice.out.trim(), 'Все файлы уже в каноническом виде.');
    assert.equal(run('fmt', '--check', '--dir', dir).code, 0);
  });

  test('the canonical text of an ability keeps unknown keys after the known ones', () => {
    const dir = path.join(scratch('fmt-unknown'), 'campaign');
    const a = { ...makeAbility('x'), zeta: 1, alpha: { b: 2 } } as Ability;
    writeCampaign(dir, { files: { 'abilities/x.json': JSON.stringify(a) } });
    assert.equal(run('fmt', '--dir', dir).code, 0);
    const text = fs.readFileSync(path.join(dir, 'abilities', 'x.json'), 'utf8');
    assert.equal(text, printAbility(a, HOOKS));
    assert.ok(text.indexOf('"zeta"') > text.indexOf('"fx"'));
  });
});
