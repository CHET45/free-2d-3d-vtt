import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COLOR_KEYS, DEFAULT_COLOR, FIGURE_CATALOG, HUMAN_HEIGHT, MAX_EXTRAS, SLOT_NAMES, baseRadius, colorHexForName, defaultFigure, defaultLook,
  figureKey, isHexColor, lookHeight, normalizeFigure, normalizeLook, randomFigure, stepPart, toggleExtra, validateFigure, validateLook,
} from './figure.ts';
import type { CatalogKey, ColorKey, FigureSlot, FigureSpec, Look, PartId, PartInfo } from './figure.ts';
import type { Issue } from './issue.ts';
import { LIMITS } from './limits.ts';
import { mulberry32 } from './rng.ts';
import { HOOKS } from './schema.ts';

const IMAGE = '3fa9c1d2e4b5a6978812.webp';
const MODEL = '0123456789abcdef0123.glb';
const STANDEE: Look = { kind: 'standee', color: DEFAULT_COLOR, scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };

const SLOTS: FigureSlot[] = ['build', 'head', 'face', 'hair', 'headwear', 'facewear', 'top', 'bottom', 'back', 'held', 'offhand'];
const FIGURE_KEYS = [...SLOTS, 'extras', 'colors'];
const COLOR_ORDER: ColorKey[] = ['skin', 'hair', 'top', 'bottom', 'accent'];
const CATALOG_KEYS: CatalogKey[] = ['build', 'head', 'face', 'hair', 'headwear', 'facewear', 'top', 'bottom', 'back', 'held', 'extra'];

const entries = (key: CatalogKey): readonly PartInfo[] => FIGURE_CATALOG[key];
const idsOf = (key: CatalogKey): string[] => entries(key).map((p) => p.id);
const listOf = (slot: FigureSlot): CatalogKey => (slot === 'offhand' ? 'held' : slot);
const creatureIds = (key: CatalogKey): string[] => entries(key).filter((p) => p.creature).map((p) => p.id);

function check(raw: unknown, path = '/look'): { look: Look | null; errors: Issue[]; warnings: Issue[] } {
  const out: Issue[] = [];
  const look = validateLook(raw, path, out);
  const errors = out.filter((i) => i.level === 'error');
  // the hook contract: a value, or null together with at least one error
  assert.equal(look === null, errors.length > 0, JSON.stringify(raw));
  for (const issue of out) {
    assert.ok(issue.path === path || issue.path.startsWith(path + '/'), issue.path);
    assert.ok(issue.msg.length > 0 && !/[\n\r\u{2028}\u{2029}]/u.test(issue.msg), issue.msg);
  }
  return { look, errors, warnings: out.filter((i) => i.level === 'warn') };
}

/** The one error a broken field must give. */
function refused(raw: unknown): Issue {
  const { errors } = check(raw);
  assert.equal(errors.length, 1, JSON.stringify(raw));
  return errors[0];
}

function checkFigure(raw: unknown, path = '/look/figure'): { spec: FigureSpec | null; errors: Issue[] } {
  const out: Issue[] = [];
  const spec = validateFigure(raw, path, out);
  const errors = out.filter((i) => i.level === 'error');
  assert.equal(spec === null, errors.length > 0, JSON.stringify(raw));
  assert.equal(out.length, errors.length, 'a figure has nothing to warn about');
  for (const issue of out) {
    assert.ok(issue.path === path || issue.path.startsWith(path + '/'), issue.path);
    assert.ok(issue.msg.length > 0 && !/[\n\r\u{2028}\u{2029}]/u.test(issue.msg), issue.msg);
  }
  return { spec, errors };
}

function refusedFigure(raw: unknown): Issue {
  const { errors } = checkFigure(raw);
  assert.equal(errors.length, 1, JSON.stringify(raw));
  return errors[0];
}

/** The input as a file would give it: plain JSON, not a typed value. */
const fromJson = (text: string): unknown => JSON.parse(text);

test('a character without any look is a standee in the accent colour', () => {
  assert.equal(DEFAULT_COLOR, '#c8644a');
  const { look, warnings } = check({});
  assert.deepEqual(look, STANDEE);
  assert.deepEqual(warnings, []);
  assert.deepEqual(Object.keys(look ?? {}), ['kind', 'color', 'scale', 'figure', 'image', 'model', 'standee', 'modelYaw']);
});

test('a full look comes back equal, fresh, in the order of the interface', () => {
  const raw = JSON.parse(`{
    "modelYaw": 90, "standee": { "focus": [0.4, 0.2], "frame": "card" }, "model": "${MODEL}", "image": "${IMAGE}",
    "figure": null, "scale": 1.25, "color": "#3F7D4E", "kind": "model"
  }`);
  const { look, warnings } = check(raw);
  assert.deepEqual(look, {
    kind: 'model', color: '#3f7d4e', scale: 1.25, figure: null, image: IMAGE, model: MODEL,
    standee: { frame: 'card', focus: [0.4, 0.2] }, modelYaw: 90,
  });
  assert.deepEqual(warnings, []);
  assert.deepEqual(Object.keys(look ?? {}), ['kind', 'color', 'scale', 'figure', 'image', 'model', 'standee', 'modelYaw']);
  assert.deepEqual(Object.keys(look?.standee ?? {}), ['frame', 'focus']);
  assert.notEqual(look?.standee?.focus, raw.standee.focus);
});

test('the value itself must be an object', () => {
  for (const raw of [null, undefined, 5, 'standee', [], [{}], true]) {
    const issue = refused(raw);
    assert.equal(issue.code, 'type');
    assert.equal(issue.path, '/look');
  }
});

