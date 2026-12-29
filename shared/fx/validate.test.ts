import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TargetSpec } from '../ability.ts';
import type { Issue } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import { BLOCKS } from './catalog.ts';
import { CODE_FX } from './code-catalog.ts';
import type { BlockDesc, CodeDesc } from './desc.ts';
import { renderReference } from './reference.ts';
import { validateFx, validateTarget } from './validate.ts';

/** Range, target and fx of the seventeen starter abilities of S3 §14: the regression input of the checker. */
const STARTER: Array<{ id: string; range: number | null; target: unknown; fx: unknown }> = [
  {"id":"cursed-strike","range":5,"target":{"kind":"token"},"fx":{"blocks":[{"type":"aura","dur":0.7,"motes":6},{"type":"strike","id":"punch","at":0.25,"sfx":"thud"},{"type":"burst","at":"punch.hit","dur":0.35,"shape":"star","radius":3},{"type":"react","at":"punch.hit"},{"type":"shake","at":"punch.hit","dur":0.25,"power":0.3}]}},
  {"id":"dark-flash","range":5,"target":{"kind":"token"},"fx":{"palette":{"dark":"#050505"},"blocks":[{"type":"grade","dur":1.4,"dim":0.75,"in":0.1},{"type":"aura","dur":0.5,"motes":0,"style":"lightning","color":"$dark","color2":"$main"},{"type":"strike","id":"hit","at":0.3,"windup":0.18,"lunge":0.06,"swing":"thrust","knock":3},{"type":"flash","at":"hit.hit","mode":"impact","dur":0.12},{"type":"burst","at":"hit.hit","shape":"star","radius":7,"sparks":60,"style":"lightning","color":"$dark","color2":"$main","sfx":"zap"},{"type":"particles","at":"hit.hit","on":"target","count":80,"speed":40,"stretch":0.8,"sprite":"spark"},{"type":"react","at":"hit.hit","dur":0.5,"shake":0.4},{"type":"shake","at":"hit.hit","dur":0.5,"power":0.8},{"type":"sound","at":"hit.hit","pitch":-5},{"type":"banner","at":"hit.hit+0.1","dur":1.2}]}},
  {"id":"cursed-bolt","range":60,"target":{"kind":"token"},"fx":{"blocks":[{"type":"particles","dur":0.5,"mode":"gather","count":30,"life":0.4,"sfx":"charge"},{"type":"projectile","id":"shot","at":0.5,"dur":0.45,"shape":"bolt","style":"cursed","sfx":"whoosh"},{"type":"burst","at":"shot.hit","radius":4,"style":"cursed","sfx":"boom"},{"type":"react","at":"shot.hit","push":1.5},{"type":"shake","at":"shot.hit","dur":0.2,"power":0.25}]}},
  {"id":"shard-rain","range":60,"target":{"kind":"point","area":{"shape":"circle","radius":15}},"fx":{"palette":{"steel":"#d9d9e0"},"blocks":[{"type":"area","dur":2.6,"pattern":"grid","fill":0.12},{"type":"projectile","id":"shard","at":0.2,"to":"area.feet","dur":0.3,"shape":"shard","size":0.8,"arc":4,"trail":10,"style":"solid","color":"$steel","repeat":8,"every":0.1,"sfx":"whoosh"},{"type":"burst","at":"shard.hit","on":"area.feet","dur":0.3,"shape":"star","radius":2,"sparks":8,"color":"$steel","repeat":8,"every":0.1,"sfx":"pop"},{"type":"beat","id":"second","at":"shard.end+0.4","note":"все осколки на месте: взрываются разом"},{"type":"burst","at":"second.start","on":"area.feet","radius":4,"style":"cursed","repeat":8,"every":0},{"type":"sound","at":"second.start"},{"type":"react","at":"second.start","shake":0.3,"stagger":0},{"type":"shake","at":"second.start","power":0.5}]}},
  {"id":"fireball","range":150,"target":{"kind":"point","area":{"shape":"circle","radius":20}},"fx":{"palette":{"hot":"#ffe08a"},"blocks":[{"type":"particles","dur":0.6,"mode":"gather","count":60,"life":0.5,"sprite":"spark","color":"$hot","sfx":"charge"},{"type":"projectile","id":"ball","at":0.5,"to":"point","dur":0.7,"size":2.5,"arc":6,"trail":14,"sparks":30,"style":"fire","color2":"$hot","light":true,"ease":"in","sfx":"whoosh"},{"type":"burst","at":"ball.hit","on":"point","dur":1.1,"radius":"area","sparks":120,"scorch":6,"style":"fire","color2":"$hot","light":true,"sfx":"boom"},{"type":"burst","at":"ball.hit","on":"point.feet","dur":0.7,"shape":"ring","radius":"area","sparks":0,"style":"fire"},{"type":"area","at":"ball.hit","dur":2.2,"pattern":"flames","in":0.15,"out":1,"style":"fire"},{"type":"flash","at":"ball.hit","color":"$hot","power":0.5},{"type":"shake","at":"ball.hit","dur":0.6,"power":0.7},{"type":"react","at":"ball.hit+0.05","from":"point","color":"$hot","push":3,"stagger":0.03}]}},
  {"id":"lightning-line","range":null,"target":{"kind":"direction","area":{"shape":"line","length":60,"width":5}},"fx":{"blocks":[{"type":"aura","dur":0.5,"shell":false,"motes":20,"style":"lightning"},{"type":"beam","id":"bolt","at":0.35,"to":"point","dur":0.5,"width":2,"jitter":0.8,"style":"lightning","light":true,"sfx":"zap"},{"type":"beam","at":"bolt.start+0.12","to":"point","dur":0.3,"width":0.8,"jitter":1,"style":"lightning","color":"#ffffff"},{"type":"flash","at":"bolt.start","dur":0.15,"power":0.35},{"type":"area","at":"bolt.start","dur":1.2,"pattern":"cracks","fill":0.15,"in":0.1,"out":0.6},{"type":"burst","at":"bolt.hit","on":"targets","dur":0.3,"shape":"star","radius":3,"style":"lightning","stagger":0.03},{"type":"react","at":"bolt.hit","dur":0.5,"shake":0.3,"stagger":0.03},{"type":"shake","at":"bolt.start","dur":0.3,"power":0.35,"freq":45}]}},
  {"id":"flying-cut","range":null,"target":{"kind":"direction","area":{"shape":"line","length":30,"width":5}},"fx":{"blocks":[{"type":"area","dur":0.6,"fill":0.15,"in":0.15,"appear":"draw"},{"type":"projectile","id":"cut","at":0.15,"to":"point","dur":0.25,"shape":"crescent","size":5,"trail":12,"style":"solid","sfx":"slash"},{"type":"slash","at":"cut.start+0.05","on":"targets","length":7,"angle":20,"stagger":0.06},{"type":"react","at":"cut.start+0.05","shake":0.3,"stagger":0.06},{"type":"particles","at":"cut.hit","on":"point","count":20,"speed":25,"sprite":"spark"}]}},
  {"id":"blade-web","range":60,"target":{"kind":"point","area":{"shape":"circle","radius":20}},"fx":{"blocks":[{"type":"area","dur":2.2,"pattern":"grid","fill":0.12},{"type":"slash","at":0.4,"on":"area.feet","length":14,"randomAngle":180,"facing":"ground","color":"#ffffff","repeat":18,"every":0.06,"sfx":"slash"},{"type":"slash","at":0.5,"on":"targets","randomAngle":90,"repeat":3,"every":0.2},{"type":"react","at":0.5,"dur":0.9,"shake":0.3},{"type":"shake","at":0.4,"dur":1.2,"power":0.3,"freq":40}]}},
  {"id":"cursed-wave","range":null,"target":{"kind":"direction","area":{"shape":"cone","length":30,"angle":53}},"fx":{"blocks":[{"type":"area","dur":1.2,"pattern":"flames","in":0.25,"appear":"draw","style":"cursed"},{"type":"particles","at":0.2,"to":"point","dur":0.9,"mode":"stream","count":200,"inArea":true,"speed":60,"life":0.5,"stretch":0.6,"sprite":"smoke","sfx":"whoosh"},{"type":"burst","at":0.2,"on":"caster","dur":0.3,"shape":"shock","radius":4,"sparks":0},{"type":"react","at":0.45,"push":2,"stagger":0.05},{"type":"shake","at":0.2,"dur":0.5,"power":0.3}]}},
  {"id":"flash-step","range":30,"target":{"kind":"point","relocate":"caster"},"fx":{"blocks":[{"type":"aura","dur":0.25,"shell":false,"motes":0,"in":0.05,"out":0.15,"style":"lightning"},{"type":"dash","id":"step","at":0.15,"dur":0.12,"mode":"blink","ghosts":5,"sfx":"whoosh"},{"type":"burst","at":"step.hit","on":"caster.feet","dur":0.35,"shape":"ring","radius":4,"sparks":0}]}},
  {"id":"rush-strike","range":30,"target":{"kind":"token","relocate":"caster"},"fx":{"blocks":[{"type":"dash","id":"rush","dur":0.2,"ghosts":4,"ease":"in","sfx":"whoosh"},{"type":"strike","id":"cut","at":"rush.hit","windup":0.04,"lunge":0.08,"reach":3,"knock":2,"sfx":"slash"},{"type":"slash","at":"cut.hit","length":9,"angle":-25},{"type":"burst","at":"cut.hit","dur":0.4,"shape":"star","radius":3,"color":"#ffffff"},{"type":"react","at":"cut.hit"},{"type":"shake","at":"cut.hit","dur":0.3,"power":0.45}]}},
  {"id":"mending-touch","range":5,"target":{"kind":"token"},"fx":{"palette":{"leaf":"#b6ffb0"},"blocks":[{"type":"aura","on":"target","dur":2,"motes":30,"in":0.4,"out":0.6,"style":"light","sfx":"chime"},{"type":"particles","on":"target.feet","dur":2,"mode":"rise","radius":2.5,"speed":4,"life":1.2,"gravity":-3,"sprite":"flake"},{"type":"area","shape":"circle","on":"target","dur":2,"radius":4,"pattern":"sigil","spin":0.2,"style":"light"},{"type":"light","dur":2,"power":2,"radius":20,"in":0.4,"out":0.8},{"type":"text","at":0.8,"text":"исцеление","look":"rise","color":"$leaf"}]}},
  {"id":"barrier","range":null,"target":{"kind":"self"},"fx":{"blocks":[{"type":"dome","id":"bubble","on":"caster.center","radius":4,"full":true,"in":0.4,"pattern":"hex","opacity":0.25,"closed":false,"dim":0,"style":"light","sfx":"charge"},{"type":"area","shape":"ring","on":"caster","dur":4,"radius":4,"width":0.3,"pulse":1},{"type":"light","on":"caster","dur":4,"power":2,"radius":15,"in":0.3,"out":0.8},{"type":"text","at":0.3,"on":"caster"},{"type":"sound","at":"bubble.start+0.4","name":"hum","gain":0.25,"dur":3.2}]}},
  {"id":"pull-sphere","range":60,"target":{"kind":"point","area":{"shape":"circle","radius":15}},"fx":{"palette":{"core":"#bfe0ff"},"blocks":[{"type":"sound","name":"hum","pitch":-7,"dur":2.2},{"type":"shape","id":"orb","on":"point.top","dur":2.4,"size":3,"spin":1,"in":0.5,"out":0.3,"vanish":"shrink","color2":"$core"},{"type":"particles","at":0.2,"on":"point.top","dur":2,"mode":"gather","count":160,"radius":"area","life":0.7,"stretch":0.7,"sprite":"spark"},{"type":"area","dur":2.4,"pattern":"ripples","fill":0.2,"spin":-0.5},{"type":"react","at":0.6,"from":"point","dur":1.6,"flash":0,"shake":0.1,"push":-4,"stagger":0},{"type":"light","on":"point.top","dur":2.4,"in":0.5,"out":0.4},{"type":"burst","at":"orb.end-0.3","on":"point.top","dur":0.4,"radius":8,"implode":true,"sfx":"pop"}]}},
  {"id":"ground-slam","range":null,"target":{"kind":"self","area":{"shape":"circle","radius":15}},"fx":{"palette":{"dust":"#b8a58c"},"blocks":[{"type":"strike","id":"slam","to":"point","windup":0.25,"lunge":0.15,"recoil":0.2,"reach":0,"back":0,"hop":5,"swing":"slam","knock":0,"sfx":"thud"},{"type":"area","at":"slam.hit","dur":2.5,"pattern":"cracks","edge":0.7,"fill":0.3,"in":0.1,"out":1.2},{"type":"burst","at":"slam.hit","on":"caster.feet","dur":1,"shape":"ring","radius":"area","sparks":60,"style":"smoke","color":"$dust"},{"type":"burst","at":"slam.hit","on":"caster.feet","dur":0.9,"shape":"column","radius":3,"sparks":40,"style":"smoke","color":"$dust"},{"type":"shake","at":"slam.hit","dur":0.7,"power":0.9,"freq":18},{"type":"sound","at":"slam.hit","gain":0.6,"pitch":-5},{"type":"react","at":"slam.hit+0.08","dur":0.6,"flash":0.5,"push":3,"lift":1.5,"stagger":0.04}]}},
  {"id":"closing-dome","range":null,"target":{"kind":"self","area":{"shape":"circle","radius":40}},"fx":{"palette":{"bone":"#e9e2d0","void":"#07060a"},"blocks":[{"type":"grade","dur":2,"dim":0.7,"in":0.3},{"type":"aura","dur":1.6,"size":1.6,"motes":40,"sfx":"charge"},{"type":"beat","id":"open","at":1.6,"note":"момент раскрытия: всё главное привязано к нему"},{"type":"flash","at":"open.start","mode":"impact","dur":0.14},{"type":"banner","at":"open.start","sub":"Купол закрыт","dur":3,"look":"vertical","place":"left","size":1.4},{"type":"sound","at":"open.start","name":"gong","pitch":-9},{"type":"shake","at":"open.start","dur":1,"power":0.6},{"type":"dome","id":"dom","at":"open.start","on":"caster","dur":18,"radius":"area","in":1.2,"out":2,"appear":"weave","vanish":"shatter","pattern":"cracks","opacity":0.9,"dim":0.85,"color2":"$void"},{"type":"area","at":"dom.start+0.4","shape":"circle","on":"caster","dur":17,"radius":"area","pattern":"pool","edge":0,"fill":0.6,"in":1.5,"out":1.5,"style":"ink"},{"type":"code","at":"dom.start+0.6","effect":"gate-ring","dur":16,"params":{"on":"caster","radius":28,"height":16,"rise":1.4,"color":"$bone"}},{"type":"slash","at":"dom.start+3","on":"area","length":10,"randomAngle":180,"color":"#ffffff","repeat":24,"every":0.5,"sfx":"slash"},{"type":"react","at":"dom.start+3","dur":0.6,"shake":0.3,"repeat":6,"every":2,"stagger":0},{"type":"sound","at":"dom.end-2","name":"shatter"}]}},
  {"id":"shadow-beast","range":30,"target":{"kind":"point"},"fx":{"palette":{"eye":"#b9a6ff"},"blocks":[{"type":"area","shape":"circle","dur":3,"pattern":"pool","fill":0.9,"in":0.5,"style":"ink","sfx":"hum"},{"type":"particles","at":0.4,"on":"point","dur":2,"mode":"rise","count":50,"speed":5,"life":0.9,"sprite":"smoke"},{"type":"shape","id":"beast","at":0.7,"dur":2,"form":"spike","size":3,"height":6,"tilt":8,"in":0.5,"appear":"rise","vanish":"sink","style":"ink","sfx":"thud"},{"type":"light","at":"beast.hit","on":"point.head","dur":1.2,"color":"$eye","power":2,"radius":15},{"type":"burst","at":"beast.hit","on":"point.feet","dur":0.5,"shape":"ring","radius":7,"sparks":0,"style":"ink"},{"type":"text","at":"beast.hit","on":"point.top","look":"stamp","color":"$eye"}]}}
];

