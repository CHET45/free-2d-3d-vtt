// The references people and their AIs write files by (docs/abilities.md, docs/objects.md and the English twins) hold to the
// program: every field of a file has a row in the table and every row is a field, the limits and the defaults a row names
// are those of the check, and every example passes it. A fragment is completed to a whole file first.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseLibraryFile } from '../shared/objects/library.ts';
import { HOOKS } from '../shared/schema.ts';
import { FX_LIMITS } from '../shared/fx/limits.ts';
import { SIZES } from '../shared/fx/validate.ts';
import { SOUNDS } from '../shared/fx/vocab.ts';
import { LIMITS } from '../shared/limits.ts';
import { abilityPaths, parseAbilityFile } from '../shared/validate/ability.ts';
import { libraryFields } from '../shared/validate/objects.ts';
import { ROOT } from './paths.mjs';

const read = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const ABILITIES = ['docs/abilities.md', 'docs/en/abilities.md'];
const OBJECTS = ['docs/objects.md', 'docs/en/objects-format.md'];

// ── The tables ──────────────────────────────────────────────────────────────

/** A place of a guide: how it begins, in both languages, and what a failure calls it. */
const place = (starts, name) => ({ starts, name });
/** The guide from that place on. */
function after(file, { starts, name }) {
  const text = read(file);
  const from = text.search(starts);
  assert.ok(from >= 0, `${file}: ${name} is not found. It was looked for by ${starts}: put the heading back, or change it in tools/reference.test.mjs too`);
  return text.slice(from);
}
/** The rows of the first table after `heading`: the cells, the names in backticks of the first one apart. */
function table(file, heading) {
  const lines = after(file, heading).split('\n');
  const start = lines.findIndex((l) => /^\|---/.test(l));
  assert.ok(start >= 0, `${file}: there is no table after ${heading.name}`);
  const rows = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('|')) break;
    const cells = line.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim());
    rows.push({ names: [...cells[0].matchAll(/`([^`]+)`/g)].map((m) => m[1]), cells, limits: cells.at(-2), missing: cells.at(-1), line });
  }
  return rows;
}
const FIELDS = place(/^### (Все поля файла|All fields of the file)/m, 'the section «### Все поля файла…» (“### All fields of the file…”)');
const LIBRARY = place(/^## 3\. /m, 'section 3, the file of an item');
const LEAVES = place(/^\| (Поле \| Что \| По умолчанию|Field \| What \| By default|Field \| What \| Default|Field \| What \| If left out) \|$/m, 'the table of `leaves`, «| Поле | Что | По умолчанию |»');

/** The numbers of a limit: «от −99 999 до 999 999», “from … to …”, «0–10 000», “0.1–99”. */
function rangeOf(limits) {
  const num = '−?\\d{1,3}(?:[  ,]\\d{3})+|−?\\d+(?:[.,]\\d+)?';
  const m = new RegExp(`(?:от|from) (${num}) (?:до|to) (${num})`).exec(limits) ?? new RegExp(`(${num})–(${num})`).exec(limits);
  const value = (s) => Number(s.replace('−', '-').replace(/[  ,](?=\d{3}(?:\D|$))/g, '').replace(',', '.'));
  return m && [value(m[1]), value(m[2])];
}

const TARGET = ['target.kind', 'target.relocate', 'target.objects', 'target.area.shape',
  ...Object.entries(SIZES).flatMap(([shape, sizes]) => Object.keys(sizes).map((k) => `target.area.${shape}.${k}`))];

for (const file of ABILITIES) {
  test(`${file}: the table has every field of an ability file and no other`, () => {
    const rows = table(file, FIELDS).flatMap((r) => r.names);
    assert.equal(new Set(rows).size, rows.length, 'a field has two rows');
    const parents = new Set([...rows, ...TARGET].flatMap((p) => p.split('.').map((_, i, all) => all.slice(0, i).join('.'))));
    // `leaves` has a table of its own in the reference of the objects; `kind` of `does` stands in the path
    const real = [...abilityPaths(), ...TARGET].filter((p) => !p.startsWith('leaves.') && !/^does\.\w+\.kind$/.test(p) && (rows.includes(p) || !parents.has(p)));
    assert.deepEqual(real.filter((p) => !rows.includes(p) && !['does', 'target'].includes(p)), [], `${file}: fields the program reads and the table has no row for`);
    assert.deepEqual(rows.filter((p) => !real.includes(p)), [], `${file}: rows of the table the program has no field for`);
  });
}

for (const file of OBJECTS) {
  test(`${file}: the tables have every field of a library file and of \`leaves\``, () => {
    assert.deepEqual(table(file, LIBRARY).flatMap((r) => r.names).sort(), libraryFields().sort(), `${file}: the fields of the table in ${LIBRARY.name} are not those the program reads (expected)`);
    const leaves = abilityPaths().filter((p) => p.startsWith('leaves.')).map((p) => p.slice(7));
    assert.deepEqual(table(file, LEAVES).flatMap((r) => r.names).sort(), leaves.sort(), `${file}: the fields of ${LEAVES.name} are not those the program reads (expected)`);
  });
}