test('an unknown key is an error that names the allowed keys', () => {
  const issue = refused({ kind: 'standee', colour: '#ffffff' });
  assert.equal(issue.code, 'unknown-key');
  assert.equal(issue.path, '/look/colour');
  for (const key of ['kind', 'color', 'scale', 'figure', 'image', 'model', 'standee', 'modelYaw']) assert.ok(issue.hint?.includes(key), key);

  const inner = refused({ standee: { frame: 'card', crop: 1 } });
  assert.equal(inner.code, 'unknown-key');
  assert.equal(inner.path, '/look/standee/crop');
});

test('issue paths are JSON pointers under the path that was given', () => {
  const out: Issue[] = [];
  assert.equal(validateLook({ scale: 99, 'odd/key~': 1 }, '/chars/3/look', out), null);
  assert.deepEqual(out.map((i) => i.path).sort(), ['/chars/3/look/odd~1key~0', '/chars/3/look/scale']);
  const root: Issue[] = [];
  assert.equal(validateLook({ kind: 'doll' }, '', root), null);
  assert.equal(root[0].path, '/kind');
  const deep: Issue[] = [];
  assert.equal(validateLook({ figure: { 'a/b': 1, hair: 'x' } }, '/chars/0/look', deep), null);
  assert.deepEqual(deep.map((i) => i.path), ['/chars/0/look/figure/a~1b', '/chars/0/look/figure/hair']);
});

test('kind is one of four', () => {
  for (const kind of ['figure', 'standee', 'model', 'rig']) assert.equal(check({ kind, model: kind === 'model' ? MODEL : null, rig: kind === 'rig' ? 'curse' : null }).look?.kind, kind);
  for (const kind of ['doll', 'Standee', '', null, 1]) {
    const issue = refused({ kind });
    assert.equal(issue.code, 'format');
    assert.equal(issue.path, '/look/kind');
    assert.equal(issue.hint, 'figure, standee, model, rig');
  }
});

test('color is #rrggbb and is stored in lower case', () => {
  assert.equal(check({ color: '#AbCdEf' }).look?.color, '#abcdef');
  for (const color of ['red', '#fff', 'c8644a', '#c8644a80', null, 0xc8644a]) {
    const issue = refused({ color });
    assert.equal(issue.code, 'format');
    assert.equal(issue.path, '/look/color');
  }
});

test('scale lies within the limits and is kept to two decimals', () => {
  assert.equal(check({ scale: LIMITS.scale[0] }).look?.scale, 0.2);
  assert.equal(check({ scale: LIMITS.scale[1] }).look?.scale, 6);
  assert.equal(check({ scale: 1.23456 }).look?.scale, 1.23);
  for (const scale of [0.19, 6.01, 0, -1, NaN, Infinity, '1', null]) {
    const issue = refused({ scale });
    assert.equal(issue.code, 'range');
    assert.equal(issue.path, '/look/scale');
    assert.equal(issue.msg, 'масштаб от 0,2 до 6');
  }
});

test('image and model are asset ids of the right kind, or null', () => {
  assert.equal(check({ image: IMAGE }).look?.image, IMAGE);
  assert.equal(check({ model: MODEL }).look?.model, MODEL);
  assert.equal(check({ image: null, model: null }).look?.image, null);
  for (const image of ['portrait.png', MODEL, '', 5, 'x'.repeat(60) + '.png']) {
    const issue = refused({ image });
    assert.equal(issue.code, 'format');
    assert.equal(issue.path, '/look/image');
  }
  for (const model of ['hero.glb', IMAGE, {}, 1]) {
    const issue = refused({ model });
    assert.equal(issue.code, 'format');
    assert.equal(issue.path, '/look/model');
  }
});

test('standee framing fills its own defaults', () => {
  assert.deepEqual(check({ standee: {} }).look?.standee, { frame: 'auto', focus: [0.5, 0.25] });
  assert.deepEqual(check({ standee: { frame: 'cutout' } }).look?.standee, { frame: 'cutout', focus: [0.5, 0.25] });
  assert.deepEqual(check({ standee: { focus: [0, 1] } }).look?.standee, { frame: 'auto', focus: [0, 1] });
  assert.deepEqual(check({ standee: { focus: [0.12345, 0.98765] } }).look?.standee?.focus, [0.123, 0.988]);
  assert.equal(check({ standee: null }).look?.standee, null);
});

test('standee framing refuses another shape, frame or focus', () => {
  for (const standee of [5, 'card', [], true]) {
    const issue = refused({ standee });
    assert.equal(issue.code, 'format');
    assert.equal(issue.path, '/look/standee');
  }
  for (const frame of ['round', '', null, 1]) {
    const issue = refused({ standee: { frame } });
    assert.equal(issue.code, 'format');
    assert.equal(issue.path, '/look/standee/frame');
    assert.equal(issue.hint, 'auto, card, cutout');
  }
  for (const focus of [0.5, [0.5], [0.5, 0.5, 0.5], ['a', 0.5], [0.5, null], null, {}]) {
    const issue = refused({ standee: { focus } });
    assert.equal(issue.code, 'format');
    assert.equal(issue.path, '/look/standee/focus');
  }
  for (const focus of [[-0.01, 0.5], [0.5, 1.01], [2, 2]]) {
    const issue = refused({ standee: { focus } });
    assert.equal(issue.code, 'range');
    assert.equal(issue.path, '/look/standee/focus');
  }
});