const target = (json: string) => JSON.parse(json) as TargetSpec;
const TOKEN = target('{"kind":"token"}');
const POINT = target('{"kind":"point"}');
const POINT_CIRCLE = target('{"kind":"point","area":{"shape":"circle","radius":15}}');
const SELF = target('{"kind":"self"}');

function checkTarget(raw: unknown, range: number | null = null) {
  const out: Issue[] = [];
  return { value: validateTarget(raw, range, '/target', out), out };
}

function checkFx(raw: unknown, t: TargetSpec = TOKEN, range: number | null = 5) {
  const out: Issue[] = [];
  return { value: validateFx(raw, { target: t, range }, '/fx', out), out };
}

const errors = (out: Issue[]) => out.filter((i) => i.level === 'error');
const warnings = (out: Issue[]) => out.filter((i) => i.level === 'warn');
/** Wraps blocks into an fx whose rest raises no warning: a sound, and nothing unused. */
const blocks = (...b: unknown[]) => ({ blocks: [...b, { type: 'sound', at: 9 }] });

function expectError(raw: unknown, code: Issue['code'], path: string, t: TargetSpec = TOKEN) {
  const { value, out } = checkFx(raw, t);
  assert.equal(value, null, `${path}: refused`);
  const hit = errors(out).find((i) => i.code === code && i.path === path);
  assert.ok(hit, `expected [${code}] at ${path}, got ${JSON.stringify(errors(out).map((i) => [i.code, i.path, i.msg]))}`);
  for (const i of out) {
    assert.ok(i.path.startsWith('/fx'), i.path);
    assert.ok(!/[а-яё]/i.test(i.msg), `English: ${i.msg}`);
  }
  return hit;
}

