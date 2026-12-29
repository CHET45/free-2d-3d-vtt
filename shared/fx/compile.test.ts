import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TargetSpec } from '../ability.ts';
import { LIMITS } from '../limits.ts';
import { hash32 } from '../rng.ts';
import { FT } from '../units.ts';
import { compileFx, maxTargets, minTargets } from './compile.ts';
import type { CompileOptions, Timeline } from './compile.ts';
import { describeRoll, describeSave, describeTarget, keyMoments } from './describe.ts';
import type { AbilityRoll } from '../model.ts';
import type { FxSpec } from './types.ts';

const near = (a: number | null | undefined, b: number, eps = 1e-9) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= eps, `${a} is not ${b}`);
const fx = (json: string) => JSON.parse(json) as FxSpec;
const target = (json: string) => JSON.parse(json) as TargetSpec;
const TOKEN = target('{"kind":"token"}');
const POINT_CIRCLE = target('{"kind":"point","area":{"shape":"circle","radius":15}}');
const opts = (o: Partial<CompileOptions> = {}): CompileOptions => ({ target: TOKEN, main: '#4aa3ff', targets: 1, seed: 7, ...o });
const block = (t: Timeline, index: number) => {
  const b = t.blocks.find((x) => x.index === index);
  assert.ok(b, `block ${index} compiled`);
  return b;
};

describe('maxTargets and minTargets', () => {
  test('follow the kind and the area', () => {
    assert.equal(maxTargets(target('{"kind":"self"}')), 0);
    assert.equal(maxTargets(target('{"kind":"point"}')), 0);
    assert.equal(maxTargets(TOKEN), 1);
    assert.equal(maxTargets(target('{"kind":"self","area":{"shape":"circle","radius":5}}')), LIMITS.castTargets);
    assert.equal(maxTargets(target('{"kind":"token","area":{"shape":"circle","radius":5}}')), LIMITS.castTargets);
    assert.equal(minTargets(TOKEN), 1);
    assert.equal(minTargets(POINT_CIRCLE), 0);
  });
});

