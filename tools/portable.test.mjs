// tools/portable.mjs import, run as the GM runs it, against a scratch campaign.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { ROOT } from './config.mjs';
import { defaultSettings } from '../shared/model.ts';
import { makePortable, packPortable } from '../shared/portable.ts';
import { makeAbility, makeChar, removeScratch, scratch, writeCampaign } from '../server/testkit.ts';

after(removeScratch);

const importing = (file, campaign) =>
  spawnSync(process.execPath, [path.join(ROOT, 'tools', 'portable.mjs'), 'import', file, '--campaign', campaign, '--apply'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru' } });

test('a new ability whose id a broken file of the campaign holds is refused, and the broken file stays as it was', () => {
  const root = scratch('portable-cli');
  const campaign = path.join(root, 'campaign');
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' });
  writeCampaign(campaign, { settings: defaultSettings(), chars: [rin] });
  // JSON the ability reader refuses: the campaign skips it, and it is still the GM's file
  const broken = '{ "id": "spark", "name": 5 }';
  fs.mkdirSync(path.join(campaign, 'abilities'), { recursive: true });
  fs.writeFileSync(path.join(campaign, 'abilities', 'spark.json'), broken);
  const file = path.join(root, 'rin.character.zip');
  fs.writeFileSync(file, packPortable(makePortable({ ...rin, abilities: ['spark'] }, [makeAbility('spark')], [])));
  const r = importing(file, campaign);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /abilities\/spark\.json/);
  assert.equal(fs.readFileSync(path.join(campaign, 'abilities', 'spark.json'), 'utf8'), broken);
  assert.doesNotMatch(fs.readFileSync(path.join(campaign, 'characters', 'rin.json'), 'utf8'), /"spark"/);
});

test('without such a file the new ability and the sheet are written, the old sheet kept in backups', () => {
  const root = scratch('portable-cli');
  const campaign = path.join(root, 'campaign');
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' });
  writeCampaign(campaign, { settings: defaultSettings(), chars: [rin] });
  const file = path.join(root, 'rin.character.zip');
  fs.writeFileSync(file, packPortable(makePortable({ ...rin, abilities: ['spark'] }, [makeAbility('spark')], [])));
  const r = importing(file, campaign);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(path.join(campaign, 'abilities', 'spark.json')));
  assert.match(fs.readFileSync(path.join(campaign, 'characters', 'rin.json'), 'utf8'), /"spark"/);
  assert.equal(fs.readdirSync(path.join(campaign, 'backups', 'characters', 'rin')).length, 1);
});

test('accept-thing replaces the accepted thing with its draft, keeps the GM\'s DC and the old file in backups', () => {
  const root = scratch('portable-cli');
  const campaign = path.join(root, 'campaign');
  writeCampaign(campaign, { settings: defaultSettings(), chars: [] });
  const knife = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', 'campaign', 'library', 'made-knife.json'), 'utf8'));
  for (const sub of ['library', 'library-drafts', 'assets']) fs.mkdirSync(path.join(campaign, sub), { recursive: true });
  fs.writeFileSync(path.join(campaign, 'assets', knife.body.shape.asset), 'glb');
  fs.writeFileSync(path.join(campaign, 'library', 'made-knife.json'), JSON.stringify({ ...knife, dc: 12 }));
  fs.writeFileSync(path.join(campaign, 'library-drafts', 'made-knife.json'), JSON.stringify({ ...knife, name: 'Нож мясника' }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'portable.mjs'), 'accept-thing', 'made-knife', '--campaign', campaign, '--apply'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const now = JSON.parse(fs.readFileSync(path.join(campaign, 'library', 'made-knife.json'), 'utf8'));
  assert.equal(now.name, 'Нож мясника');
  assert.equal(now.dc, 12);
  assert.equal(fs.existsSync(path.join(campaign, 'library-drafts', 'made-knife.json')), false);
  const kept = fs.readdirSync(path.join(campaign, 'backups'), { recursive: true }).map(String);
  assert.ok(kept.some((f) => /library/.test(f) && /made-knife/.test(f)), kept.join(', '));
});

test('in English the report of an import and of a thing has no Russian of its own', () => {
  const root = scratch('portable-cli');
  const campaign = path.join(root, 'campaign');
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Ann', name: 'Rin' });
  writeCampaign(campaign, { settings: { ...defaultSettings(), lang: 'en' }, chars: [rin] });
  const file = path.join(root, 'rin.character.zip');
  fs.writeFileSync(file, packPortable(makePortable({ ...rin, name: 'Reen', level: 4, abilities: ['spark'] }, [makeAbility('spark', { name: 'Spark' })], [])));
  // the language of the campaign is above that of the computer
  const run = (...args) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'portable.mjs'), ...args, '--campaign', campaign], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru' } });
    assert.doesNotMatch(r.stdout + r.stderr, /[А-Яа-яЁё]/);
    return r.stdout + r.stderr;
  };
  assert.match(run('import', file), /The character “Reen” \(rin\), player Ann\nThe sheet:\n[\s\S]*Abilities:\n {2}spark: a new ability\n[\s\S]*repeat the command with --apply/);
  assert.match(run('things'), /There are no drafts of things\./);
  assert.match(run('export', 'rin', '--out', path.join(root, 'out')), /Rin: player Ann, abilities 0, pictures and models 0, things 0/);
  assert.ok(fs.readdirSync(path.join(root, 'out')).some((f) => f.endsWith('.md') && /^[A-Z-]+\.md$/.test(f)));
});