describe('validateTarget', () => {
  test('accepts every row of the kind and shape table and returns a fresh copy in the order of the input', () => {
    const rows: Array<[string, number | null]> = [
      ['{"kind":"self"}', null],
      ['{"area":{"radius":15,"shape":"circle"},"kind":"self"}', null],
      ['{"kind":"token","area":null,"relocate":"none"}', 5],
      ['{"kind":"token","area":{"shape":"circle","radius":10},"relocate":"caster"}', 30],
      ['{"kind":"point"}', null],
      ['{"kind":"point","area":{"shape":"rect","length":120,"width":1}}', 60],
      ['{"kind":"direction","area":{"shape":"cone","length":30,"angle":53}}', null],
      ['{"kind":"direction","area":{"shape":"line","length":300,"width":60},"relocate":"caster"}', null],
    ];
    for (const [json, range] of rows) {
      const raw = JSON.parse(json);
      const { value, out } = checkTarget(raw, range);
      assert.deepEqual(out, [], json);
      assert.equal(JSON.stringify(value), JSON.stringify(raw));
      assert.notEqual(value, raw);
    }
  });

  const refused: Array<[string, number | null, Issue['code'], string]> = [
    ['5', null, 'type', '/target'],
    ['{}', null, 'missing', '/target/kind'],
    ['{"kind":"area"}', null, 'enum', '/target/kind'],
    ['{"kind":"point","area":{"shape":"cone","length":30,"angle":53}}', null, 'target', '/target/area/shape'],
    ['{"kind":"self","area":{"shape":"line","length":30,"width":5}}', null, 'target', '/target/area/shape'],
    ['{"kind":"direction"}', null, 'target', '/target/area'],
    ['{"kind":"direction","area":null}', null, 'target', '/target/area'],
    ['{"kind":"point","area":{"shape":"star"}}', null, 'enum', '/target/area/shape'],
    ['{"kind":"point","area":{"shape":"circle","radius":121}}', null, 'range', '/target/area/radius'],
    ['{"kind":"point","area":{"shape":"circle","radius":0.5}}', null, 'range', '/target/area/radius'],
    ['{"kind":"point","area":{"shape":"circle"}}', null, 'missing', '/target/area/radius'],
    ['{"kind":"point","area":{"shape":"circle","radius":"10"}}', null, 'type', '/target/area/radius'],
    ['{"kind":"direction","area":{"shape":"cone","length":30,"angle":5}}', null, 'range', '/target/area/angle'],
    ['{"kind":"direction","area":{"shape":"line","length":301,"width":5}}', null, 'range', '/target/area/length'],
    ['{"kind":"point","area":{"shape":"circle","radius":5,"width":2}}', null, 'unknown-key', '/target/area/width'],
    ['{"kind":"token","count":2}', null, 'unknown-key', '/target/count'],
    ['{"kind":"token","relocate":"target"}', null, 'enum', '/target/relocate'],
    ['{"kind":"self","relocate":"caster"}', null, 'target', '/target/relocate'],
    ['{"kind":"self"}', 30, 'range', '/target/kind'],
    ['{"kind":"direction","area":{"shape":"line","length":30,"width":5}}', 0, 'range', '/target/kind'],
  ];
  for (const [json, range, code, path] of refused) {
    test(`refuses ${json} (range ${range}) with [${code}] at ${path}`, () => {
      const { value, out } = checkTarget(JSON.parse(json), range);
      assert.equal(value, null);
      assert.ok(out.some((i) => i.level === 'error' && i.code === code && i.path === path), JSON.stringify(out));
    });
  }

  test('a wrong shape lists what goes with the kind', () => {
    const { out } = checkTarget(JSON.parse('{"kind":"point","area":{"shape":"cone","length":30,"angle":53}}'));
    assert.match(out[0].hint ?? '', /circle, rect, or no area/);
  });

  test('the sizes at their boundaries pass', () => {
    for (const json of [
      '{"kind":"point","area":{"shape":"circle","radius":1}}',
      '{"kind":"point","area":{"shape":"circle","radius":120}}',
      '{"kind":"direction","area":{"shape":"cone","length":120,"angle":180}}',
      '{"kind":"direction","area":{"shape":"cone","length":1,"angle":10}}',
      '{"kind":"direction","area":{"shape":"line","length":1,"width":1}}',
    ]) assert.deepEqual(checkTarget(JSON.parse(json)).out, [], json);
  });
});