describe('times', () => {
  test('numbers and references, with a shift, resolved forward and backward', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"burst","at":"shot.hit+0.1"},
      {"type":"projectile","id":"shot","at":0.5,"dur":0.45},
      {"type":"shake","at":"shot.end-0.2"}
    ]}`), opts());
    near(block(t, 1).start, 0.5);
    near(block(t, 1).hit, 0.95);
    near(block(t, 1).end, 1.05);
    near(block(t, 0).start, 1.05);
    near(block(t, 2).start, 0.85);
    assert.deepEqual(t.skipped, []);
    near(t.marks.shot.hit, 0.95);
  });

  test('start, hit and end with repeats and fan-out', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"projectile","id":"p","at":1,"to":"targets","dur":0.5,"fade":0,"repeat":3,"every":0.2,"stagger":0.1}
    ]}`), opts({ target: POINT_CIRCLE, targets: 4 }));
    const b = block(t, 0);
    assert.equal(b.fan, true);
    near(b.start, 1);
    near(b.hit, 1.5);
    near(b.end, 1 + 2 * 0.2 + 3 * 0.1 + 0.5);
    assert.equal(t.instances.length, 12);
    const last = t.instances.find((i) => i.r === 2 && i.f === 3);
    near(last?.t0, 1 + 0.4 + 0.3);
    near(last?.t1, 1 + 0.4 + 0.3 + 0.5);
    for (let k = 1; k < t.instances.length; k++) assert.ok(t.instances[k - 1].t0 <= t.instances[k].t0, 'sorted by t0');
  });

  test('every defaults to 0.12 and stagger to 0.08', () => {
    const t = compileFx(fx('{"blocks":[{"type":"react","repeat":2}]}'), opts({ target: POINT_CIRCLE, targets: 3 }));
    const b = block(t, 0);
    near(b.every, 0.12);
    near(b.stagger, 0.08);
    near(b.end, 0.12 + 2 * 0.08 + 0.35);
  });

  test('with no target a fan-out block makes no instance and keeps defined events', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"react","id":"r","at":0.5,"stagger":0.1},
      {"type":"shake","at":"r.end"}
    ]}`), opts({ target: POINT_CIRCLE, targets: 0 }));
    assert.equal(t.instances.filter((i) => i.block === 0).length, 0);
    near(block(t, 0).end, 0.5 + 0.35);
    near(block(t, 1).start, 0.85);
  });

  test('a block that is off keeps its events and those of its dependants, and makes no instance', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"projectile","id":"shot","at":0.5,"off":true},
      {"type":"burst","at":"shot.hit"}
    ]}`), opts());
    assert.equal(block(t, 0).off, true);
    near(block(t, 1).start, 1);
    assert.equal(t.instances.filter((i) => i.block === 0).length, 0);
    near(t.duration, 1.6, 1e-9);
  });

  test('extra instances move no event and no duration', () => {
    const spec = fx('{"blocks":[{"type":"react","id":"r"},{"type":"shake","at":"r.end"}]}');
    const plain = compileFx(spec, opts({ target: POINT_CIRCLE, targets: 2 }));
    const more = compileFx(spec, opts({ target: POINT_CIRCLE, targets: 2, extra: 3 }));
    assert.equal(more.instances.filter((i) => i.block === 0).length, 5);
    assert.deepEqual(more.marks, plain.marks);
    assert.equal(more.duration, plain.duration);
    assert.deepEqual(more.blocks, plain.blocks);
  });

  test('the length is the latest end of a block that is not off; a beat has no length and no instance', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"beat","id":"open","at":1.6},
      {"type":"shake","at":"open.start"},
      {"type":"grade","at":0,"dur":9,"off":true}
    ]}`), opts());
    near(t.duration, 2);
    assert.equal(t.instances.length, 1);
    near(block(t, 0).end, 1.6);
  });

  test('a reference to an unknown id, to a missing event, or in a cycle lands in skipped with its dependants', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"burst","at":"nope.start"},
      {"type":"shake","id":"a","at":"b.start"},
      {"type":"shake","id":"b","at":"a.end"},
      {"type":"flash","at":"b.end"},
      {"type":"particles","id":"c"},
      {"type":"shake","at":"c.hit"},
      {"type":"light"}
    ]}`), opts());
    assert.deepEqual(t.skipped, [0, 1, 2, 3, 5]);
    assert.deepEqual(t.blocks.map((b) => b.index), [4, 6]);
  });

  test('an unknown block type or code effect lands in skipped', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"laser"},
      {"type":"code","effect":"black-hole"},
      {"type":"code","effect":"gate-ring","dur":3},
      5
    ]}`), opts());
    assert.deepEqual(t.skipped, [0, 1, 3]);
    const code = block(t, 2);
    assert.equal(code.code?.effect, 'gate-ring');
    near(code.life, 3);
    near(code.code?.p.radius as number, 20 * FT);
  });
});

describe('parameters', () => {
  test('envelope parts longer than dur are scaled down together', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"area","dur":1,"in":1.5,"out":0.5},
      {"type":"beam","dur":0.4,"extend":0.3,"out":0.5},
      {"type":"slash","dur":0.2,"out":0.5},
      {"type":"area","dur":2,"in":0.5,"out":0.5}
    ]}`), opts({ target: POINT_CIRCLE }));
    near(block(t, 0).p.in as number, 0.75);
    near(block(t, 0).p.out as number, 0.25);
    near(block(t, 1).p.extend as number, 0.15);
    near(block(t, 1).p.out as number, 0.25);
    near(block(t, 1).hit, 0.15);
    near(block(t, 2).p.out as number, 0.2);
    near(block(t, 3).p.in as number, 0.5);
  });

  test('units: feet, speeds and accelerations to metres, degrees to radians, turns to radians per second', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"slash","length":10,"angle":90},
      {"type":"particles","speed":20,"gravity":-10},
      {"type":"area","spin":0.5,"pulse":3},
      {"type":"projectile","dur":0.5}
    ]}`), opts({ target: POINT_CIRCLE }));
    near(block(t, 0).p.length as number, 10 * FT);
    near(block(t, 0).p.angle as number, Math.PI / 2);
    near(block(t, 1).p.speed as number, 20 * FT);
    near(block(t, 1).p.gravity as number, -10 * FT);
    near(block(t, 2).p.spin as number, Math.PI);
    near(block(t, 2).p.pulse as number, 3);
    near(block(t, 3).p.dur as number, 0.5);
  });

  test('autos: burst height, shape height and thickness, sound length', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"burst","radius":4},
      {"type":"shape","form":"pillar","size":2},
      {"type":"shape","form":"cube","size":2,"thick":1},
      {"type":"sound","name":"gong"},
      {"type":"sound","name":"hum","dur":3}
    ]}`), opts({ target: POINT_CIRCLE }));
    near(block(t, 0).p.height as number, 12 * FT);
    near(block(t, 1).p.height as number, 6 * FT);
    near(block(t, 1).p.thick as number, 0.2 * FT);
    near(block(t, 2).p.height as number, 2 * FT);
    near(block(t, 2).p.thick as number, 1 * FT);
    near(block(t, 3).life, 3);
    near(block(t, 4).life, 3);
  });

  test('palette names, $main from the palette or the icon, and the colour a style picks for color2', () => {
    const t = compileFx(fx(`{"palette":{"hot":"#ffe08a"},"blocks":[
      {"type":"burst","color":"$hot","style":"cursed"},
      {"type":"burst","style":"energy","color":"#000000"},
      {"type":"burst","style":"smoke","color":"#ffffff"},
      {"type":"banner"},
      {"type":"react"}
    ]}`), opts({ target: POINT_CIRCLE }));
    assert.equal(block(t, 0).p.color, '#ffe08a');
    assert.equal(block(t, 0).p.color2, '#0b0710');
    assert.equal(block(t, 1).p.color2, '#cccccc');
    assert.equal(block(t, 2).p.color2, '#c0c0c0');
    assert.equal(block(t, 3).p.color, '#4aa3ff');
    assert.match(String(block(t, 3).p.color2), /^#[0-9a-f]{6}$/);
    assert.equal(block(t, 4).p.color, '#ffffff');
    const own = compileFx(fx('{"palette":{"main":"#123456"},"blocks":[{"type":"burst"}]}'), opts());
    assert.equal(block(own, 0).p.color, '#123456');
  });

  test('"area" is the main size of the aimed shape', () => {
    const t = compileFx(fx('{"blocks":[{"type":"burst","radius":"area"}]}'), opts({ target: POINT_CIRCLE }));
    near(block(t, 0).p.radius as number, 15 * FT);
    near(block(t, 0).p.height as number, 45 * FT);
    const line = target('{"kind":"direction","area":{"shape":"line","length":60,"width":5}}');
    near(block(compileFx(fx('{"blocks":[{"type":"particles","radius":"area"}]}'), opts({ target: line, targets: 0 })), 0).p.radius as number, 60 * FT);
  });

  test('anchors become places with the default part and the offset in metres', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"projectile","to":"targets.head","from":{"at":"caster.top","offset":[1,2,-3]}},
      {"type":"text"}
    ]}`), opts({ target: POINT_CIRCLE, targets: 2 }));
    assert.deepEqual(block(t, 0).p.to, { base: 'targets', part: 'head', offset: [0, 0, 0] });
    const from = block(t, 0).p.from as { base: string; part: string; offset: number[] };
    assert.equal(from.base, 'caster');
    assert.equal(from.part, 'top');
    from.offset.forEach((x, i) => near(x, [1, 2, -3][i] * FT));
    assert.deepEqual(block(t, 1).p.on, { base: 'target', part: 'top', offset: [0, 0, 0] });
  });

  test('cost of one instance comes from the rules, with one voice for sfx', () => {
    const t = compileFx(fx('{"blocks":[{"type":"projectile","sparks":10,"light":true,"sfx":"whoosh"},{"type":"shape","sfx":"thud","in":0.4}]}'), opts());
    assert.deepEqual(block(t, 0).cost, { draws: 4, particles: 10, lights: 1, voices: 1 });
    assert.equal(block(t, 0).sfx, 'whoosh');
    near(block(t, 0).sfxAt, 0);
    near(block(t, 1).sfxAt, 0.4);
  });
});

describe('determinism', () => {
  const spec = fx('{"blocks":[{"type":"shape","on":"area","repeat":4},{"type":"react","repeat":2}]}');
  test('the same input gives a deeply equal output', () => {
    assert.deepEqual(compileFx(spec, opts({ target: POINT_CIRCLE, targets: 3 })), compileFx(spec, opts({ target: POINT_CIRCLE, targets: 3 })));
  });
  test('every instance has its own seed: hash32 of the cast seed, the block, the repeat and the target', () => {
    const t = compileFx(spec, opts({ target: POINT_CIRCLE, targets: 3, seed: 99 }));
    assert.equal(new Set(t.instances.map((i) => i.seed)).size, t.instances.length);
    for (const i of t.instances) assert.equal(i.seed, hash32(99, t.blocks[i.block].index, i.r, i.f));
    assert.ok(t.instances.filter((i) => i.block === 0).every((i) => i.f === -1));
  });
});

describe('peaks and the caster track', () => {
  test('the peak is the largest sum alive at one moment', () => {
    const t = compileFx(fx(`{"blocks":[
      {"type":"particles","count":100,"dur":1},
      {"type":"particles","count":50,"at":0.5,"dur":1},
      {"type":"particles","count":70,"at":1,"dur":1}
    ]}`), opts());
    assert.equal(t.peak.particles, 150);
    assert.equal(t.peak.draws, 2);
  });

  test('a relocating ability takes its track from the dash block, in metres', () => {
    const t = compileFx(fx('{"blocks":[{"type":"dash","id":"step","at":0.15,"dur":0.12,"mode":"blink","arc":10,"off":true}]}'),
      opts({ target: target('{"kind":"point","relocate":"caster"}'), targets: 0 }));
    assert.ok(t.track);
    near(t.track.t0, 0.15);
    near(t.track.t1, 0.27);
    assert.equal(t.track.mode, 'blink');
    near(t.track.arc, 10 * FT);
    assert.equal(t.track.ease, 'inOut');
    assert.equal(compileFx(fx('{"blocks":[{"type":"shake"}]}'), opts()).track, null);
  });
});

test('never throws on what it does not understand', () => {
  for (const raw of [null, 5, {}, { blocks: 5 }, { blocks: [null, 'x', { type: 'burst', at: { x: 1 }, radius: 'big', repeat: 1e9 }] }]) {
    const t = compileFx(raw as unknown as FxSpec, opts());
    assert.ok(Number.isFinite(t.duration));
    assert.ok(t.instances.length <= 1000);
  }
});

describe('keyMoments and describeTarget', () => {
  test('the hit after a beat, and even moments across the rest: the shots of cursed-bolt', () => {
    const bolt = fx(`{"blocks":[
      {"type":"particles","dur":0.5,"mode":"gather","count":30,"life":0.4,"sfx":"charge"},
      {"type":"projectile","id":"shot","at":0.5,"dur":0.45,"shape":"bolt","style":"cursed","sfx":"whoosh"},
      {"type":"burst","at":"shot.hit","radius":4,"style":"cursed","sfx":"boom"},
      {"type":"react","at":"shot.hit","push":1.5},
      {"type":"shake","at":"shot.hit","dur":0.2,"power":0.25}
    ]}`);
    const t = compileFx(bolt, opts());
    near(t.duration, 1.55);
    assert.deepEqual(keyMoments(t, 6), [0.16, 0.47, 0.78, 0.98, 1.09, 1.4]);
    assert.deepEqual(keyMoments(compileFx(fx('{"blocks":[{"type":"beat","id":"a"}]}'), opts()), 6), [0]);
    assert.equal(keyMoments(t, 3).length, 3);
  });

  test('one Russian line about the aim, the range and the area', () => {
    assert.equal(describeTarget(target('{"kind":"self"}'), null), 'На себя');
    assert.equal(describeTarget(target('{"kind":"self","area":{"shape":"circle","radius":15}}'), null), 'На себя, круг радиусом 4,5 м (15 фт)');
    assert.equal(describeTarget(TOKEN, 30), 'Фигурка, до 9 м (30 фт)');
    assert.equal(describeTarget(TOKEN, 200, 100), 'Фигурка, до 60 м (200 фт), без помехи до 30 м (100 фт)');
    assert.equal(describeTarget(TOKEN, 30, 30), 'Фигурка, до 9 м (30 фт)');
    assert.equal(describeTarget(target('{"kind":"token","relocate":"caster"}'), 30), 'Фигурка, до 9 м (30 фт), рывок к цели');
    assert.equal(describeTarget(POINT_CIRCLE, null), 'Точка, круг радиусом 4,5 м (15 фт)');
    assert.equal(describeTarget(target('{"kind":"point","area":{"shape":"rect","length":30,"width":10}}'), 60), 'Точка, до 18 м (60 фт), прямоугольник 9 м (30 фт) на 3 м (10 фт)');
    assert.equal(describeTarget(target('{"kind":"direction","area":{"shape":"cone","length":30,"angle":53}}'), null), 'Направление: конус 9 м (30 фт), угол 53°');
    assert.equal(describeTarget(target('{"kind":"direction","area":{"shape":"line","length":60,"width":5}}'), null), 'Направление: линия 18 м (60 фт), ширина 1,5 м (5 фт)');
  });
});

test('one line about the dice of a card: the attack, the damage it tells whole, the save with the DC of the sheet', () => {
  const stats = ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'];
  const line = (roll: AbilityRoll | null | undefined, dc: number | null = null) => describeRoll(roll, stats, 'атака заклинанием', dc);
  assert.equal(line({ damage: '8d6', save: { stat: 1, half: true } }, 14), '8d6 · спасбросок ЛОВ, Сл 14 · при успехе половина');
  assert.equal(line({ damage: '8d6', save: { stat: 1, half: true } }), '8d6 · спасбросок ЛОВ · при успехе половина', 'no DC on the sheet');
  assert.equal(line({ save: { stat: 4 } }, 13), 'спасбросок МДР, Сл 13');
  assert.equal(line({ hit: 'ce', damage: '4d6' }, 14), 'атака заклинанием · 4d6');
  assert.equal(line({ damage: '2d8+3', heals: true }), 'лечение 2d8+3');
  assert.equal(line({ damage: '1d8', plus: 'ce', heals: true }), 'лечение 1d8 + мод. заклинаний', 'no sheet to take the number from');
  assert.equal(line({ damage: '1d10', plus: 'level' }), '1d10 + уровень');
  assert.equal(line({ hit: '1d20+5' }), 'попадание 1d20+5');
  assert.equal(line({ damage: '2d6', doubles: 'smash' }), '', 'damage that a state doubles is no one formula');
  assert.equal(line({ damage: '2d6', doubles: 'smash', save: { stat: 1, half: true } }, 14), 'спасбросок ЛОВ, Сл 14', 'nor is there a half of it to speak of');
  assert.equal(describeSave({ stat: 4, half: true }, stats, null), 'спасбросок МДР · при успехе половина', 'the GM deals the damage and reads it whole');
  assert.deepEqual([line(null), line(undefined), line({ attack: ['a1'] })], ['', '', '']);
});

test('golden timeline: shard-rain with three targets', () => {
  const nailRain = fx(`{
    "palette": { "steel": "#d9d9e0" },
    "blocks": [
      { "type": "area", "dur": 2.6, "pattern": "grid", "fill": 0.12 },
      { "type": "projectile", "id": "shard", "at": 0.2, "to": "area.feet", "dur": 0.3, "shape": "shard", "size": 0.8, "arc": 4, "trail": 10, "style": "solid", "color": "$steel", "repeat": 8, "every": 0.1, "sfx": "whoosh" },
      { "type": "burst", "at": "shard.hit", "on": "area.feet", "dur": 0.3, "shape": "star", "radius": 2, "sparks": 8, "color": "$steel", "repeat": 8, "every": 0.1, "sfx": "pop" },
      { "type": "beat", "id": "second", "at": "shard.end+0.4", "note": "все осколки на месте: взрываются разом" },
      { "type": "burst", "at": "second.start", "on": "area.feet", "radius": 4, "style": "cursed", "repeat": 8, "every": 0 },
      { "type": "sound", "at": "second.start" },
      { "type": "react", "at": "second.start", "shake": 0.3, "stagger": 0 },
      { "type": "shake", "at": "second.start", "power": 0.5 }
    ]
  }`);
  const t = compileFx(nailRain, { target: POINT_CIRCLE, main: '#ff8a3c', targets: 3, seed: 1 });
  const rows = t.blocks.map((b) => [b.type, b.start, b.hit, b.end, t.instances.filter((i) => i.block === t.blocks.indexOf(b)).length] as const);
  const expected: Array<[string, number, number | null, number, number]> = [
    ['area', 0, null, 2.6, 1],
    ['projectile', 0.2, 0.5, 1.3, 8],
    ['burst', 0.5, null, 1.5, 8],
    ['beat', 1.7, null, 1.7, 0],
    ['burst', 1.7, null, 2.3, 8],
    ['sound', 1.7, null, 2.8, 1],
    ['react', 1.7, null, 2.05, 3],
    ['shake', 1.7, null, 2.1, 1],
  ];
  assert.equal(rows.length, expected.length);
  rows.forEach((row, i) => {
    const [type, start, hit, end, count] = expected[i];
    assert.equal(row[0], type);
    near(row[1], start);
    if (hit === null) assert.equal(row[2], null);
    else near(row[2], hit);
    near(row[3], end);
    assert.equal(row[4], count, `instances of ${type}`);
  });
  near(t.duration, 2.8);
  near(t.marks.second.start, 1.7);
  assert.equal(t.blocks[1].p.color, '#d9d9e0');
  assert.equal(t.peak.voices, 7);
  assert.deepEqual(t.skipped, []);
  assert.equal(t.track, null);
});