test('modelYaw is a quarter turn', () => {
  for (const modelYaw of [0, 90, 180, 270]) assert.equal(check({ modelYaw }).look?.modelYaw, modelYaw);
  // a file may say -0; what is stored and printed is a plain zero
  assert.ok(Object.is(check({ modelYaw: -0 }).look?.modelYaw, 0));
  assert.ok(Object.is(normalizeLook({ modelYaw: -0 }).modelYaw, 0));
  for (const modelYaw of [45, 360, -90, 1.5, '90', null]) {
    const issue = refused({ modelYaw });
    assert.equal(issue.code, 'range');
    assert.equal(issue.path, '/look/modelYaw');
    assert.equal(issue.hint, '0, 90, 180, 270');
  }
});

test('kind model without a model is valid and warned about', () => {
  const { look, warnings } = check({ kind: 'model' });
  assert.equal(look?.kind, 'model');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].path, '/look/model');
  assert.equal(check({ kind: 'model', model: MODEL }).warnings.length, 0);
});

test('every broken field is reported, not only the first', () => {
  const { look, errors } = check({
    kind: 'doll', color: 'red', scale: 100, figure: { hair: 'spikey' }, image: 'x', model: 'y', standee: { frame: 'z' }, modelYaw: 1, extra: 0,
  });
  assert.equal(look, null);
  assert.deepEqual(
    errors.map((i) => i.path).sort(),
    ['/look/color', '/look/extra', '/look/figure/hair', '/look/image', '/look/kind', '/look/model', '/look/modelYaw', '/look/scale', '/look/standee/frame'],
  );
});

// ── The catalogue ────────────────────────────────────────────────────────────

const FIRST_PASS: Record<CatalogKey, string[]> = {
  build: ['medium', 'slim', 'athletic', 'heavy', 'petite', 'hulking'],
  head: ['round', 'oval', 'angular'],
  face: ['dots', 'calm', 'wide', 'none', 'one'],
  hair: ['short', 'none', 'spiky', 'bob', 'long', 'ponytail', 'bun'],
  headwear: ['none', 'cap', 'hood', 'horns'],
  facewear: ['none', 'glasses', 'blindfold', 'mask'],
  top: ['tshirt', 'uniform', 'jacket', 'coat', 'robe', 'armor'],
  bottom: ['trousers', 'wide', 'shorts', 'skirt'],
  back: ['none', 'cape', 'backpack'],
  held: ['none', 'sword', 'katana', 'spear', 'staff', 'shield', 'orb'],
  extra: ['scarf', 'tail'],
};

test('the catalogue holds the 51 parts of the first pass, each slot in the order of the design', () => {
  assert.deepEqual(Object.keys(FIGURE_CATALOG), CATALOG_KEYS);
  for (const key of CATALOG_KEYS) assert.deepEqual(idsOf(key), FIRST_PASS[key], key);
  assert.equal(CATALOG_KEYS.reduce((n, key) => n + idsOf(key).length, 0), 51);
  for (const key of CATALOG_KEYS) {
    for (const part of entries(key)) {
      assert.match(part.id, /^[a-z][a-z-]*$/, part.id);
      assert.match(part.name, /^[А-ЯЁ][а-яё ]+$/u, `${key}/${part.id}: «${part.name}»`);
      assert.deepEqual(Object.keys(part).sort(), part.creature ? ['creature', 'id', 'name'] : ['id', 'name']);
    }
    assert.equal(new Set(idsOf(key)).size, idsOf(key).length, `${key}: ids are unique`);
  }
  const creatures = CATALOG_KEYS.flatMap((key) => creatureIds(key).map((id) => `${key}/${id}`));
  assert.deepEqual(creatures, ['build/hulking', 'face/none', 'face/one', 'headwear/horns', 'extra/tail']);
  assert.equal(entries('hair')[2].name, 'Шипы');
  assert.equal(entries('held')[0].name, 'Пусто');
});

test('the catalogue cannot be changed in place', () => {
  assert.ok(Object.isFrozen(FIGURE_CATALOG));
  assert.ok(Object.isFrozen(FIGURE_CATALOG.hair));
  assert.ok(Object.isFrozen(FIGURE_CATALOG.hair[0]));
  assert.ok(Object.isFrozen(SLOT_NAMES));
  assert.ok(Object.isFrozen(COLOR_KEYS) && Object.isFrozen(COLOR_KEYS[0]) && Object.isFrozen(COLOR_KEYS[0].swatches));
});

test('slot names label every slot and the extras, in the order the editor shows them', () => {
  assert.equal(MAX_EXTRAS, 3);
  assert.deepEqual(Object.keys(SLOT_NAMES), [...SLOTS, 'extras']);
  assert.equal(SLOT_NAMES.hair, 'Причёска');
  assert.equal(SLOT_NAMES.held, 'В правой руке');
  assert.equal(SLOT_NAMES.offhand, 'В левой руке');
  assert.equal(SLOT_NAMES.extras, 'Дополнительно');
  for (const name of Object.values(SLOT_NAMES)) assert.match(name, /^[А-ЯЁ][а-яё ]+$/u);
});