describe('validateFx: the fx and its blocks', () => {
  test('every catalogue example validates in a fitting ability', () => {
    const fitting: Record<string, TargetSpec> = {
      dash: target('{"kind":"point","relocate":"caster"}'),
      dome: target('{"kind":"self","area":{"shape":"circle","radius":40}}'),
      shape: POINT_CIRCLE,
      slash: POINT_CIRCLE,
      beam: POINT_CIRCLE,
      area: POINT_CIRCLE,
      code: target('{"kind":"self","area":{"shape":"circle","radius":40}}'),
    };
    const all: Array<[string, string, string]> = [
      ...Object.entries(BLOCKS as Record<string, BlockDesc>).map(([type, d]) => [type, type, d.example] as [string, string, string]),
      ...Object.entries(CODE_FX as Record<string, CodeDesc>).map(([id, d]) => [id, 'code', d.example] as [string, string, string]),
    ];
    for (const [name, type, example] of all) {
      const b = JSON.parse(example);
      // a reference in an example names a block of a fuller file; give it one
      const refs: unknown[] = [];
      if (typeof b.at === 'string') {
        const id = b.at.split('.')[0];
        const event = b.at.split('.')[1].replace(/[+-].*$/, '');
        refs.push(event === 'hit' ? { type: 'projectile', id } : { type: 'beat', id });
      }
      const t = fitting[type] ?? TOKEN;
      const spec = { blocks: [...refs, b, ...(b.id ? [{ type: 'shake', at: `${b.id}.start` }] : [])] };
      const { value, out } = checkFx(spec, t);
      assert.deepEqual(errors(out), [], `${name}: ${example}`);
      assert.ok(value, name);
    }
  });

  test('returns a fresh copy in the order of the input', () => {
    const raw = { blocks: [{ type: 'burst', radius: 3, at: 0.5, sfx: 'boom' }], palette: { hot: '#ffe08a' } };
    raw.blocks[0] = { ...raw.blocks[0], color: '$hot' } as typeof raw.blocks[0];
    const { value, out } = checkFx(raw);
    assert.deepEqual(errors(out), []);
    assert.equal(JSON.stringify(value), JSON.stringify(raw));
    assert.notEqual(value, raw);
  });

  // One row per check of S3 6.2, steps 5 to 9, as pointer, code and the smallest file that breaks it.
  const rows: Array<[string, unknown, Issue['code'], string, TargetSpec?]> = [
    ['not an object', [], 'type', '/fx'],
    ['unknown top-level key', { blocks: [{ type: 'shake', sfx: 'boom' }], speed: 2 }, 'unknown-key', '/fx/speed'],
    ['no blocks', { palette: {} }, 'missing', '/fx/blocks'],
    ['empty blocks', { blocks: [] }, 'limit', '/fx/blocks'],
    ['blocks not a list', { blocks: {} }, 'type', '/fx/blocks'],
    ['palette not an object', { palette: [], blocks: [{ type: 'sound' }] }, 'type', '/fx/palette'],
    ['bad palette name', { palette: { Main: '#ffffff' }, blocks: [{ type: 'sound' }] }, 'id', '/fx/palette/Main'],
    ['bad palette colour', { palette: { hot: '#FFE08A' }, blocks: [{ type: 'sound', name: 'boom' }] }, 'color', '/fx/palette/hot'],
    ['block not an object', blocks(5), 'type', '/fx/blocks/0'],
    ['block without type', blocks({ at: 1 }), 'missing', '/fx/blocks/0/type'],
    ['unknown block type', blocks({ type: 'laser' }), 'enum', '/fx/blocks/0/type'],
    ['unknown parameter', blocks({ type: 'projectile', sped: 2 }), 'unknown-key', '/fx/blocks/0/sped'],
    ['repeat on a block that does not repeat', blocks({ type: 'dome', repeat: 2 }), 'unknown-key', '/fx/blocks/0/repeat', POINT_CIRCLE],
    ['sfx on a block that plays none', blocks({ type: 'light', sfx: 'boom' }), 'unknown-key', '/fx/blocks/0/sfx'],
    ['bad id', blocks({ type: 'shake', id: 'Shot' }), 'id', '/fx/blocks/0/id'],
    ['duplicate id', blocks({ type: 'shake', id: 'a' }, { type: 'flash', id: 'a', at: 'a.end' }), 'id', '/fx/blocks/1/id'],
    ['beat without id', blocks({ type: 'beat', at: 1 }), 'missing', '/fx/blocks/0/id'],
    ['negative at', blocks({ type: 'shake', at: -1 }), 'range', '/fx/blocks/0/at'],
    ['at of the wrong type', blocks({ type: 'shake', at: true }), 'type', '/fx/blocks/0/at'],
    ['bad reference syntax', blocks({ type: 'shake', at: 'shot-hit' }), 'ref', '/fx/blocks/0/at'],
    ['repeat out of range', blocks({ type: 'burst', repeat: 25 }), 'range', '/fx/blocks/0/repeat'],
    ['repeat not whole', blocks({ type: 'burst', repeat: 2.5 }), 'type', '/fx/blocks/0/repeat'],
    ['every out of range', blocks({ type: 'burst', repeat: 2, every: 6 }), 'range', '/fx/blocks/0/every'],
    ['stagger out of range', blocks({ type: 'react', stagger: 3 }), 'range', '/fx/blocks/0/stagger', POINT_CIRCLE],
    ['unknown sound', blocks({ type: 'burst', sfx: 'bom' }), 'enum', '/fx/blocks/0/sfx'],
    ['off not a flag', blocks({ type: 'burst', off: 1 }), 'type', '/fx/blocks/0/off'],
    ['note too long', blocks({ type: 'burst', note: 'x'.repeat(121) }), 'text', '/fx/blocks/0/note'],
    ['number of the wrong type', blocks({ type: 'burst', radius: '3' }), 'type', '/fx/blocks/0/radius'],
    ['number out of range', blocks({ type: 'projectile', dur: 9 }), 'range', '/fx/blocks/0/dur'],
    ['whole number expected', blocks({ type: 'burst', sparks: 2.5 }), 'type', '/fx/blocks/0/sparks'],
    ['flag of the wrong type', blocks({ type: 'burst', light: 'yes' }), 'type', '/fx/blocks/0/light'],
    ['unknown option', blocks({ type: 'burst', shape: 'cube' }), 'enum', '/fx/blocks/0/shape'],
    ['bad colour', blocks({ type: 'burst', color: 'red' }), 'color', '/fx/blocks/0/color'],
    ['upper-case colour', blocks({ type: 'burst', color: '#FFFFFF' }), 'color', '/fx/blocks/0/color'],
    ['unknown palette name', blocks({ type: 'burst', color: '$hot' }), 'color', '/fx/blocks/0/color'],
    ['text too long', blocks({ type: 'banner', text: 'x'.repeat(61) }), 'text', '/fx/blocks/0/text'],
    ['empty text', blocks({ type: 'banner', text: '' }), 'text', '/fx/blocks/0/text'],
    ['control character in a text', blocks({ type: 'text', text: 'a\u{7}b' }), 'text', '/fx/blocks/0/text'],
    ['anchor of the wrong type', blocks({ type: 'burst', on: 5 }), 'type', '/fx/blocks/0/on'],
    ['anchor base not allowed', blocks({ type: 'dome', on: 'targets' }), 'anchor', '/fx/blocks/0/on', POINT_CIRCLE],
    ['unknown part', blocks({ type: 'burst', on: 'caster.knee' }), 'anchor', '/fx/blocks/0/on'],
    ['offset out of range', blocks({ type: 'burst', on: { at: 'caster', offset: [0, 61, 0] } }), 'range', '/fx/blocks/0/on/offset'],
    ['offset not three numbers', blocks({ type: 'burst', on: { at: 'caster', offset: [0, 1] } }), 'type', '/fx/blocks/0/on/offset'],
    ['unknown key in an anchor', blocks({ type: 'burst', on: { at: 'caster', offset: [0, 1, 0], turn: 1 } }), 'unknown-key', '/fx/blocks/0/on/turn'],
    ['targets without targets', blocks({ type: 'burst', on: 'targets' }), 'anchor', '/fx/blocks/0/on', POINT],
    ['a default of targets without targets', blocks({ type: 'react' }), 'anchor', '/fx/blocks/0', POINT],
    ['area without an area', blocks({ type: 'shape', on: 'area' }), 'anchor', '/fx/blocks/0/on', POINT],
    ['path for kind self', blocks({ type: 'burst', on: 'path' }), 'anchor', '/fx/blocks/0/on', SELF],
    ['a figure anchor on the ground', blocks({ type: 'aura', on: 'target' }), 'anchor', '/fx/blocks/0/on', POINT],
    ['"area" without an area', blocks({ type: 'burst', radius: 'area' }), 'target', '/fx/blocks/0/radius'],
    ['the aimed shape without an area', blocks({ type: 'area' }), 'target', '/fx/blocks/0'],
    ['inArea without an area', blocks({ type: 'particles', inArea: true }), 'target', '/fx/blocks/0/inArea'],
    ['a long impact flash', blocks({ type: 'flash', mode: 'impact' }), 'limit', '/fx/blocks/0/dur'],
    ['code block without effect', blocks({ type: 'code', dur: 3 }), 'missing', '/fx/blocks/0/effect'],
    ['unknown code effect', blocks({ type: 'code', effect: 'gate-rings' }), 'code', '/fx/blocks/0/effect'],
    ['code dur out of its range', blocks({ type: 'code', effect: 'gate-ring', dur: 31 }), 'range', '/fx/blocks/0/dur'],
    ['code params not an object', blocks({ type: 'code', effect: 'gate-ring', params: 3 }), 'type', '/fx/blocks/0/params'],
    ['unknown code parameter', blocks({ type: 'code', effect: 'gate-ring', params: { radios: 3 } }), 'unknown-key', '/fx/blocks/0/params/radios'],
    ['code parameter out of range', blocks({ type: 'code', effect: 'gate-ring', params: { count: 40 } }), 'range', '/fx/blocks/0/params/count'],
    ['code params too large', blocks({ type: 'code', effect: 'gate-ring', params: { color: '#ffffff', pad: 'x'.repeat(2100) } }), 'limit', '/fx/blocks/0/params'],
    ['unknown key of a code block', blocks({ type: 'code', effect: 'gate-ring', radius: 3 }), 'unknown-key', '/fx/blocks/0/radius'],
    ['reference to an unknown id', blocks({ type: 'shake', at: 'sht.hit' }, { type: 'projectile', id: 'shot' }), 'ref', '/fx/blocks/0/at'],
    ['reference to a missing event', blocks({ type: 'particles', id: 'charge' }, { type: 'shake', at: 'charge.hit' }), 'ref', '/fx/blocks/1/at'],
    ['a cycle', blocks({ type: 'shake', id: 'a', at: 'b.start' }, { type: 'flash', id: 'b', at: 'a.end' }), 'cycle', '/fx/blocks/0/at'],
    ['a start below zero', blocks({ type: 'shake', id: 'a', at: 0.1 }, { type: 'flash', at: 'a.start-0.3' }), 'range', '/fx/blocks/1/at'],
    ['a dash without relocate', blocks({ type: 'dash' }), 'target', '/fx/blocks/0'],
    ['relocate without a dash', blocks({ type: 'shake' }), 'target', '/fx/blocks', target('{"kind":"point","relocate":"caster"}')],
    ['two dashes', blocks({ type: 'dash' }, { type: 'dash', at: 1 }), 'target', '/fx/blocks/1', target('{"kind":"point","relocate":"caster"}')],
    ['three code blocks', blocks(...[0, 1, 2].map((at) => ({ type: 'code', effect: 'gate-ring', at }))), 'limit', '/fx/blocks', SELF],
  ];
  for (const [name, raw, code, path, t] of rows) {
    test(`${name}: [${code}] at ${path}`, () => {
      expectError(raw, code, path, t);
    });
  }

  test('steps 7 to 9 wait while the blocks themselves have errors', () => {
    const { out } = checkFx(blocks({ type: 'shake', at: 'nope.start' }, { type: 'burst', radius: 'big' }));
    assert.ok(out.some((i) => i.path === '/fx/blocks/1/radius'));
    assert.ok(!out.some((i) => i.code === 'ref'), 'no reference check yet');
  });

  test('a suggestion is offered for a close word, with the allowed values as hint', () => {
    const p = expectError(blocks({ type: 'projectile', sped: 2 }), 'unknown-key', '/fx/blocks/0/sped');
    assert.match(p.msg, /did you mean "spin"\?/);
    assert.match(p.hint ?? '', /from, to, dur/);
    assert.match(p.hint ?? '', /common: id, at/);
    const r = expectError(blocks({ type: 'shake', at: 'sht.hit' }, { type: 'projectile', id: 'shot' }), 'ref', '/fx/blocks/0/at');
    assert.match(r.msg, /did you mean "shot"\?/);
    assert.match(r.hint ?? '', /shot/);
    const far = expectError(blocks({ type: 'projectile', xyzzy: 2 }), 'unknown-key', '/fx/blocks/0/xyzzy');
    assert.doesNotMatch(far.msg, /did you mean/);
    const range = expectError(blocks({ type: 'projectile', dur: 9 }), 'range', '/fx/blocks/0/dur');
    assert.match(range.hint ?? '', /0\.05\.\.5 s \(default 0\.5\)/);
    const event = expectError(blocks({ type: 'particles', id: 'charge' }, { type: 'shake', at: 'charge.hit' }), 'ref', '/fx/blocks/1/at');
    assert.match(event.hint ?? '', /start, end/);
  });

  test('the size of the fx is LIMITS.fxBytes', () => {
    const pad = (n: number) => ({ blocks: [{ type: 'sound', note: 'x' }], palette: {}, pad: 'x'.repeat(n) });
    const { out } = checkFx(pad(LIMITS.fxBytes));
    assert.ok(out.some((i) => i.code === 'limit' && i.path === '/fx'));
  });
});

