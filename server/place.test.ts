import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';
import type { Character, TableFile, Token } from '../shared/model.ts';
import { fromLegacy } from '../shared/objects/v1-kit.ts';
import { HOOKS } from '../shared/schema.ts';
import { sketchIssue } from '../shared/sketch.ts';
import type { SketchLine } from '../shared/sketch.ts';
import { printObjects } from '../shared/stable-json.ts';
import { parseSketchFile } from '../shared/validate/sketch.ts';
import { checkLayout, firstLayout, placeLayout } from './place.ts';
import type { PlaceOptions } from './place.ts';
import { sha256 } from './store/atomic.ts';
import { takeLock } from './store/lock.ts';
import { makeChar, makeToken, pngBytes, removeScratch, scratch, writeCampaign } from './testkit.ts';

after(removeScratch);

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = path.join(ROOT, 'tools', 'campaign.mjs');
const SCENE = 'hall';
const LOT_PICTURE = pngBytes(64, 64, 'lot');

const LAYOUT = {
  v: 1,
  characters: [
    { id: 'lot-01', name: 'Лот №01. Веер', image: 'tokens/lot01.png', subtitle: '2-й ранг', gmNotes: 'Останавливает того, кто бежит.' },
    { id: 'waiter', name: 'Официант', template: true, hp: 7 },
    { id: 'john', name: 'Джек', existing: true },
  ],
  tokens: [
    { char: 'lot-01', uv: [0.5, 0.25] },
    { char: 'waiter', uv: [0.25, 0.5], label: 'Официант' },
    { char: 'waiter', at: [3, 4], label: 'Официант у бара', hidden: true },
    { char: 'john', at: [10, 20] },
  ],
};

interface Room { root: string; scenes: string; dir: string; sceneDir: string; tableFile: string }

/** A scene folder with a map 30 m wide on a picture of 1334 × 2000, a layout, and a campaign that has John already. */
function room(o: { layout?: unknown; map?: boolean; table?: TableFile; john?: boolean } = {}): Room {
  const root = scratch('place');
  const scenes = path.join(root, 'scenes');
  const sceneDir = path.join(scenes, SCENE);
  fs.mkdirSync(path.join(sceneDir, 'tokens'), { recursive: true });
  fs.writeFileSync(path.join(sceneDir, 'tokens.json'), JSON.stringify(o.layout ?? LAYOUT, null, 2));
  fs.writeFileSync(path.join(sceneDir, 'tokens', 'lot01.png'), LOT_PICTURE);
  if (o.map !== false) {
    fs.writeFileSync(path.join(sceneDir, 'map.json'), JSON.stringify({ v: 1, image: 'map.png', width: 30 }));
    fs.writeFileSync(path.join(sceneDir, 'map.png'), pngBytes(1334, 2000));
  }
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, { chars: o.john === false ? [] : [makeChar('john', { name: 'Джек Карсон', gmNotes: 'свой лист' })], ...(o.table ? { table: o.table } : {}) });
  fs.mkdirSync(path.join(dir, 'characters'), { recursive: true });
  return { root, scenes, dir, sceneDir, tableFile: path.join(dir, 'tables', `${SCENE}.json`) };
}

function options(r: Room, o: Partial<PlaceOptions> = {}): PlaceOptions & { lines: string[] } {
  const lines: string[] = [];
  return { scene: SCENE, scenesDir: r.scenes, dir: r.dir, hooks: HOOKS, dry: false, reset: false, log: (l) => lines.push(l), lines, ...o };
}

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;
const tableOf = (r: Room) => readJson<TableFile>(r.tableFile);
const byLabel = (t: TableFile, char: string, label: string | null) => t.tokens.find((x) => x.char === char && x.label === label);