test('five colour keys with their swatches; the defaults of a figure are among them', () => {
  assert.deepEqual(COLOR_KEYS.map((c) => c.id), COLOR_ORDER);
  assert.deepEqual(COLOR_KEYS.map((c) => c.name), ['Кожа', 'Волосы', 'Верх', 'Низ', 'Акцент']);
  assert.deepEqual(COLOR_KEYS.map((c) => c.swatches.length), [12, 12, 12, 12, 12]);
  for (const c of COLOR_KEYS) for (const s of c.swatches) assert.match(s, /^#[0-9a-f]{6}$/);
  assert.deepEqual(COLOR_KEYS[0].swatches.slice(0, 6), ['#f6d7c3', '#eec1a2', '#d9a37e', '#b97c56', '#8d5a3b', '#5c3a26']);
  const colors = defaultFigure().colors;
  for (const key of ['skin', 'hair', 'bottom', 'accent'] as const) {
    assert.ok(COLOR_KEYS.find((c) => c.id === key)?.swatches.includes(colors[key]), key);
  }
});

// ── Figures ─────────────────────────────────────────────────────────────────

test('the default figure: the first part of every slot, no extras, the colour of the look on top', () => {
  const spec = defaultFigure('#3F7D4E');
  assert.deepEqual(spec, {
    build: 'medium', head: 'round', face: 'dots', hair: 'short', headwear: 'none', facewear: 'none', top: 'tshirt', bottom: 'trousers',
    back: 'none', held: 'none', offhand: 'none', extras: [],
    colors: { skin: '#eec1a2', hair: '#3b2a20', top: '#3f7d4e', bottom: '#39404d', accent: '#e7e3da' },
  });
  assert.deepEqual(Object.keys(spec), FIGURE_KEYS);
  assert.deepEqual(Object.keys(spec.colors), COLOR_ORDER);
  assert.equal(defaultFigure().colors.top, DEFAULT_COLOR);
  assert.equal(defaultFigure('red').colors.top, DEFAULT_COLOR);
  assert.notEqual(defaultFigure().extras, defaultFigure().extras);
  assert.notEqual(defaultFigure().colors, defaultFigure().colors);
});

test('{} is the default figure; a partial figure takes the defaults of what it leaves out, in the order of the interface', () => {
  assert.deepEqual(checkFigure({}).spec, defaultFigure());
  const { spec } = checkFigure(fromJson('{"colors":{"top":"#3F7D4E"},"extras":["tail"],"offhand":"shield","hair":"long","build":"slim"}'));
  assert.deepEqual(spec, {
    ...defaultFigure(), build: 'slim', hair: 'long', offhand: 'shield', extras: ['tail'], colors: { ...defaultFigure().colors, top: '#3f7d4e' },
  });
  assert.deepEqual(Object.keys(spec ?? {}), FIGURE_KEYS);
  assert.deepEqual(Object.keys(spec?.colors ?? {}), COLOR_ORDER);
});

test('a whole figure comes back equal and fresh: no array or object of the input is shared', () => {
  const raw = fromJson(JSON.stringify(randomFigure('fresh', 'creature'))) as { extras: unknown[]; colors: object };
  const { spec } = checkFigure(raw);
  assert.deepEqual(spec, raw);
  assert.notEqual(spec?.extras, raw.extras);
  assert.notEqual(spec?.colors, raw.colors);
});

test('an unknown part id is a reference error with the nearest id as hint', () => {
  const issue = refusedFigure({ hair: 'spikey' });
  assert.deepEqual([issue.path, issue.code, issue.msg, issue.hint], ['/look/figure/hair', 'ref', 'неизвестная причёска "spikey"', 'возможно, "spiky"']);
  assert.equal(refusedFigure({ top: 'Coat' }).hint, 'возможно, "coat"');
  assert.equal(refusedFigure({ build: 'atletic' }).hint, 'возможно, "athletic"');
  const left = refusedFigure({ offhand: 'swrod' });
  assert.deepEqual([left.path, left.code, left.msg, left.hint], ['/look/figure/offhand', 'ref', 'неизвестный предмет в левой руке "swrod"', 'возможно, "sword"']);
  // parts of the full design that are not in the first pass are unknown here
  for (const [slot, id] of [['hair', 'mohawk'], ['top', 'hoodie'], ['held', 'bow'], ['face', 'maw']] as const) {
    const unknown = refusedFigure({ [slot]: id });
    assert.equal(unknown.code, 'ref');
    assert.ok(idsOf(listOf(slot)).some((known) => unknown.hint === `возможно, "${known}"`), unknown.hint ?? 'no hint');
  }
  // every slot names what it holds
  for (const slot of SLOTS) {
    const named = refusedFigure({ [slot]: 'zzz' });
    assert.equal(named.path, `/look/figure/${slot}`);
    assert.match(named.msg, /^неизвестн(ая|ый|ое) .+ "zzz"$/u, named.msg);
  }
});

test('the id in a message stays on one line and short', () => {
  const issue = refusedFigure({ hair: 'spi\nkey\u{2028}' + 'x'.repeat(200) });
  assert.ok(issue.msg.length < 100, issue.msg);
  assert.ok(issue.msg.startsWith('неизвестная причёска "spi\\nkey'), issue.msg);
});

test('a part id must be a string', () => {
  for (const v of [5, null, true, ['long'], {}]) {
    const issue = refusedFigure({ hair: v });
    assert.equal(issue.code, 'type');
    assert.equal(issue.path, '/look/figure/hair');
    assert.equal(issue.hint, FIRST_PASS.hair.join(', '));
  }
});

test('extras are known, unique and at most three; the order is kept', () => {
  assert.deepEqual(checkFigure({ extras: [] }).spec?.extras, []);
  assert.deepEqual(checkFigure({ extras: ['tail', 'scarf'] }).spec?.extras, ['tail', 'scarf']);

  const unknown = refusedFigure({ extras: ['scraf'] });
  assert.deepEqual([unknown.path, unknown.code, unknown.msg, unknown.hint], ['/look/figure/extras/0', 'ref', 'неизвестное дополнение "scraf"', 'возможно, "scarf"']);
  const twice = refusedFigure({ extras: ['scarf', 'scarf'] });
  assert.deepEqual([twice.path, twice.code], ['/look/figure/extras/1', 'invariant']);
  const word = refusedFigure({ extras: 'scarf' });
  assert.deepEqual([word.path, word.code], ['/look/figure/extras', 'type']);
  const number = refusedFigure({ extras: ['scarf', 5] });
  assert.deepEqual([number.path, number.code], ['/look/figure/extras/1', 'type']);

  const { errors } = checkFigure({ extras: ['scarf', 'tail', 'scarf', 'tail'] });
  assert.deepEqual(errors.map((i) => [i.path, i.code]), [
    ['/look/figure/extras/2', 'invariant'], ['/look/figure/extras/3', 'invariant'], ['/look/figure/extras', 'count'],
  ]);
  assert.equal(errors[2].msg, 'не больше 3 дополнений, а здесь 4');
});

test('colours are #rrggbb, stored in lower case; a colour left out takes the default', () => {
  assert.deepEqual(checkFigure({ colors: { skin: '#AABBCC' } }).spec?.colors, { ...defaultFigure().colors, skin: '#aabbcc' });
  assert.deepEqual(checkFigure({ colors: {} }).spec?.colors, defaultFigure().colors);
  for (const color of ['red', '#fff', 5, null]) {
    const issue = refusedFigure({ colors: { hair: color } });
    assert.deepEqual([issue.path, issue.code, issue.msg], ['/look/figure/colors/hair', 'format', 'цвет вида #rrggbb']);
  }
  const eyes = refusedFigure({ colors: { eyes: '#000000' } });
  assert.deepEqual([eyes.path, eyes.code, eyes.hint], ['/look/figure/colors/eyes', 'unknown-key', 'skin, hair, top, bottom, accent']);
  for (const colors of ['#000000', [], 5, null]) {
    const issue = refusedFigure({ colors });
    assert.deepEqual([issue.path, issue.code], ['/look/figure/colors', 'type']);
  }
});

test('an unknown key of a figure is an error that names the allowed keys', () => {
  const issue = refusedFigure({ build: 'slim', height: 2 });
  assert.deepEqual([issue.path, issue.code], ['/look/figure/height', 'unknown-key']);
  assert.equal(issue.hint, FIGURE_KEYS.join(', '));
  assert.equal(refusedFigure({ 'a/b~': 1 }).path, '/look/figure/a~1b~0');
});

test('the figure itself must be an object', () => {
  for (const raw of [null, undefined, 5, 'medium', [], [{}], true]) {
    const issue = refusedFigure(raw);
    assert.deepEqual([issue.path, issue.code, issue.msg], ['/look/figure', 'type', 'ожидался объект с частями фигуры или null']);
  }
  for (const figure of [5, 'medium', [], [{}], true]) {
    const issue = refused({ figure });
    assert.deepEqual([issue.path, issue.code], ['/look/figure', 'type']);
  }
});

test('every broken field of a figure is reported, in the order of the interface', () => {
  const { spec, errors } = checkFigure({ extra: 1, hair: 'x', build: 7, extras: ['q'], colors: { top: 'red' } });
  assert.equal(spec, null);
  assert.deepEqual(errors.map((i) => i.path), [
    '/look/figure/extra', '/look/figure/build', '/look/figure/hair', '/look/figure/extras/0', '/look/figure/colors/top',
  ]);
});

test('the look hook checks the figure: a character file with an unknown part is refused with the nearest id as hint', () => {
  const raw = fromJson('{"kind":"figure","color":"#3f7d4e","figure":{"hair":"spikey","top":"coat"}}');
  const out: Issue[] = [];
  assert.equal(HOOKS.look(raw, '/look', out), null);
  assert.deepEqual(out.map((i) => [i.path, i.code, i.msg, i.hint]), [['/look/figure/hair', 'ref', 'неизвестная причёска "spikey"', 'возможно, "spiky"']]);

  const good = fromJson('{"kind":"figure","figure":{"hair":"spiky","top":"coat"}}');
  const look = HOOKS.look(good, '/look', []);
  assert.deepEqual(look?.figure, { ...defaultFigure(), hair: 'spiky', top: 'coat' });
  assert.deepEqual(check({ kind: 'figure', figure: null }).look, { ...STANDEE, kind: 'figure' });
});

test('normalizeFigure never fails: unknown ids become defaults, extras are cleaned, colours fall back, unknown keys go', () => {
  for (const raw of [null, undefined, 5, 'x', [], true, {}]) assert.deepEqual(normalizeFigure(raw), defaultFigure());
  const raw = fromJson(`{
    "build": "atletic", "hair": "long", "offhand": "orb", "held": 5, "extras": ["tail", "nope", "tail", 7, "scarf"],
    "colors": { "skin": "#AABBCC", "hair": "brown", "eyes": "#000000" }, "height": 2
  }`);
  assert.deepEqual(normalizeFigure(raw), {
    ...defaultFigure(), hair: 'long', offhand: 'orb', extras: ['tail', 'scarf'], colors: { ...defaultFigure().colors, skin: '#aabbcc' },
  });
  assert.deepEqual(normalizeFigure({ extras: 'scarf', colors: 'red' }), defaultFigure());
  assert.deepEqual(Object.keys(normalizeFigure(raw)), FIGURE_KEYS);
});

test('normalizeFigure keeps a valid figure as it is, as a copy', () => {
  const spec = randomFigure('copy', 'creature');
  const normal = normalizeFigure(spec);
  assert.deepEqual(normal, spec);
  assert.notEqual(normal.extras, spec.extras);
  assert.notEqual(normal.colors, spec.colors);
});

// ── Random figures ───────────────────────────────────────────────────────────

const SEEDS = Array.from({ length: 1000 }, (_, i) => `seed-${i}`);
const share = (specs: FigureSpec[], test: (s: FigureSpec) => boolean) => specs.filter(test).length / specs.length;

test('randomFigure is deterministic and person by default', () => {
  assert.deepEqual(randomFigure('Аня'), randomFigure('Аня'));
  assert.deepEqual(randomFigure('Аня'), randomFigure('Аня', 'person'));
  assert.notEqual(randomFigure('Аня'), randomFigure('Аня'));
  const distinct = new Set(SEEDS.slice(0, 200).map((s) => figureKey(randomFigure(s))));
  assert.ok(distinct.size > 190, `${distinct.size} distinct figures of 200`);
});

test('1000 random persons: valid, without a creature part, with natural skin', () => {
  const people = SEEDS.map((s) => randomFigure(s, 'person'));
  const natural = COLOR_KEYS[0].swatches.slice(0, 6);
  for (const spec of people) {
    assert.deepEqual(checkFigure(spec).spec, spec);
    assert.ok(!creatureIds('build').includes(spec.build), spec.build);
    assert.ok(!creatureIds('face').includes(spec.face), spec.face);
    assert.ok(!creatureIds('headwear').includes(spec.headwear), spec.headwear);
    assert.deepEqual(spec.extras.filter((e) => creatureIds('extra').includes(e)), []);
    assert.ok(natural.includes(spec.colors.skin), spec.colors.skin);
  }
  for (const slot of ['build', 'face', 'hair', 'top', 'bottom'] as const) {
    const seen = new Set(people.map((s) => s[slot]));
    const allowed = idsOf(slot).filter((id) => !creatureIds(slot).includes(id));
    assert.deepEqual([...seen].sort(), allowed.sort(), `every ${slot} a person may have turns up`);
  }
});

test('1000 random creatures: valid, creature parts preferred, unnatural skin', () => {
  const creatures = SEEDS.map((s) => randomFigure(s, 'creature'));
  const unnatural = COLOR_KEYS[0].swatches.slice(6);
  for (const spec of creatures) {
    assert.deepEqual(checkFigure(spec).spec, spec);
    assert.ok(unnatural.includes(spec.colors.skin), spec.colors.skin);
  }
  // weight 3 for a creature part: faces 3 + 3 of 9, builds 3 of 8
  const faces = share(creatures, (s) => creatureIds('face').includes(s.face));
  assert.ok(faces > 0.58 && faces < 0.75, `creature faces: ${faces}`);
  const builds = share(creatures, (s) => s.build === 'hulking');
  assert.ok(builds > 0.3 && builds < 0.45, `hulking builds: ${builds}`);
  const tails = share(creatures, (s) => s.extras.includes('tail'));
  assert.ok(tails > 0.38 && tails < 0.52, `tails: ${tails}`);
});

test('random figures leave headwear, facewear, back and hands empty as often as the design says', () => {
  const people = SEEDS.map((s) => randomFigure(s));
  const none = (slot: FigureSlot) => share(people, (s) => s[slot] === 'none');
  const near = (slot: FigureSlot, expected: number) => {
    const actual = none(slot);
    assert.ok(Math.abs(actual - expected) < 0.05, `${slot}: ${actual} instead of about ${expected}`);
  };
  near('headwear', 0.7);
  near('facewear', 0.75);
  near('back', 0.65);
  near('held', 0.55);
  assert.ok(none('offhand') >= 0.85 && none('offhand') < 0.92, `offhand: ${none('offhand')}`);
  for (const spec of people) if (spec.held === 'spear' || spec.held === 'staff') assert.equal(spec.offhand, 'none');
  const scarves = share(people, (s) => s.extras.includes('scarf'));
  assert.ok(Math.abs(scarves - 0.15) < 0.04, `scarves: ${scarves}`);
});

// ── Editing a figure ─────────────────────────────────────────────────────────

test('stepPart steps through every slot both ways and wraps', () => {
  const start = randomFigure('steps');
  for (const slot of SLOTS) {
    const ids = idsOf(listOf(slot));
    let spec = start;
    const seen: string[] = [];
    for (let i = 0; i < ids.length; i++) {
      spec = stepPart(spec, slot, 1);
      seen.push(spec[slot]);
    }
    assert.equal(spec[slot], start[slot], `${slot}: around once`);
    assert.deepEqual([...seen].sort(), [...ids].sort(), `${slot}: every option once`);
    assert.deepEqual({ ...spec, [slot]: start[slot] }, start, `${slot}: nothing else changes`);
  }
  const first = defaultFigure();
  assert.equal(stepPart(first, 'hair', -1).hair, 'bun');
  assert.equal(stepPart(first, 'hair', 1).hair, 'none');
  assert.equal(stepPart(first, 'offhand', -1).offhand, 'orb');
  assert.equal(first.hair, 'short', 'the spec it was given stays as it was');
  assert.notEqual(stepPart(first, 'hair', 1).extras, first.extras);
});

test('toggleExtra adds and removes; adding beyond the cap drops the oldest', () => {
  const plain = defaultFigure();
  const scarf = toggleExtra(plain, 'scarf');
  assert.deepEqual(scarf.extras, ['scarf']);
  assert.deepEqual(plain.extras, [], 'the spec it was given stays as it was');
  assert.deepEqual(toggleExtra(scarf, 'tail').extras, ['scarf', 'tail']);
  assert.deepEqual(toggleExtra(toggleExtra(scarf, 'tail'), 'scarf').extras, ['tail']);
  assert.deepEqual(toggleExtra(scarf, 'scarf'), plain);
  // the first pass has two extras; extras of later passes fill the cap here
  const full = { ...plain, extras: ['scarf', 'belt', 'wings'] as string[] as PartId<'extra'>[] };
  assert.deepEqual(toggleExtra(full, 'tail').extras, ['belt', 'wings', 'tail']);
  assert.equal(toggleExtra(full, 'tail').extras.length, MAX_EXTRAS);
});

test('figureKey ignores the order of keys and extras and changes with every part and colour', () => {
  const spec = randomFigure('key', 'creature');
  const reversed = Object.fromEntries(Object.entries(spec).reverse()) as unknown as FigureSpec;
  reversed.colors = Object.fromEntries(Object.entries(spec.colors).reverse()) as FigureSpec['colors'];
  assert.equal(figureKey(reversed), figureKey(spec));
  const both = { ...defaultFigure(), extras: ['tail', 'scarf'] as PartId<'extra'>[] };
  assert.equal(figureKey(both), figureKey({ ...both, extras: ['scarf', 'tail'] }));

  const keys = new Set([figureKey(spec)]);
  for (const slot of SLOTS) keys.add(figureKey(stepPart(spec, slot, 1)));
  keys.add(figureKey(toggleExtra(spec, 'scarf')));
  for (const key of COLOR_ORDER) keys.add(figureKey({ ...spec, colors: { ...spec.colors, [key]: '#010203' } }));
  assert.equal(keys.size, 1 + SLOTS.length + 1 + COLOR_ORDER.length);
});

// ── normalizeLook ────────────────────────────────────────────────────────────

test('normalizeLook never fails: it clamps and falls back', () => {
  assert.deepEqual(normalizeLook({}), STANDEE);
  for (const raw of [null, undefined, 5, 'x', [], true]) assert.deepEqual(normalizeLook(raw), STANDEE);
  assert.deepEqual(normalizeLook({ kind: 'doll', color: 'red', scale: 100, image: 'x', model: IMAGE, standee: 5, modelYaw: 45, extra: 1 }), { ...STANDEE, scale: 6 });
  assert.equal(normalizeLook({ scale: 0 }).scale, 0.2);
  assert.equal(normalizeLook({ scale: -5 }).scale, 0.2);
  assert.equal(normalizeLook({ scale: NaN }).scale, 1);
  assert.equal(normalizeLook({ scale: '2' }).scale, 1);
  assert.equal(normalizeLook({ scale: 1.23456 }).scale, 1.23);
  assert.equal(normalizeLook({ color: '#AABBCC' }).color, '#aabbcc');
  assert.deepEqual(normalizeLook({ standee: { frame: 'oval', focus: [2, -1] } }).standee, { frame: 'auto', focus: [1, 0] });
  assert.deepEqual(normalizeLook({ standee: { focus: 'top' } }).standee, { frame: 'auto', focus: [0.5, 0.25] });
  assert.deepEqual(normalizeLook({ kind: 'model', model: MODEL, image: IMAGE, modelYaw: 270 }), { ...STANDEE, kind: 'model', model: MODEL, image: IMAGE, modelYaw: 270 });
});

test('normalizeLook uses the fallback colour only when the look has none of its own', () => {
  assert.equal(normalizeLook({}, '#112233').color, '#112233');
  assert.equal(normalizeLook(null, '#AABBCC').color, '#aabbcc');
  assert.equal(normalizeLook({ color: 'red' }, '#112233').color, '#112233');
  assert.equal(normalizeLook({ color: '#445566' }, '#112233').color, '#445566');
  assert.equal(normalizeLook({}, 'not a colour').color, DEFAULT_COLOR);
});

test('normalizeLook turns a figure object into a figure of the catalogue and drops anything else', () => {
  const raw = fromJson('{"kind":"figure","figure":{"build":"slim","hair":"spikey","extras":["scarf","scarf"]}}') as { figure: object };
  const look = normalizeLook(raw);
  assert.deepEqual(look.figure, { ...defaultFigure(), build: 'slim', extras: ['scarf'] });
  assert.notEqual(look.figure, raw.figure);
  assert.deepEqual(normalizeLook({ figure: {} }).figure, defaultFigure());
  assert.equal(normalizeLook({ figure: 'slim' }).figure, null);
  assert.equal(normalizeLook({ figure: [1] }).figure, null);
});

test('a valid look passes through normalizeLook unchanged', () => {
  const raw = { kind: 'model', color: '#3f7d4e', scale: 1.25, figure: null, image: IMAGE, model: MODEL, standee: { frame: 'card', focus: [0.4, 0.2] }, modelYaw: 180 };
  const { look } = check(raw);
  assert.deepEqual(normalizeLook(look), look);
  const figure = check({ kind: 'figure', figure: randomFigure('pass') }).look;
  assert.deepEqual(normalizeLook(figure), figure);
});

const pick = <T>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length)];