describe('validateFx: limits at their boundaries', () => {
  const sound = { type: 'sound', name: 'boom' };
  test('32 blocks pass, 33 do not', () => {
    const many = (n: number) => ({ blocks: [sound, ...Array.from({ length: n - 1 }, (_, i) => ({ type: 'shake', at: i / 2, dur: 0.1, power: 0.1 }))] });
    assert.deepEqual(errors(checkFx(many(32)).out), []);
    expectError(many(33), 'limit', '/fx/blocks');
  });
  test('8 palette colours pass, 9 do not', () => {
    const names = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, '#000000']));
    const use = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'burst', at: i, color: `$c${i}`, sparks: 0 }));
    assert.deepEqual(errors(checkFx({ palette: names(8), blocks: [sound, ...use(8)] }).out), []);
    expectError({ palette: names(9), blocks: [sound, ...use(9)] }, 'limit', '/fx/palette');
  });
  test('240 instances in the worst case pass, 241 do not', () => {
    const t = target('{"kind":"self","area":{"shape":"circle","radius":40}}');
    // 16 targets x 15 repeats = 240
    const fan = (repeat: number) => ({ type: 'text', on: 'targets', repeat, every: 0, stagger: 0, dur: 0.1 });
    assert.deepEqual(errors(checkFx({ blocks: [fan(15)] }, t).out), []);
    expectError({ blocks: [fan(15), { type: 'text', on: 'caster', dur: 0.1 }] }, 'limit', '/fx', t);
  });
  test('30 s in the worst case pass, longer does not', () => {
    assert.deepEqual(errors(checkFx({ blocks: [sound, { type: 'grade', at: 5, dur: 25 }] }).out), []);
    expectError({ blocks: [sound, { type: 'grade', at: 5.01, dur: 25 }] }, 'limit', '/fx');
  });
  test('60 draw calls at once pass, 61 do not', () => {
    // a beam with ends costs 3 draws
    const beams = (n: number) => Array.from({ length: n }, () => ({ type: 'beam' }));
    assert.deepEqual(errors(checkFx({ blocks: [sound, ...beams(20)] }, POINT_CIRCLE).out), []);
    expectError({ blocks: [sound, ...beams(20), { type: 'area', shape: 'circle' }] }, 'limit', '/fx', POINT_CIRCLE);
  });
  test('3000 particles at once pass, 3001 do not', () => {
    const clouds = (count: number) => [{ type: 'particles', count: 300, repeat: 10, every: 0 }, { type: 'particles', count, at: 0.5, dur: 0.1 }];
    assert.deepEqual(errors(checkFx({ blocks: [sound, { type: 'particles', count: 300, repeat: 10, every: 0 }] }).out), []);
    expectError({ blocks: [sound, ...clouds(1)] }, 'limit', '/fx');
  });
  test('more than 2 lights or 8 voices at once is a warning', () => {
    const lights = checkFx({ blocks: [sound, { type: 'light' }, { type: 'light' }, { type: 'light' }] });
    assert.deepEqual(errors(lights.out), []);
    assert.ok(warnings(lights.out).some((i) => i.code === 'limit' && /light/.test(i.msg)));
    const voices = checkFx({ blocks: [{ type: 'sound', name: 'boom', repeat: 9, every: 0 }] });
    assert.ok(warnings(voices.out).some((i) => i.code === 'limit' && /voice|sound/.test(i.msg)));
    assert.ok(voices.value);
  });
  test('3 bright flashes within a second pass, 4 do not; a weak one does not count', () => {
    const flashes = (ats: number[], power = 0.8) => ats.map((at) => ({ type: 'flash', at, dur: 0.1, power }));
    assert.deepEqual(errors(checkFx({ blocks: [sound, ...flashes([0, 0.3, 0.6, 1.0])] }).out), []);
    expectError({ blocks: [sound, ...flashes([0, 0.3, 0.6, 0.9])] }, 'limit', '/fx/blocks/4');
    assert.deepEqual(errors(checkFx({ blocks: [sound, ...flashes([0, 0.3, 0.6, 0.9], 0.3)] }).out), []);
  });
  test('an impact flash of 0.2 s passes, longer does not', () => {
    assert.deepEqual(errors(checkFx(blocks({ type: 'flash', mode: 'impact', dur: 0.2 })).out), []);
    expectError(blocks({ type: 'flash', mode: 'impact', dur: 0.21 }), 'limit', '/fx/blocks/0/dur');
  });
  test('6 s of shake in all pass, more does not', () => {
    const shakes = (last: number) => [{ type: 'shake', dur: 3 }, { type: 'shake', at: 4, dur: 2 }, { type: 'shake', at: 7, dur: last }];
    assert.deepEqual(errors(checkFx(blocks(...shakes(1))).out), []);
    expectError(blocks(...shakes(1.01)), 'limit', '/fx');
  });
  test('2 code blocks pass', () => {
    const self = target('{"kind":"self","area":{"shape":"circle","radius":40}}');
    assert.deepEqual(errors(checkFx(blocks({ type: 'code', effect: 'gate-ring' }, { type: 'code', effect: 'gate-ring', at: 1 }), self).out), []);
  });
});

