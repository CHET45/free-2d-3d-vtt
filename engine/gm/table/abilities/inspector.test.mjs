// The inspector without a page: which controls a block gets, in which group, what each shows and writes, and how a
// typed number is read.

import assert from 'node:assert/strict';
import { test } from 'node:test';

const {
  anchorWrite, atParts, atWrite, blockRows, fmtNum, paramLabel, parseNum, sliderStep, unitText, valueCaption,
} = await import('./inspector.ts');

const byKey = (rows) => Object.fromEntries(rows.map((r) => [r.key, r]));

test('a projectile gets its parameters, the common keys it takes, and each lands in its group', () => {
  const b = blockRows({ type: 'projectile', id: 'shot', dur: 0.45, to: 'targets.head', sfx: 'whoosh' }, 0);
  assert.equal(b.type, 'projectile');
  assert.equal(b.label, 'Снаряд');
  const rows = byKey(b.rows);
  assert.equal(rows.dur.group, 'time', 'a parameter in seconds belongs to «Время»');
  assert.equal(rows.at.group, 'time');
  assert.equal(rows.repeat.group, 'time');
  assert.equal(rows.every.group, 'time');
  assert.equal(rows.stagger.group, 'time', 'the block fans out over targets, so stagger shows');
  assert.equal(rows.from.group, 'place');
  assert.equal(rows.to.group, 'place');
  for (const k of ['color', 'color2', 'style', 'glow']) assert.equal(rows[k].group, 'look', k);
  assert.equal(rows.shape.group, 'shape');
  assert.equal(rows.sfx.group, 'shape');
  assert.equal(rows.off.group, 'block');
  assert.equal(rows.note.group, 'block');
  assert.equal(rows.dur.label, 'Время полёта');
  assert.equal(rows.dur.value, 0.45);
  assert.equal(rows.dur.set, true);
  assert.equal(rows.size.set, false);
  assert.equal(rows.size.value, undefined);
  assert.equal(rows.dur.path, '/fx/blocks/0/dur');
  assert.ok(!('type' in rows) && !('id' in rows), 'type and id are structure');
});

test('stagger shows only on a block that fans out; repeat only where the block takes it', () => {
  const one = byKey(blockRows({ type: 'projectile' }, 0).rows);
  assert.ok(!('stagger' in one));
  assert.ok('repeat' in one);
  const flash = byKey(blockRows({ type: 'flash' }, 3).rows);
  assert.ok(!('repeat' in flash) && !('every' in flash) && !('stagger' in flash));
});

test('a block without a sound of its own takes no sfx', () => {
  const rows = byKey(blockRows({ type: 'sound', name: 'boom' }, 0).rows);
  assert.ok(!('sfx' in rows));
});

test('a code block offers dur and the common keys as params of the block, its effect parameters as codeParam', () => {
  const b = blockRows({ type: 'code', effect: 'gate-ring', dur: 10, params: { radius: 25 } }, 2);
  assert.equal(b.code, 'gate-ring');
  const rows = byKey(b.rows);
  assert.equal(rows.dur.op, 'param');
  assert.equal(rows.dur.value, 10);
  assert.equal(rows.dur.control.desc.max > rows.dur.control.desc.min, true);
  assert.equal(rows.radius.op, 'codeParam');
  assert.equal(rows.radius.value, 25);
  assert.equal(rows.radius.path, '/fx/blocks/2/params/radius');
  assert.ok(!('repeat' in rows), 'a code block does not repeat');
});

test('an unknown block type has no rows', () => {
  assert.equal(blockRows({ type: 'nope' }, 0), null);
  assert.equal(blockRows(null, 0), null);
});