/** Any JSON-like value, with the words of a look and of a figure among its leaves and keys. */
function fuzzValue(rnd: () => number, depth: number): unknown {
  const leaves = [
    null, true, 0, 1, -1, 0.5, 90, 270, 6, 1e9, NaN, '', 'figure', 'standee', 'model', 'auto', 'card', '#c8644a', '#FFF', IMAGE, MODEL,
    'x'.repeat(70), '\u{0}', undefined, 'long', 'spikey', 'scarf', 'tail', 'none', 'slim',
  ];
  const roll = rnd();
  if (depth > 2 || roll < 0.45) return pick(rnd, leaves);
  if (roll < 0.6) return Array.from({ length: Math.floor(rnd() * 4) }, () => fuzzValue(rnd, depth + 1));
  const keys = [
    'kind', 'color', 'scale', 'figure', 'image', 'model', 'standee', 'modelYaw', 'frame', 'focus', 'extra',
    'build', 'hair', 'held', 'offhand', 'extras', 'colors', 'skin', 'top',
  ];
  return Object.fromEntries(Array.from({ length: Math.floor(rnd() * 7) }, () => [pick(rnd, keys), fuzzValue(rnd, depth + 1)]));
}

const GOOD: Record<string, readonly unknown[]> = {
  kind: ['figure', 'standee', 'model'],
  color: ['#c8644a', '#FFFFFF', '#000000'],
  scale: [0.2, 1, 1.234, 6],
  figure: [
    null, null, {}, { build: 'medium' }, { hair: 'spiky', extras: ['scarf'] }, { colors: { top: '#FFFFFF' } }, { offhand: 'shield', extras: [] },
  ],
  image: [null, IMAGE],
  model: [null, MODEL],
  standee: [null, {}, { frame: 'card' }, { focus: [0, 1] }, { frame: 'cutout', focus: [0.5, 0.25] }],
  modelYaw: [0, 90, 180, 270],
};