describe('validateFx: warnings', () => {
  const rows: Array<[string, unknown, string, TargetSpec?]> = [
    ['a value equal to its default', blocks({ type: 'burst', radius: 5 }), '/fx/blocks/0/radius'],
    ['a common key equal to its default', blocks({ type: 'burst', repeat: 1 }), '/fx/blocks/0/repeat'],
    ['an id nobody refers to', blocks({ type: 'burst', id: 'boom' }), '/fx/blocks/0/id'],
    ['a palette colour never used', { palette: { hot: '#ff0000' }, blocks: [{ type: 'sound' }] }, '/fx/palette/hot'],
    ['stagger on a block that does not fan out', blocks({ type: 'burst', stagger: 0.1 }), '/fx/blocks/0/stagger'],
    ['every without repeat', blocks({ type: 'burst', every: 0.2 }), '/fx/blocks/0/every'],
    ['strikes that overlap', blocks({ type: 'strike' }, { type: 'strike', at: 0.2 }), '/fx/blocks/1'],
    ['a copy that drifts from its rhythm', blocks({ type: 'burst', id: 'b', repeat: 3, every: 0.1 }, { type: 'shake', at: 'b.start' }, { type: 'particles', at: 'b.start', repeat: 3, every: 0.2 }), '/fx/blocks/2/every'],
    ['a closed dome that hides everything', blocks({ type: 'dome', opacity: 0.95 }), '/fx/blocks/0/opacity', POINT_CIRCLE],
    ['a figurine hidden for long', blocks({ type: 'react', hide: true, dur: 1.2 }), '/fx/blocks/0/dur'],
    ['a figurine hidden again and again without a break', blocks({ type: 'react', hide: true, dur: 0.5, repeat: 3, every: 0.5 }), '/fx/blocks/0/repeat'],
    ['banners that overlap', blocks({ type: 'banner' }, { type: 'banner', at: 1, text: 'b' }), '/fx/blocks/1'],
    ['no sound at all', { blocks: [{ type: 'burst' }] }, '/fx'],
  ];
  for (const [name, raw, path, t] of rows) {
    test(`${name} at ${path}`, () => {
      const { value, out } = checkFx(raw, t ?? TOKEN);
      assert.deepEqual(errors(out), [], name);
      assert.ok(value, 'a warning does not refuse');
      assert.ok(warnings(out).some((i) => i.path === path), `expected a warning at ${path}, got ${JSON.stringify(out.map((i) => [i.path, i.msg]))}`);
    });
  }
});