test('the label of an operation names the parameter as the GM saw it', () => {
  const fx = { palette: { hot: '#ffe08a' }, blocks: [{ type: 'projectile' }, { type: 'code', effect: 'gate-ring' }] };
  assert.equal(paramLabel(fx, { op: 'param', block: 0, type: 'projectile', key: 'dur', value: 1 }), 'блок 1, Снаряд: Время полёта');
  assert.equal(paramLabel(fx, { op: 'param', block: 0, type: 'projectile', key: 'at', value: 1 }), 'блок 1, Снаряд: Начало');
  assert.equal(paramLabel(fx, { op: 'codeParam', block: 1, key: 'radius', value: 1 }), 'блок 2, Кольцо врат: Радиус');
  assert.equal(paramLabel(fx, { op: 'palette', name: 'hot', value: '#000000' }), 'палитра: hot');
  assert.equal(paramLabel({ blocks: [] }, { op: 'param', block: 4, type: 'beam', key: 'width', value: 1 }), 'блок 5, Луч: Толщина');
});

test('numbers are shown with a decimal comma and read with a comma or a point, clamped to the range', () => {
  assert.equal(fmtNum(0.45), '0,45');
  assert.equal(fmtNum(12), '12');
  assert.equal(fmtNum(1 / 3), '0,333');
  const d = { kind: 'num', def: 0.5, min: 0.05, max: 5, unit: 's', int: false, area: false, label: '', doc: '' };
  assert.equal(parseNum('0,7', d), 0.7);
  assert.equal(parseNum(' 1.25 ', d), 1.25);
  assert.equal(parseNum('99', d), 5);
  assert.equal(parseNum('0', d), 0.05);
  assert.equal(parseNum('', d), undefined);
  assert.equal(parseNum('abc', d), undefined);
  assert.equal(parseNum('−2', { ...d, min: -10 }), -2, 'a typographic minus counts');
  assert.equal(parseNum('2,6', { ...d, int: true, max: 10 }), 3, 'a whole-number parameter rounds');
});

test('units read in Russian, and a slider moves in steps that suit the range', () => {
  assert.equal(unitText('ft'), 'фт');
  assert.equal(unitText('s'), 'с');
  assert.equal(unitText('deg'), '°');
  assert.equal(unitText(''), '');
  assert.equal(sliderStep({ kind: 'num', min: 0, max: 5, int: false }), 0.01);
  assert.equal(sliderStep({ kind: 'num', min: 0.05, max: 120, int: false }), 1);
  assert.equal(sliderStep({ kind: 'num', min: -180, max: 180, int: false }), 1);
  assert.equal(sliderStep({ kind: 'num', min: 0, max: 60, int: true }), 1);
});

test('options are shown by their Russian caption, the file keeps the value', () => {
  const rows = byKey(blockRows({ type: 'projectile', sfx: 'whoosh' }, 0).rows);
  assert.equal(valueCaption(rows.style, 'cursed'), 'Проклятая энергия');
  assert.equal(valueCaption(rows.shape, 'bolt'), 'Сгусток');
  assert.equal(valueCaption(rows.ease, 'linear'), 'Равномерно');
  assert.equal(valueCaption(rows.sfx, 'whoosh'), 'Свист');
  assert.equal(valueCaption(rows.to, 'targets'), 'Каждая цель');
});

test('an anchor is written short when its part is the default, and keeps its offset', () => {
  const to = byKey(blockRows({ type: 'projectile' }, 0).rows).to.control.desc;
  assert.equal(anchorWrite(to, 'targets', 'center', [0, 0, 0]), 'targets');
  assert.equal(anchorWrite(to, 'targets', 'head', [0, 0, 0]), 'targets.head');
  assert.deepEqual(anchorWrite(to, 'point', 'feet', [1, 0, 2]), { at: 'point.feet', offset: [1, 0, 2] });
});

test('a start given as a reference keeps its reference and changes its offset', () => {
  assert.deepEqual(atParts(0.5), { ref: null, shift: 0.5 });
  assert.deepEqual(atParts('shot.hit'), { ref: 'shot.hit', shift: 0 });
  assert.deepEqual(atParts('shot.end-0.2'), { ref: 'shot.end', shift: -0.2 });
  assert.equal(atWrite('shot.hit', 0), 'shot.hit');
  assert.equal(atWrite('shot.hit', 0.15), 'shot.hit+0.15');
  assert.equal(atWrite('shot.hit', -0.1), 'shot.hit-0.1');
  assert.equal(atWrite(null, 1.2), 1.2);
});