/** A look with most keys right and a few wrong, so both sides of every rule are met. */
function fuzzLook(rnd: () => number): unknown {
  const raw: Record<string, unknown> = {};
  for (const key of Object.keys(GOOD)) {
    const roll = rnd();
    if (roll < 0.35) continue;
    raw[key] = roll < 0.92 ? pick(rnd, GOOD[key]) : fuzzValue(rnd, 1);
  }
  if (rnd() < 0.05) raw.extra = 1;
  return raw;
}

test('500 fuzzed values: validateLook keeps its contract, normalizeLook is idempotent, both results validate', () => {
  const rnd = mulberry32(2026);
  let valid = 0;
  let refusedLooks = 0;
  for (let i = 0; i < 500; i++) {
    const raw = i % 2 ? fuzzValue(rnd, 0) : fuzzLook(rnd);
    const { look } = check(raw);
    if (look) {
      valid++;
      assert.deepEqual(check(look).look, look);
    } else {
      refusedLooks++;
    }
    const normal = normalizeLook(raw);
    assert.deepEqual(normalizeLook(normal), normal);
    assert.deepEqual(check(normal).look, normal);
  }
  assert.ok(valid >= 100 && refusedLooks >= 100, `${valid} valid and ${refusedLooks} refused of 500`);
});