/** Every file under a folder with its hash, to see that a run changed nothing. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = path.join(e.parentPath, e.name);
    out[path.relative(dir, file)] = sha256(fs.readFileSync(file));
  }
  return out;
}

describe('place', () => {
  test('makes the missing characters, copies their pictures into assets and puts every figurine on the table in metres', async () => {
    const r = room();
    const john = fs.readFileSync(path.join(r.dir, 'characters', 'john.json'));
    const o = options(r);
    const result = await placeLayout(o);
    assert.equal(result.ok, true, o.lines.join('\n'));
    assert.deepEqual(result.created, ['lot-01', 'waiter']);
    assert.deepEqual(result.existing, ['john']);
    assert.equal(result.added, 4);

    const lot = readJson<Character>(path.join(r.dir, 'characters', 'lot-01.json'));
    const asset = `${sha256(LOT_PICTURE).slice(0, 20)}.png`;
    assert.equal(lot.portrait, asset);
    assert.deepEqual(fs.readFileSync(path.join(r.dir, 'assets', asset)), LOT_PICTURE);
    assert.equal(lot.unique, true);
    assert.equal(lot.subtitle, '2-й ранг');
    assert.equal(lot.gmNotes, 'Останавливает того, кто бежит.');
    const waiter = readJson<Character>(path.join(r.dir, 'characters', 'waiter.json'));
    assert.equal(waiter.unique, false);
    assert.equal(waiter.vitals.hp, 7);
    assert.deepEqual(fs.readFileSync(path.join(r.dir, 'characters', 'john.json')), john, 'a character already there is left alone');

    const table = tableOf(r);
    assert.equal(table.tokens.length, 4);
    const height = Math.round((30 * 2000 / 1334) * 1000) / 1000;
    assert.deepEqual(byLabel(table, 'lot-01', null)?.p, [15, 0, Math.round(height * 0.25 * 1000) / 1000]);
    assert.equal(byLabel(table, 'lot-01', null)?.vitals, null);
    const first = byLabel(table, 'waiter', 'Официант')!;
    assert.deepEqual(first.p, [7.5, 0, Math.round(height * 0.5 * 1000) / 1000]);
    assert.equal(first.vitals?.hp, 7, 'a template figurine has hit points of its own');
    const hidden = byLabel(table, 'waiter', 'Официант у бара')!;
    assert.deepEqual([hidden.p, hidden.hidden], [[3, 0, 4], true]);
    assert.deepEqual(byLabel(table, 'john', null)?.p, [10, 0, 20]);
  });

  test('a second run moves no figurine the GM moved, keeps what the GM added and adds only what is missing', async () => {
    const r = room();
    assert.equal((await placeLayout(options(r))).ok, true);
    const table = tableOf(r);
    const moved = byLabel(table, 'waiter', 'Официант')!;
    const added: Token = makeToken('extra1', 'waiter', { label: 'Официант 2', p: [1, 0, 1], vitals: { hp: 3, hpMax: 7, hpTemp: 0, counters: [] } });
    const tokens = table.tokens.filter((t) => t.char !== 'john').map((t) => (t.id === moved.id ? { ...t, p: [20, 0, 30] as [number, number, number] } : t));
    fs.writeFileSync(r.tableFile, JSON.stringify({ v: 1, scene: SCENE, tokens: [...tokens, added] }));

    const o = options(r);
    const again = await placeLayout(o);
    assert.equal(again.ok, true, o.lines.join('\n'));
    assert.deepEqual([again.created, again.added, again.stayed], [[], 1, 3]);
    const after = tableOf(r);
    assert.equal(after.tokens.length, 5);
    assert.deepEqual(byLabel(after, 'waiter', 'Официант')?.p, [20, 0, 30]);
    assert.deepEqual(byLabel(after, 'waiter', 'Официант 2')?.p, [1, 0, 1]);
    assert.ok(byLabel(after, 'john', null), 'the missing one is back');

    const third = await placeLayout(options(r));
    assert.equal(third.added, 0);
    assert.deepEqual(tableOf(r), after, 'nothing to do: the table stays as it was');
  });

  test('--replace makes the table the layout: figurines of an earlier layout go, the players\u2019 and the characters\u2019 files stay', async () => {
    const r = room();
    await placeLayout(options(r));
    // the layout's characters got new ids, as the auction's did
    const renamed = JSON.parse(JSON.stringify(LAYOUT).replaceAll('lot-01', 'evening-lot-01').replaceAll('"waiter"', '"evening-waiter"'));
    fs.writeFileSync(path.join(r.sceneDir, 'tokens.json'), JSON.stringify(renamed));
    const before = tableOf(r);
    writeCampaign(r.dir, { chars: [makeChar('rin', { name: 'Рин', kind: 'pc' })], table: { ...before, tokens: [...before.tokens, makeToken('t-rin', 'rin', { p: [1, 0, 1] }), makeToken('t-lost', 'nobody', { p: [2, 0, 2] })] } });

    const dry = options(r, { dry: true });
    await placeLayout(dry);
    assert.ok(dry.lines.some((l) => l.includes('не из этой раскладки: 3') && l.includes('--replace')), dry.lines.join('\n'));

    const o = options(r, { replace: true });
    const result = await placeLayout(o);
    assert.equal(result.ok, true, o.lines.join('\n'));
    assert.deepEqual([result.added, result.reset, result.removed], [3, 1, 3]);
    const now = tableOf(r);
    assert.deepEqual(now.tokens.map((t) => t.char).sort(), ['evening-lot-01', 'evening-waiter', 'evening-waiter', 'john', 'nobody', 'rin'], 'no doubles; a player\u2019s figurine and one whose sheet does not read stay');
    assert.ok(result.backup !== null && fs.existsSync(result.backup));
    assert.ok(fs.existsSync(path.join(r.dir, 'characters', 'lot-01.json')), 'no sheet is deleted');
    assert.equal((await placeLayout(options(r, { replace: true }))).removed, 0);
  });

  test('--replace leaves a player\u2019s companion, a summoned figurine and one that holds a thing; objects that do not read stop it', async () => {
    const r = room();
    await placeLayout(options(r));
    const before = tableOf(r);
    const objects = path.join(r.dir, 'objects', `${SCENE}.json`);
    writeCampaign(r.dir, {
      chars: [makeChar('wolf', { owner: 'Аня' }), makeChar('spirit'), makeChar('porter'), makeChar('guard')],
      table: { ...before, tokens: [...before.tokens, makeToken('t-wolf', 'wolf'), makeToken('t-spirit', 'spirit', { summon: { by: 't-wolf', since: 1 } }), makeToken('t-porter', 'porter'), makeToken('t-guard', 'guard')] },
    });
    fs.mkdirSync(path.dirname(objects), { recursive: true });
    fs.writeFileSync(objects, '{ broken');
    const refused = options(r, { replace: true });
    const table = fs.readFileSync(r.tableFile);
    assert.equal((await placeLayout(refused)).ok, false);
    assert.deepEqual(fs.readFileSync(r.tableFile), table, 'nothing is written');

    const tray = fromLegacy({
      id: 'tray', body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.4, 0.1, 0.4], at: [0, 0, 0], color: '#a07a4a' }] } },
      tpl: null, base: null, name: 'Поднос', note: '', gmNotes: '', p: [0, 1, 0], ry: 0, s: 1, hidden: false, gone: false, solid: false, walk: false,
      hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null, rounds: null, by: '', ability: null, cast: null, since: 0,
      carrier: { kind: 'token', id: 't-porter', offset: [0, 1, 0], ry: 0 },
    }, true);
    fs.writeFileSync(objects, printObjects({ scene: SCENE, block: true, seq: 1, objects: [tray], undo: [], redo: [] }));
    const o = options(r, { replace: true });
    const result = await placeLayout(o);
    assert.equal(result.ok, true, o.lines.join('\n'));
    assert.equal(result.removed, 1);
    assert.deepEqual(tableOf(r).tokens.map((t) => t.id).filter((id) => id.startsWith('t-')).sort(), ['t-porter', 't-spirit', 't-wolf']);
    assert.ok(o.lines.some((l) => l.includes('porter') && l.includes('в руках')), o.lines.join('\n'));
  });

  test('--reset puts the figurines of the layout back, fresh, keeps the others and a copy of the table', async () => {
    const r = room();
    await placeLayout(options(r));
    const table = tableOf(r);
    const moved = byLabel(table, 'waiter', 'Официант')!;
    const extra = makeToken('extra1', 'john', { label: 'Двойник', p: [2, 0, 2] });
    const tokens = table.tokens.map((t) => (t.id === moved.id ? { ...t, p: [20, 0, 30] as [number, number, number], hidden: true, vitals: { ...t.vitals!, hp: 1 } } : t));
    const before = JSON.stringify({ v: 1, scene: SCENE, tokens: [...tokens, extra] });
    fs.writeFileSync(r.tableFile, before);

    const o = options(r, { reset: true });
    const result = await placeLayout(o);
    assert.equal(result.ok, true, o.lines.join('\n'));
    assert.equal(result.reset, 4);
    const after = tableOf(r);
    const back = byLabel(after, 'waiter', 'Официант')!;
    assert.equal(back.id, moved.id);
    assert.deepEqual([back.p, back.hidden, back.vitals?.hp], [moved.p, false, 7]);
    assert.deepEqual(byLabel(after, 'john', 'Двойник')?.p, [2, 0, 2]);
    assert.ok(result.backup !== null && result.backup.endsWith('.replaced.json'));
    assert.equal(fs.readFileSync(result.backup, 'utf8'), before);
  });

  test('a dry run writes nothing and says what it would do', async () => {
    const r = room();
    const before = snapshot(r.dir);
    const o = options(r, { dry: true });
    const result = await placeLayout(o);
    assert.equal(result.ok, true);
    assert.deepEqual([result.created.length, result.added], [2, 4]);
    assert.deepEqual(snapshot(r.dir), before);
    assert.ok(o.lines.some((l) => l.startsWith('будет создан: «Официант»')));
  });

  test('refuses while a server holds the campaign; a dry run only warns', async () => {
    const r = room();
    const lock = await takeLock(r.dir, { scene: 'example', port: 3100 }, { pid: 1111, alive: () => true });
    try {
      const before = snapshot(r.dir);
      const probe = { pid: 2222, alive: (pid: number) => pid === 1111 };
      const o = options(r, { probe });
      const refused = await placeLayout(o);
      assert.equal(refused.ok, false);
      assert.match(o.lines.join('\n'), /запущенный сервер \(процесс 1111, порт 3100, сцена «example»\)/);
      assert.deepEqual(snapshot(r.dir), before);
      const dry = options(r, { probe, dry: true });
      assert.equal((await placeLayout(dry)).ok, true);
      assert.ok(dry.lines.some((l) => l.startsWith('предупреждение: кампанию держит запущенный сервер')));
    } finally {
      lock.release();
    }
  });

  test('uv needs the map of the scene, a table that does not read is never replaced, a bad picture costs its character', async () => {
    const noMap = room({ map: false });
    const o = options(noMap);
    assert.equal((await placeLayout(o)).ok, false);
    assert.match(o.lines.join('\n'), /нет map\.json/);
    assert.equal(fs.existsSync(noMap.tableFile), false);

    const broken = room();
    fs.mkdirSync(path.dirname(broken.tableFile), { recursive: true });
    fs.writeFileSync(broken.tableFile, '{ "v": 1, "scene": ');
    const b = options(broken);
    assert.equal((await placeLayout(b)).ok, false);
    assert.match(b.lines.join('\n'), /не читается/);
    assert.equal(fs.readFileSync(broken.tableFile, 'utf8'), '{ "v": 1, "scene": ');

    const picture = room();
    fs.writeFileSync(path.join(picture.sceneDir, 'tokens', 'lot01.png'), 'not a picture');
    const p = options(picture);
    const result = await placeLayout(p);
    assert.equal(result.ok, false);
    assert.deepEqual(result.failed, ['lot-01']);
    assert.equal(result.added, 3, 'the others are placed');
    assert.equal(byLabel(tableOf(picture), 'lot-01', null), undefined);
  });
});

describe('place: what it never does', () => {
  test('a character the layout takes only from the campaign is never made: without its file its figurines are left out', async () => {
    const r = room({ john: false });
    const o = options(r);
    const result = await placeLayout(o);
    assert.equal(result.ok, true, o.lines.join('\n'));
    assert.deepEqual([result.skipped, result.created, result.added], [['john'], ['lot-01', 'waiter'], 3]);
    assert.equal(fs.existsSync(path.join(r.dir, 'characters', 'john.json')), false);
    assert.ok(o.lines.some((l) => l.startsWith('предупреждение: «Джек»')));
  });

  test('the caps of the server are checked before the first write: nothing is written past them', async () => {
    const full = room({ table: { scene: SCENE, tokens: Array.from({ length: 198 }, (_, i) => makeToken(`t${i}`, 'john', { label: `Джек ${i}` })) } });
    const before = snapshot(full.dir);
    const o = options(full);
    assert.equal((await placeLayout(o)).ok, false);
    assert.match(o.lines.join('\n'), /на столе было бы 202 фигурок, а можно не больше 200; ничего не записано/);
    assert.deepEqual(snapshot(full.dir), before, 'not even the characters');

    const crowd = room();
    for (let i = 0; i < 498; i++) fs.writeFileSync(path.join(crowd.dir, 'characters', `npc-${i}.json`), '{}');
    const many = snapshot(crowd.dir);
    const c = options(crowd);
    assert.equal((await placeLayout(c)).ok, false);
    assert.match(c.lines.join('\n'), /персонажей стало бы 501, а сервер читает не больше 500/);
    assert.deepEqual(snapshot(crowd.dir), many);
  });

  test('the run holds the lock of the campaign folder and lets it go', async () => {
    const r = room();
    const lockFile = path.join(r.dir, '.runtime', 'server.lock');
    const seen: string[] = [];
    const o = options(r, { log: (line) => seen.push(`${fs.existsSync(lockFile) ? 'locked' : 'free'} ${line}`) });
    assert.equal((await placeLayout(o)).ok, true);
    assert.ok(seen.some((l) => l.startsWith('locked создан:')), seen.join('\n'));
    assert.equal(fs.existsSync(lockFile), false);
    await placeLayout(options(r, { dry: true }));
    assert.equal(fs.existsSync(lockFile), false);
  });
});

describe('the layout in campaign.mjs', () => {
  const runIn = (lang: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [TOOL, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VTT_LANG: lang } });
    return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
  };
  const run = (...args: string[]) => runIn('ru', ...args);

  test('place from the command line, then check sees the layout and its pictures', async () => {
    const r = room();
    const placed = run('place', SCENE, '--scenes', r.scenes, '--campaign', r.dir);
    assert.equal(placed.code, 0, placed.out + placed.err);
    assert.match(placed.out, /Итого: персонажей создано 2, уже были 1; фишек поставлено 4, не тронуто 0\./);
    assert.equal(tableOf(r).tokens.length, 4);

    const clean = run('check', '--dir', r.dir, '--scenes', r.scenes);
    assert.equal(clean.code, 0, clean.out);
    fs.rmSync(path.join(r.sceneDir, 'tokens', 'lot01.png'));
    const missing = run('check', '--dir', r.dir, '--scenes', r.scenes);
    assert.equal(missing.code, 1);
    assert.match(missing.out, /tokens\.json:\d+:\d+ \/characters\/0\/image \[ref\] tokens\/lot01\.png/);
    const named = run('check', path.join(r.sceneDir, 'tokens.json'));
    // the layout named and the map.json of its scene
    assert.match(named.out, /Проверено файлов: 2\. Ошибок: 1\./);
  });

  test('says where a figurine stands with the numbers of its language', () => {
    const layout = { v: 1, characters: [{ id: 'goblin', name: 'Гоблин', hp: 7 }], tokens: [{ char: 'goblin', at: [5.4, 9.8] }] };
    const dry = (lang: string) => {
      const r = room({ layout, john: false });
      return runIn(lang, 'place', SCENE, '--dry', '--scenes', r.scenes, '--campaign', r.dir).out;
    };
    assert.match(dry('en'), /“Гоблин” at 5\.4, 9\.8 m\r?\n/);
    assert.match(dry('ru'), /«Гоблин» — 5,4; 9,8 м\r?\n/);
  });

  test('refuses while a living server holds the campaign, and wrong arguments are told', () => {
    const r = room();
    fs.mkdirSync(path.join(r.dir, '.runtime'), { recursive: true });
    // this test's own process stands for the server: it lives, and a lock this young is trusted on its pid alone
    fs.writeFileSync(path.join(r.dir, '.runtime', 'server.lock'), JSON.stringify({ pid: process.pid, scene: 'example', at: new Date().toISOString(), token: 'x' }));
    const refused = run('place', SCENE, '--scenes', r.scenes, '--campaign', r.dir);
    assert.equal(refused.code, 1);
    assert.match(refused.out, new RegExp(`запущенный сервер \\(процесс ${process.pid}`));
    assert.equal(fs.existsSync(r.tableFile), false);
    for (const args of [['place'], ['place', 'nope', '--scenes', r.scenes], ['place', SCENE, '--dir', r.dir, '--campaign', r.dir], ['place', SCENE, '--json']]) {
      assert.equal(run(...args).code, 2, args.join(' '));
    }
  });

  test('a layout with no map yet is a warning of check, not an error', async () => {
    const r = room({ map: false });
    const checked = await checkLayout(path.join(r.sceneDir, 'tokens.json'));
    assert.deepEqual(checked.issues.map((i) => [i.path, i.level]), [['/tokens/0/uv', 'warn']]);
  });
});

test('the example of a fresh copy opens with its figurines and drawing; a cleared table and a campaign in use stay as they are', async () => {
  const at = (r: Room) => ({ scene: SCENE, scenesDir: r.scenes, dir: r.dir, hooks: HOOKS, log() {} });
  const fresh = room({ john: false });
  const drawing = { v: 1, scene: SCENE, lines: [] };
  fs.writeFileSync(path.join(fresh.sceneDir, 'sketch.json'), JSON.stringify(drawing));
  assert.equal(await firstLayout(at(fresh)), true);
  assert.equal(tableOf(fresh).tokens.length, 3);
  assert.deepEqual(readJson(path.join(fresh.dir, 'sketches', `${SCENE}.json`)), drawing);
  assert.equal(await firstLayout(at(fresh)), false, 'once');
  const cleared = room({ john: false, table: { scene: SCENE, tokens: [] } });
  assert.equal(await firstLayout(at(cleared)), false);
  assert.deepEqual(tableOf(cleared).tokens, []);
  const used = room();
  const before = snapshot(used.dir);
  assert.equal(await firstLayout(at(used)), false);
  assert.deepEqual(snapshot(used.dir), before);
});

test('the drawing of the example scene reads and lies on its map', () => {
  const read = parseSketchFile(readJson(path.join(ROOT, 'scenes', 'example-2d', 'sketch.json')), 'example-2d');
  assert.ok(read.ok, JSON.stringify(read));
  const file = read.value;
  const lines: SketchLine[] = [];
  for (const line of file.lines) {
    assert.equal(sketchIssue(lines, line), null);
    for (const [x, z] of line.points) assert.ok(x >= 0 && x <= 24 && z >= 0 && z <= 18);
    lines.push(line);
  }
  assert.ok(lines.length > 0);
});
