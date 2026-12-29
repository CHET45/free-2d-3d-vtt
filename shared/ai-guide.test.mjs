// The guide for the players' AI: it names the file's parts and limits, lists every block of the catalogue with its
// parameters, and carries no phrase of the GM panels.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GM_WORDS } from '../tools/build.mjs';
import { readFileSync } from 'node:fs';
import { AI_GUIDE_NAME, WORKSHOP_URL, aiGuide, guideFile } from './ai-guide.ts';
import { BLOCKS } from './fx/catalog.ts';
import { CODE_FX } from './fx/code-catalog.ts';
import { KINDS } from './objects/traits/jjk/construct.ts';
import { readPortableThings, THINGS_MAX } from './portable-things.ts';
import { PORTABLE_LIMITS, sizeText } from './portable-assets.ts';
import { HOOKS } from './schema.ts';
import { abilityPaths, parseAbilityFile } from './validate/ability.ts';
import { SHEET_FILE } from './validate/character.ts';
import { ABILITY_FIELDS, CHAR_FIELDS } from './view.ts';

const text = aiGuide();

test('the guide has a file name and starts with its title', () => {
  assert.equal(AI_GUIDE_NAME, 'ИНСТРУКЦИЯ-ДЛЯ-ИИ.md');
  assert.match(text, /^# Инструкция для ИИ/);
});

test('it names the parts of the archive, the members of character.json and the limits', () => {
  for (const s of ['character.json', 'media/', '.character.zip', '"format": "jjk-character"', '"version": 2', '"character"', '"abilities"',
    '"media"', '"things"', '"statLabels"', '96 МиБ', '64 МиБ', '8 МиБ', '"at": "shot.hit"']) {
    assert.ok(text.includes(s), `no «${s}»`);
  }
  assert.ok(!text.includes('base64'), 'the archive carries no base64');
});

test('the cap of a model it names is the one the check holds, to the byte', () => {
  assert.ok(text.includes(`одна модель GLB до ${sizeText(PORTABLE_LIMITS.model)}`));
  assert.ok(text.includes(String(PORTABLE_LIMITS.model).replace(/\B(?=(\d{3})+$)/g, '\u00a0') + ' байт'), 'the exact count of bytes');
  assert.ok(!text.includes('32 МиБ'), 'no cap the check does not hold');
});

test('things are GLB models with a measured collision box; no figure of parts', () => {
  for (const s of ['`collide`', 'Вещей из простых фигур']) assert.ok(text.includes(s), `no «${s}»`);
  assert.ok(!text.includes('"kind": "parts"'), 'the old figure form');
});

test('it explains the things of «Созидание»: every kind, the tiers, the fields of the GM', () => {
  for (const kind of KINDS) assert.ok(text.includes(kind), `kind ${kind} missing`);
  for (const s of ['"tier"', '"model"', '"height"', '"yaw"', '"hp"', '"tough"', 'I Простое', 'V Военное', `не больше ${THINGS_MAX}`, '`dc`', '`defects`']) {
    assert.ok(text.includes(s), `no «${s}»`);
  }
});

test('every block of the catalogue and every code effect is in the reference, with its parameters', () => {
  for (const [type, desc] of Object.entries(BLOCKS)) {
    assert.ok(text.includes(`\`${type}\``), `block ${type} missing`);
    for (const key of Object.keys(desc.params)) assert.ok(text.includes(`\`${key}\``), `${type}.${key} missing`);
  }
  for (const id of Object.keys(CODE_FX)) assert.ok(text.includes(`\`${id}\``), `code effect ${id} missing`);
});

test('no phrase of the GM panels', () => {
  for (const w of GM_WORDS) assert.ok(!text.includes(w), `«${w}» in the guide`);
});

test('the guide sends to the address of the workshop, and names none when it is published nowhere', () => {
  if (!WORKSHOP_URL) return assert.ok(text.includes('в мастерской: она примет'));
  assert.match(WORKSHOP_URL, /^https:\/\/\S+\/$/);
  assert.ok(text.includes(`(${WORKSHOP_URL})`));
});

test('the English guide names the same members, limits, kinds, blocks and effects, and has no Russian of its own', () => {
  const { name, text: en } = guideFile('en');
  assert.match(name, /^[A-Z-]+\.md$/);
  for (const s of ['character.json', 'media/', '.character.zip', '"format": "jjk-character"', '"version": 2', '"statLabels"', '"at": "shot.hit"', '"tier"', '`dc`', '`defects`', '`collide`']) assert.ok(en.includes(s), `no “${s}”`);
  for (const mib of ['96 MiB', '64 MiB', '8 MiB']) assert.ok(en.includes(mib), mib);
  for (const kind of KINDS) assert.ok(en.includes(kind), kind);
  for (const [type, desc] of Object.entries(BLOCKS)) for (const s of [type, ...Object.keys(desc.params)]) assert.ok(en.includes(`\`${s}\``), s);
  for (const id of Object.keys(CODE_FX)) assert.ok(en.includes(`\`${id}\``), id);
  // the kinds of a thing are words of the file, written as they are
  const own = KINDS.reduce((s, kind) => s.replaceAll(kind, ''), en);
  assert.deepEqual(own.split('\n').filter((l) => /[А-Яа-яЁё]/.test(l)), []);
});

for (const lang of ['ru', 'en']) {
  // the reference of the blocks has examples and a check of its own (tools/abilities.mjs docs)
  const rules = aiGuide(lang).split(/^# Fx reference/m)[0];

  test(`the ${lang} guide names every field a player's file has: of the sheet, of its lists, of an ability`, () => {
    const code = [...rules.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`]+)`/g)].map((m) => m[1]).join(' ');
    const named = (word) => new RegExp(`(?<![\\w-])${word}(?![\\w-])`).test(code);
    const sheet = Object.keys(CHAR_FIELDS).filter((k) => CHAR_FIELDS[k] !== 'gm');
    assert.deepEqual(sheet.filter((k) => !named(k) && !rules.includes(`character.${k}`)), []);
    for (const [list, shape] of Object.entries(SHEET_FILE.shapes)) {
      // the acquaintances and the diary are left as they are: the guide only says what they are
      if (list === 'people' || list === 'diary') continue;
      assert.deepEqual(Object.keys(shape).filter((k) => !named(k)), [], list);
    }
    assert.deepEqual(Object.keys(ABILITY_FIELDS).filter((k) => !named(k)), []);
    // a rule of an ability by its fields; what the game master alone sets is named whole
    const parts = abilityPaths().filter((p) => /^(roll|choice)\./.test(p)).map((p) => p.split('.').at(-1));
    assert.deepEqual(parts.filter((k) => !named(k)), []);
    for (const kind of new Set(abilityPaths().filter((p) => p.startsWith('does.')).map((p) => p.split('.')[1]))) assert.ok(rules.includes(`"kind": "${kind}"`), `does ${kind}`);
  });

  test(`the examples of the ${lang} guide pass the check`, () => {
    const thing = /```json\n(\{ "id"[\s\S]*?)```/.exec(rules)[1];
    const out = [];
    readPortableThings([JSON.parse(thing)], out);
    assert.deepEqual(out, []);
    let checked = 0;
    for (const [, s] of rules.replace(/```[\s\S]*?```/g, '').matchAll(/`(\{ "[^`]*\})`/g)) {
      if (s.includes('…')) continue;
      const p = JSON.parse(s.replace(/"<[^">]*>"/g, '"barrier"'));
      const a = { name: 'Проба', description: 'Проба.', range: 30, target: { kind: 'token' }, fx: { blocks: [{ type: 'burst', on: 'caster', sfx: 'pop' }] } };
      if ('shape' in p) {
        a.target = { kind: ['cone', 'line'].includes(p.shape) ? 'direction' : 'point', area: p };
        if (a.target.kind === 'direction') a.range = null;
      } else if ('half' in p) a.roll = { damage: '1d6', save: p };
      else if (p.kind === 'energy') a.choice = p;
      else if ('kind' in p) a.does = p;
      else continue;
      const r = parseAbilityFile(a, 'proba', HOOKS);
      assert.deepEqual(r.ok ? r.warnings : r.issues, [], s);
      checked++;
    }
    assert.ok(checked >= 14, `${checked} examples`);
  });
}