test('500 fuzzed figures: validateFigure keeps its contract, normalizeFigure is idempotent and validates', () => {
  const rnd = mulberry32(51);
  for (let i = 0; i < 500; i++) {
    const raw = i % 3 ? fuzzValue(rnd, 0) : { ...(fuzzValue(rnd, 1) as object), hair: pick(rnd, ['long', 'spikey', 5]) };
    const { spec } = checkFigure(raw);
    if (spec) assert.deepEqual(checkFigure(spec).spec, spec);
    const normal = normalizeFigure(raw);
    assert.deepEqual(normalizeFigure(normal), normal);
    assert.deepEqual(checkFigure(normal).spec, normal);
  }
});

// ── New looks, sizes, colours ────────────────────────────────────────────────

test('defaultLook: a standee for an NPC, a random figure for a new player character', () => {
  assert.deepEqual(defaultLook(), STANDEE);
  assert.deepEqual(defaultLook('npc'), STANDEE);
  assert.deepEqual(defaultLook('npc', 'seed-1', '#3F7D4E'), { ...STANDEE, color: '#3f7d4e' });
  assert.deepEqual(defaultLook('npc', undefined, 'no colour'), STANDEE);
  assert.notEqual(defaultLook(), defaultLook());

  const pc = defaultLook('pc', 'seed-1', '#3F7D4E');
  assert.deepEqual(pc, { ...STANDEE, kind: 'figure', color: '#3f7d4e', figure: randomFigure('seed-1') });
  assert.deepEqual(defaultLook('pc', 'seed-1', '#3f7d4e'), pc);
  assert.notDeepEqual(defaultLook('pc', 'seed-2', '#3f7d4e').figure, pc.figure);
  // without a seed the colour seeds the figure; without a colour, the accent does
  assert.deepEqual(defaultLook('pc', undefined, '#112233').figure, randomFigure('#112233'));
  assert.deepEqual(defaultLook('pc'), { ...STANDEE, kind: 'figure', figure: randomFigure(DEFAULT_COLOR) });
  assert.deepEqual(check(pc).look, pc);
  assert.notEqual(defaultLook('pc', 's').figure, defaultLook('pc', 's').figure);
});

