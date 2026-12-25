import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PERMISSIVE_HOOKS } from '../shared/hooks.ts';
import { migrateCampaign, reportText } from './migrate-campaign.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'migrate-campaign-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let rooms = 0;
function campaign(files: Record<string, unknown>): string {
  const dir = path.join(ROOT, String(++rooms), 'campaign');
  fs.mkdirSync(path.join(dir, 'characters'), { recursive: true });
  for (const [name, value] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, 'characters', name), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
  }
  return dir;
}

const AKIRA = {
  v: 1, id: 'akira', kind: 'pc', unique: true, owner: 'Baz', name: 'Акира', subtitle: '2 ур., разведчик', portrait: null, look: {},
  stats: [14, 14, 14, 11, 10, 16], defense: 12, speed: 40,
  vitals: { hp: 17, hpMax: 17, hpTemp: 0, counters: [{ id: 'ce', name: 'Проклятая энергия', cur: 5, max: 5 }] },
  notes: 'Навыки с владением: Атлетика, Анализ. Без владения: Обман +3.', gmNotes: '', abilities: ['swap-clap'],
};
const KASL = { id: 'kasl', kind: 'npc', name: 'Карл', stats: [0, 0, 0, 0, 0, 0], defense: 0, notes: '' };

test('every character of version 1 is written as version 2 with a backup, and the report shows equal numbers', async () => {
  const dir = campaign({ 'akira.json': AKIRA, 'kasl.json': KASL });
  const before = fs.readFileSync(path.join(dir, 'characters', 'akira.json'));
  const r = await migrateCampaign(dir, PERMISSIVE_HOOKS, { clock: () => Date.UTC(2026, 10, 17, 12, 0, 0) });
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.rows.map((x) => [x.id, x.from, x.written, x.equal]), [['akira', 1, true, true], ['kasl', 1, true, true]]);

  const akira = JSON.parse(fs.readFileSync(path.join(dir, 'characters', 'akira.json'), 'utf8'));
  assert.equal(akira.v, 2);
  assert.deepEqual(akira.stats, AKIRA.stats);
  assert.equal(akira.defense, 12);
  // 12 is 10 + Ловкость: no replacement, Защита is computed
  assert.deepEqual(akira.overrides, {});
  // Карл's 0 is not his calculation (10 + Ловкость −5): it stays, as a replacement
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'characters', 'kasl.json'), 'utf8')).overrides, { defense: 0 });
  assert.equal(akira.records.pages[0].text, AKIRA.notes);
  // the old bytes are kept, named after their version
  const copies = fs.readdirSync(path.join(dir, 'backups', 'characters', 'akira'));
  assert.equal(copies.length, 1);
  assert.match(copies[0], /\.v1\.json$/);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'backups', 'characters', 'akira', copies[0])), before);

  const row = r.rows[0];
  assert.ok(row.numbers.length >= 13);
  assert.ok(row.numbers.every((n) => n.before === n.after));
  assert.ok(row.numbers.some((n) => n.what === 'Защита' && n.before === 12 && n.after === 12));
  assert.ok(row.moved.some((m) => m.includes('Защита 12 считается')));
  assert.ok(r.rows[1].moved.some((m) => m.includes('Защита 0 осталась итоговым числом и стала ручной заменой')));
  assert.ok(row.numbers.some((n) => n.what === 'Проклятая энергия: максимум' && n.after === 5));
  assert.ok(row.moved.some((m) => m.includes('Заметки')));
  assert.ok(row.moved.some((m) => m.includes('уровень 2')));

  const text = reportText(r);
  assert.match(text, /\| Акира \(akira\) \|/);
  assert.match(text, /Все числа равны: да/);

  // a second run finds nothing to do
  const again = await migrateCampaign(dir, PERMISSIVE_HOOKS, {});
  assert.deepEqual(again.rows.map((x) => [x.id, x.from, x.written]), [['akira', 2, false], ['kasl', 2, false]]);
});

test('a dry run writes nothing; a broken file is reported and left alone', async () => {
  const dir = campaign({ 'akira.json': AKIRA, 'broken.json': '{ "kind": "npc", ', 'bad.json': { kind: 'npc', name: 'x', stats: [1] } });
  const r = await migrateCampaign(dir, PERMISSIVE_HOOKS, { dry: true });
  assert.deepEqual(r.rows.map((x) => [x.id, x.written]), [['akira', false]]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'characters', 'akira.json'), 'utf8')).v, 1);
  assert.ok(!fs.existsSync(path.join(dir, 'backups')));
  assert.deepEqual(r.failed.map((f) => path.basename(f.file)).sort(), ['bad.json', 'broken.json']);
});

test('the migration report identifies PE long-rest reset and leaves other counters manual', async () => {
  const dir = campaign({ 'akira.json': { ...AKIRA, vitals: { ...AKIRA.vitals, counters: [
    { id: 'proklyataya-energiya', name: 'Проклятая энергия', cur: 2, max: 5 },
    { id: 'patrony', name: 'Патроны', cur: 7, max: 10 },
  ] } } });
  const r = await migrateCampaign(dir, PERMISSIVE_HOOKS, { dry: true });
  assert.deepEqual(r.failed, []);
  assert.equal(r.rows.length, 1);
  const text = reportText(r);
  assert.match(text, /сброс после длинного отдыха: Проклятая энергия/);
  assert.match(text, /без сброса: 1/);
});

test('the command migrates the folder it is given and prints the report', () => {
  const dir = campaign({ 'akira.json': AKIRA });
  const out = spawnSync(process.execPath, [path.join(REPO, 'tools', 'campaign.mjs'), 'migrate', '--dir', dir], { encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru' } });
  assert.equal(out.status, 0, out.stderr + out.stdout);
  assert.match(out.stdout, /Все числа равны: да/);
  assert.match(out.stdout, /Переписано файлов: 1/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'characters', 'akira.json'), 'utf8')).v, 2);
  const reports = fs.readdirSync(path.join(dir, 'backups')).filter((n) => n.startsWith('migrate-'));
  assert.equal(reports.length, 1);
});

test('fmt leaves a character of version 1 alone and points to migrate', () => {
  const dir = campaign({ 'akira.json': AKIRA });
  const before = fs.readFileSync(path.join(dir, 'characters', 'akira.json'));
  const out = spawnSync(process.execPath, [path.join(REPO, 'tools', 'campaign.mjs'), 'fmt', '--dir', dir], { encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru' } });
  assert.equal(out.status, 0, out.stderr + out.stdout);
  assert.match(out.stdout, /старая версия файла, не переписан \(перенос: node tools\/campaign\.mjs migrate\)/);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'characters', 'akira.json')), before);
});