test('a figurine hidden for a second, or in turns, is nothing to warn of', () => {
  for (const b of [{ type: 'react', hide: true, dur: 1 }, { type: 'react', dur: 3 }, { type: 'react', hide: true, dur: 0.4, repeat: 4, every: 0.8 }]) {
    assert.ok(!warnings(checkFx(blocks(b), TOKEN).out).some((i) => /hides the figures/.test(i.msg)), JSON.stringify(b));
  }
});

describe('renderReference', () => {
  test('names every block, parameter, sound and code effect, and the size limit of LIMITS', () => {
    const text = renderReference();
    assert.ok(text.startsWith('<!-- written by tools/abilities.mjs docs; do not edit -->\n'));
    assert.ok(text.endsWith('\n') && !text.endsWith('\n\n'));
    for (const [type, d] of Object.entries(BLOCKS as Record<string, BlockDesc>)) {
      assert.ok(text.includes(`### \`${type}\``), type);
      for (const key of Object.keys(d.params)) assert.ok(text.includes(`| \`${key}\` (`), `${type}.${key}`);
      assert.ok(text.includes(d.example), `${type} example`);
    }
    for (const id of Object.keys(CODE_FX)) assert.ok(text.includes(`### \`${id}\``), id);
    assert.ok(text.includes(`${LIMITS.fxBytes} bytes`));
    assert.equal(renderReference(), text);
  });
});

describe('the starter set', () => {
  for (const s of STARTER) {
    test(`${s.id} validates with no error and no warning`, () => {
      const t = checkTarget(s.target, s.range);
      assert.deepEqual(t.out, [], 'target');
      assert.ok(t.value);
      const f = checkFx(s.fx, t.value, s.range);
      assert.deepEqual(f.out, [], 'fx');
      assert.ok(f.value);
    });
  }
  test('together they use every block type', () => {
    const used = new Set(STARTER.flatMap((s) => (s.fx as { blocks: Array<{ type: string }> }).blocks.map((b) => b.type)));
    assert.deepEqual([...used].sort(), Object.keys(BLOCKS).sort());
  });
});