// ── The limits and the defaults ─────────────────────────────────────────────

const FX = () => ({ blocks: [{ type: 'burst', on: 'caster', sfx: 'pop' }] });
const LOOK = { body: 'flat', pattern: 'plain', fill: 0.4, edge: 0.7, motion: 'still' };
const RULES = {
  swap: {}, charge: {}, extend: { of: 'barrier' }, end: { of: 'barrier' }, state: { state: 'smash' }, summon: { char: 'wolf' }, dismiss: { char: 'wolf' }, take: {},
  make: { from: { list: 'pocket' }, pay: { counter: 'charges' } },
};
const AREAS = { circle: 'point', rect: 'point', cone: 'direction', line: 'direction' };

/** A sound ability that has the field `path`, and the object the field lies in. */
function abilityWith(path) {
  const a = { name: 'Проба', description: 'Проба.', range: 30, target: { kind: 'token' }, fx: FX() };
  const parts = path.split('.');
  const key = parts.pop();
  if (parts[0] === 'remarks') a.remarks = [{ at: 1, text: 'Проба' }];
  if (parts[0] === 'icon') a.icon = { glyph: 'A', color: '#4aa3ff' };
  if (parts[0] === 'leaves') a.leaves = { look: LOOK };
  if (parts[0] === 'roll') a.roll = { damage: '1d6', save: { stat: 1 } };
  if (parts[0] === 'choice') a.choice = { kind: 'energy', counter: 'charges', min: 0, max: 20 };
  if (parts[0] === 'does') a.does = { kind: parts[1], ...structuredClone(RULES[parts[1]]) };
  if (parts[0] === 'target' && parts[1] === 'area') {
    const shape = parts[2];
    a.target = { kind: AREAS[shape], area: { shape, ...Object.fromEntries(Object.entries(SIZES[shape]).map(([k, [lo]]) => [k, lo])) } };
    if (a.target.kind === 'direction') a.range = null;
    return { a, holder: a.target.area, key };
  }
  let holder = a;
  for (const p of parts) {
    if (parts[0] === 'does' && p === parts[1]) continue;
    holder = Array.isArray(holder[p]) ? holder[p][0] : holder[p];
  }
  return { a, holder, key };
}
/** What the check says of a file, errors and warnings. */
const issues = (r) => [...(r.ok ? [] : r.issues), ...(r.warnings ?? [])];
const errors = (r) => issues(r).filter((i) => i.level === 'error').map((i) => `${i.path} ${i.msg}`);

/** The words of a limit that are lengths of a text, not numbers of a field. */
const LENGTH = /\d (знак|символ|character)/;
/** A limit of an amount of things, of a list, or in words alone. */
const COUNT = /штук|разных|different|up to 200$/;