test('height and base radius follow the scale', () => {
  assert.equal(HUMAN_HEIGHT, 1.7);
  const at = (scale: number): Look => ({ ...STANDEE, scale });
  assert.equal(lookHeight(at(1)), 1.7);
  assert.equal(lookHeight(at(2)), 3.4);
  assert.ok(Math.abs(lookHeight(at(0.2)) - 0.34) < 1e-12);
  assert.equal(baseRadius(at(1)), 0.3);
  assert.equal(baseRadius(at(2)), 0.6);
  assert.equal(baseRadius(at(0.2)), 0.2);
  assert.equal(baseRadius(at(0.5)), 0.2);
  assert.ok(Math.abs(baseRadius(at(6)) - 1.8) < 1e-12);
  assert.ok(Math.abs(baseRadius(at(5)) - 1.5) < 1e-12);
  assert.equal(baseRadius(at(10)), 1.8);
});

test('isHexColor and colorHexForName agree on what a colour is', () => {
  assert.ok(isHexColor('#c8644a'));
  assert.ok(isHexColor('#C8644A'));
  for (const v of ['c8644a', '#c8644', '#c8644aa', 'red', '', null, 0xc8644a]) assert.equal(isHexColor(v), false);
  for (const name of ['', 'Катя', 'Алёна', 'gm', 'x'.repeat(200)]) assert.match(colorHexForName(name), /^#[0-9a-f]{6}$/);
  assert.equal(colorHexForName('Катя'), colorHexForName('Катя'));
  assert.notEqual(colorHexForName('Катя'), colorHexForName('Маша'));
});