/** Asks the check about both ends of a limit and just past them; false: the limit is in words, or of something that is no plain value. */
function holds(path, limits, probe) {
  const range = rangeOf(limits);
  const most = range ?? (LENGTH.test(limits) ? [0, Number(/(?:до|up to) (\d{1,3}(?:[  ,]\d{3})+|\d+)/.exec(limits)?.[1].replace(/\D/g, ''))] : null);
  if (most === null || COUNT.test(limits) || /формула|formula|имя состояния|name of a state|id |латин|Latin|байт|bytes/.test(limits)) return false;
  const [lo, hi] = most;
  const values = LENGTH.test(limits)
    ? { good: ['я'.repeat(Math.max(lo, 1)), 'я'.repeat(hi)], bad: ['я'.repeat(hi + 1), ...(lo > 0 ? [''] : [])] }
    : { good: [lo, hi], bad: [lo - 1, hi + 1] };
  for (const v of values.good) assert.deepEqual(probe(v), [], `${path}: ${String(v).slice(0, 20)} is inside «${limits}»`);
  for (const v of values.bad) assert.notDeepEqual(probe(v), [], `${path}: ${String(v).slice(0, 20)} is outside «${limits}»`);
  return true;
}

for (const file of ABILITIES) {
  test(`${file}: the limits of the table are those of the check`, () => {
    let probed = 0;
    for (const { names: [path], limits } of table(file, FIELDS)) {
      if (['v', 'id', 'remarks', 'remarks.block', 'icon.svg', 'leaves', 'fx'].includes(path)) continue;
      const done = holds(path, limits, (v) => {
        const { a, holder, key } = abilityWith(path);
        holder[key] = v;
        return errors(parseAbilityFile(a, 'proba', HOOKS));
      });
      if (done) probed++;
    }
    assert.ok(probed > 30, `only ${probed} limits were read`);
  });

  test(`${file}: what the table calls required is, and the defaults of the card are those of the check`, () => {
    for (const { names: [path], missing } of table(file, FIELDS)) {
      if (['v', 'id', 'fx', 'remarks'].includes(path)) continue;
      if (path === 'target.kind' || path === 'target.area.shape') continue;
      const { a, holder, key } = abilityWith(path);
      delete holder[key];
      const r = parseAbilityFile(a, 'proba', HOOKS);
      const required = /^(обязательно|required)$/.test(missing);
      assert.ok(required || !/^(обязат|requir)/i.test(missing), `${file}: ${path}: the last cell says «${missing}», the test reads «обязательно» (“required”) alone`);
      assert.equal(errors(r).length > 0, required, `${path}: «${missing}», the check says ${errors(r).join('; ') || 'nothing'}`);
      const value = /^`([^`]+)`$/.exec(missing)?.[1];
      if (!required && value !== undefined && ['status', 'icon.glyph', 'icon.color', 'source', 'range', 'remarks.done'].includes(path)) {
        const got = path.split('.').reduce((o, p) => (Array.isArray(o[p]) ? o[p][0] : o[p]), r.value);
        assert.equal(String(got), value, path);
      }
    }
  });
}

for (const file of OBJECTS) {
  test(`${file}: the limits of the tables are those of the check`, () => {
    const box = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#6a4a2a' }] } };
    let probed = 0;
    for (const { names: [key], limits } of table(file, LIBRARY)) {
      if (['v', 'id', 'lists', 'cost', 'by', 'body', 'aura', 'mech', 'traits'].includes(key)) continue;
      if (holds(key, limits, (v) => errors(parseLibraryFile({ name: 'Проба', body: box, [key]: v }, 'proba')))) probed++;
    }
    for (const { names: [key], cells } of table(file, LEAVES)) {
      const done = key !== 'color' && holds(`leaves.${key}`, cells[1], (v) => {
        const { a, holder } = abilityWith(`leaves.${key}`);
        holder[key] = v;
        return errors(parseAbilityFile(a, 'proba', HOOKS));
      });
      if (done) probed++;
    }
    assert.ok(probed >= 11, `only ${probed} limits were read`);
  });
}

test('the sounds the guide names are all there are', () => {
  for (const file of ABILITIES) {
    const text = after(file, place(/\*\*(?:Звуки|Sounds)\.\*\*/, 'the paragraph «**Звуки.**» (“**Sounds.**”)')).split('\n\n')[0];
    assert.ok(text.includes(';'), `${file}: there is no «;» after the list of sounds: the test reads the words up to it`);
    const named = text.slice(0, text.indexOf(';'));
    assert.deepEqual([...named.matchAll(/`([a-z]+)`/g)].map((m) => m[1]).filter((w) => w !== 'sfx'), [...SOUNDS], `${file}: the sounds before the first «;» of the paragraph are not those of shared/fx/vocab.ts`);
  }
});

// ── The examples ────────────────────────────────────────────────────────────

/** The members and the objects of a fragment, comma by comma at its top: `"palette": { … }, { "type": … }`. */
function pieces(text) {
  const out = [];
  let depth = 0; let quoted = false; let from = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') depth--;
    else if ((c === ',' || c === undefined) && depth === 0) { if (text.slice(from, i).trim()) out.push(text.slice(from, i).trim()); from = i + 1; }
  }
  return out;
}
/** `{ "member": value }` of a piece, or the object it is; a name in angle brackets becomes one that reads. */
function parsed(piece) {
  const s = piece.replace(/"<[^">=]*>"/g, '"barrier"').replace(/\{ … \}/g, '{}');
  return JSON.parse(s.startsWith('{') ? s : `{${s}}`);
}

const LASTS = ['until', 'defense', 'count', 'stages', 'turns'];
const ROLL = ['attack', 'hit', 'damage', 'plus', 'grows', 'heals', 'doubles', 'near', 'save'];
const MAKE = ['from', 'pay', 'check', 'owner'];
/** Members quoted for a word of theirs in a sentence, which stand in no one place. */
const WORDS = ['radius', 'kind', 'shape', 'mode', 'to', 'id', 'at', 'clear', 'done', 'reply'];

/** Puts a piece of an example where it goes in an ability; false: none of an ability's. */
function put(a, piece) {
  const p = parsed(piece);
  const key = Object.keys(p)[0];
  if (piece.startsWith('{')) {
    if (typeof p.type === 'string') a.fx.blocks.push(p);
    else if (p.kind === 'energy') a.choice = p;
    else if (Object.hasOwn(RULES, p.kind)) a.does = p;
    else if ('list' in p || 'stash' in p) a.does = { kind: 'make', from: p };
    else if ('shape' in p) a.target = { kind: AREAS[p.shape], area: p };
    else if ('stat' in p) a.roll = { damage: '1d6', save: p };
    else return false;
  } else if (key === 'relocate') {
    a.target = { kind: 'point', relocate: 'caster' };
    a.fx.blocks.push({ type: 'dash' });
  } else if (key === 'palette') a.fx.palette = p.palette;
  else if (LASTS.includes(key)) a.fx.blocks.push({ type: 'code', effect: 'contour', lasts: p });
  else if (ROLL.includes(key)) a.roll = { ...(['plus', 'grows', 'heals', 'doubles'].includes(key) ? { damage: '1d6' } : {}), ...p };
  else if (MAKE.includes(key)) a.does = { kind: 'make', from: { list: 'pocket' }, ...p };
  else if (key === 'fx' && Object.keys(p.fx).length === 0) return true;
  else if (abilityPaths().includes(key)) Object.assign(a, p);
  else return false;
  return true;
}

/** What an example has wrong; a piece of a file may lack the sound of the whole or the block that refers to its id. */
function wrongAbility(list) {
  const a = { name: 'Проба', description: 'Проба.', fx: { blocks: [] } };
  for (const piece of list) if (!put(a, piece)) return null;
  const words = JSON.stringify(a.fx);
  a.target ??= /"area/.test(words) ? { kind: 'point', area: { shape: 'circle', radius: 20 } } : { kind: 'token' };
  a.range ??= ['self', 'direction'].includes(a.target.kind) ? null : 30;
  if (a.fx.blocks.length === 0) a.fx = FX();
  return issues(parseAbilityFile(a, 'proba', HOOKS))
    .filter((i) => !(i.level === 'warn' && /nothing refers to|no sound/.test(i.msg)))
    .map((i) => `${i.path} ${i.msg}`);
}
/** The same of a library file. */
function wrongItem(list) {
  const item = { name: 'Проба', body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#6a4a2a' }] } } };
  for (const piece of list) {
    const p = parsed(piece);
    if (piece.startsWith('{') && 'tone' in p) item.traits = { light: p };
    else if (piece.startsWith('{') && 'body' in p) Object.assign(item, p);
    else if (libraryFields().includes(Object.keys(p)[0]) && !piece.startsWith('{')) Object.assign(item, p);
    else return null;
  }
  return issues(parseLibraryFile(item, item.id ?? 'proba')).map((i) => `${i.path} ${i.msg}`);
}

function fine(file, example, wrong) {
  assert.ok(wrong !== null, `${file}: the test does not know what this example is a piece of:\n${example}`);
  assert.equal(wrong.length, 0, `${file}: the check refuses an example:\n${example}\n${wrong.join('\n')}`);
}

/** The examples of a guide: its blocks of JSON, and what in the text is written as JSON. */
function examples(file) {
  const text = read(file);
  const blocks = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
  const inline = [...text.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/\s+/g, ' ')).filter((s) => /^(\{ ")|^"\w+": /.test(s) && s.includes(':'));
  return { blocks, inline };
}

for (const file of ABILITIES) {
  test(`${file}: every example passes the check`, () => {
    const { blocks, inline } = examples(file);
    assert.ok(blocks.length >= 6 && inline.length >= 30, `${blocks.length} blocks, ${inline.length} in the text`);
    for (const e of blocks) fine(file, e, wrongAbility(pieces(e)));
    for (const e of inline) {
      if (WORDS.includes(/^"(\w+)"/.exec(e)?.[1])) continue;
      fine(file, e, wrongAbility(pieces(e)));
    }
  });
}

for (const file of OBJECTS) {
  test(`${file}: every example passes the check`, () => {
    const { blocks, inline } = examples(file);
    assert.ok(blocks.length >= 5, `${blocks.length} blocks`);
    for (const e of blocks) fine(file, e, /"target"/.test(e) ? wrongAbility(pieces(e)) : wrongItem(pieces(e)));
    let read = 0;
    for (const e of inline) {
      // the shape of a value without its values, a member of a state or of the file of the table's own records
      if (/…|"max", |^"(shown|kind|sight|cage|set|v)"/.test(e)) continue;
      const wrong = /^"does"/.test(e) ? wrongAbility(pieces(e)) : wrongItem(pieces(e));
      fine(file, e, wrong);
      read++;
    }
    assert.ok(read >= 6, `${read} examples in the text`);
  });
}

test('the caps at the end of the guides are those of the program', () => {
  /** The numbers of a table, row by row, in the order they stand. */
  const numbers = (file, heading) => {
    const rows = after(file, heading).split('\n').filter((l) => l.startsWith('|')).slice(2);
    const last = rows.findIndex((l) => /^\| (Код|Code) \|/.test(l));
    assert.ok(last >= 0, `${file}: the table of the codes, «| Код |» (“| Code |”), is not found after ${heading.name}`);
    return rows.slice(0, last).map((l) => [...l.split('|').at(-2).matchAll(/\d{1,3}(?:[  ,]\d{3})+|\d+(?:[.,]\d+)?/g)].map(([n]) => Number(n.replace(/[  ,](?=\d{3}(?!\d))/g, '').replace(',', '.'))));
  };
  const said = (file) => `${file}: the numbers in the last cells of the limits, row by row, are not those of the program (expected). A number put there for another reason, in brackets too, counts: say it in words or in the first cell`;
  const L = LIMITS;
  for (const file of OBJECTS) {
    assert.deepEqual(numbers(file, place(/^## 8\. /m, 'section 8, the limits')), [
      [L.library], [L.fileBytes.library], [L.objName, L.objNote], [...L.hpMax, ...L.tough], [L.shapeBytes], [L.shapeParts],
      [L.outlinePoints, L.tubePoints], [L.shapeSize], [...L.zoneSize, ...L.zoneHeight], [...L.zoneRounds], [31], [L.objects, L.zones], [L.zonesCast, L.zonesPerCaster],
    ], said(file));
  }
  const X = FX_LIMITS;
  for (const file of ABILITIES) {
    assert.deepEqual(numbers(file, place(/^## 9\. /m, 'section 9, the limits')), [
      [L.fileBytes.abilities], [L.fxBytes], [1, X.blocks, X.repeat, X.palette], [X.instances, X.duration, X.peakDraws, X.peakParticles],
      [X.peakLights, X.peakVoices], [X.flashesPerSecond, X.impactSeconds, X.shakeSeconds], [X.codeBlocks, X.codeParamsBytes], [L.castTargets, L.castLeadMs, L.liveCasts],
    ], said(file));
  }
});
