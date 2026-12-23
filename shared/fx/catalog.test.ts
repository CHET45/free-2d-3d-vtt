import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FT as UNITS_FT } from '../units.ts';
import { BLOCKS, CATALOG_VERSION } from './catalog.ts';
import type { BlockType } from './catalog.ts';
import { CODE_FX, CODE_IDS } from './code-catalog.ts';
import { ANCHOR_CAPTIONS, PART_CAPTIONS } from './desc.ts';
import type { BlockDesc, CodeDesc, ParamDesc } from './desc.ts';
import { FT, FX_LIMITS } from './limits.ts';
import { RULES } from './rules.ts';
import type { RuleParams } from './rules.ts';
import type { FxBlock, FxSpec, Resolved } from './types.ts';
import { EASES, EASE_CAPTIONS, SOUNDS, SOUND_CAPTIONS, SOUND_LEN, STYLES, STYLE_CAPTIONS } from './vocab.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const blocks: Record<string, BlockDesc> = BLOCKS;
const effects: Record<string, CodeDesc> = CODE_FX;
const CYRILLIC = /\p{Script=Cyrillic}/u;

const russian = (s: string): boolean => s.length > 0 && s.trim() === s && CYRILLIC.test(s);
const english = (s: string): boolean => s.length > 0 && s.trim() === s && !CYRILLIC.test(s);

function allParams(): Array<[string, ParamDesc]> {
  const out: Array<[string, ParamDesc]> = [];
  for (const [type, b] of Object.entries(blocks)) for (const [key, p] of Object.entries(b.params)) out.push([`${type}.${key}`, p]);
  for (const [id, e] of Object.entries(effects)) for (const [key, p] of Object.entries(e.params)) out.push([`${id}.${key}`, p]);
  return out;
}

function sources(dir: string): Array<[file: string, text: string]> {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => {
      const file = join(e.parentPath, e.name);
      return [relative(ROOT, file), readFileSync(file, 'utf8')];
    });
}

function assertCaptions(where: string, options: readonly string[], captions: Readonly<Record<string, string>>): void {
  assert.deepEqual(Object.keys(captions).sort(), [...options].sort(), where);
  const texts = options.map((o) => captions[o]);
  // A caption is a button or list entry in the inspector, never a sentence.
  for (const t of texts) assert.ok(russian(t) && t.length <= 24, `${where}: «${t}»`);
  assert.equal(new Set(texts).size, texts.length, `${where}: two options read the same`);
}

test('every block, code effect and parameter has a Russian label and a one-line English description', () => {
  for (const [type, b] of Object.entries(blocks)) assert.ok(russian(b.label) && english(b.doc), type);
  for (const [id, e] of Object.entries(effects)) assert.ok(russian(e.label) && english(e.doc), id);
  for (const [where, p] of allParams()) {
    assert.ok(russian(p.label), `${where}: label`);
    assert.ok(english(p.doc) && !p.doc.includes('\n'), `${where}: doc`);
  }
});

test('defaults lie inside their ranges, options and allow-lists', () => {
  for (const [where, p] of allParams()) {
    switch (p.kind) {
      case 'num':
        assert.ok(p.min < p.max, where);
        if (p.int) assert.ok(Number.isInteger(p.min) && Number.isInteger(p.max), where);
        if (p.def !== null) assert.ok(p.def >= p.min && p.def <= p.max && (!p.int || Number.isInteger(p.def)), where);
        if (p.area) assert.equal(p.unit, 'ft', where);
        break;
      case 'enum':
        assert.ok(p.options.includes(p.def), where);
        assert.equal(new Set(p.options).size, p.options.length, where);
        break;
      case 'color':
        if (p.def !== null) assert.match(p.def, /^(#[0-9a-f]{6}|\$[a-z][a-z0-9]{0,11})$/, where);
        break;
      case 'text':
        assert.ok(p.min <= p.def.length && p.def.length <= p.max, where);
        break;
      case 'anchor':
        assert.ok(p.allow.includes(p.def), where);
        break;
      case 'bool':
        assert.equal(typeof p.def, 'boolean', where);
        break;
    }
  }
  for (const [id, e] of Object.entries(effects)) {
    const [def, min, max] = e.dur;
    assert.ok(min > 0 && min <= def && def <= max, id);
    for (const v of Object.values(e.cost)) assert.ok(Number.isInteger(v) && v >= 0, id);
  }
});

test('an automatic default says in its description what auto is', () => {
  for (const [where, p] of allParams()) {
    if ((p.kind === 'num' || p.kind === 'color') && p.def === null) assert.match(p.doc, /\bAuto\b/, where);
  }
});

test('every option value has its own short Russian caption', () => {
  for (const [where, p] of allParams()) if (p.kind === 'enum') assertCaptions(where, p.options, p.captions);
  assertCaptions('styles', STYLES, STYLE_CAPTIONS);
  assertCaptions('easings', EASES, EASE_CAPTIONS);
  assertCaptions('sounds', SOUNDS, SOUND_CAPTIONS);
  assertCaptions('anchor bases', Object.keys(ANCHOR_CAPTIONS), ANCHOR_CAPTIONS);
  assertCaptions('parts', Object.keys(PART_CAPTIONS), PART_CAPTIONS);
  for (const [where, p] of allParams()) {
    if (p.kind !== 'anchor') continue;
    for (const base of p.allow) assert.ok(base in ANCHOR_CAPTIONS, `${where}: ${base}`);
    assert.ok(p.part in PART_CAPTIONS, `${where}: ${p.part}`);
  }
});

test('RULES covers every block type, with hit exactly where the descriptor has one', () => {
  assert.deepEqual(Object.keys(RULES).sort(), Object.keys(blocks).sort());
  for (const [type, b] of Object.entries(blocks)) assert.equal(typeof RULES[type as BlockType].hit === 'function', b.hit, type);
});

test('the rules give a finite life, hit and cost for the defaults of every block', () => {
  const check = (where: string, type: BlockType, p: RuleParams): void => {
    const rule = RULES[type];
    const life = rule.life(p);
    assert.ok(Number.isFinite(life) && life >= 0, `${where}: life ${life}`);
    if (rule.hit) {
      const hit = rule.hit(p);
      assert.ok(Number.isFinite(hit) && hit >= 0 && hit <= life, `${where}: hit ${hit}`);
    }
    for (const v of Object.values(rule.cost(p))) assert.ok(Number.isInteger(v) && v >= 0, `${where}: cost`);
  };
  for (const [type, b] of Object.entries(blocks)) {
    if (type === 'code') continue;
    check(type, type as BlockType, Object.fromEntries(Object.entries(b.params).map(([key, d]) => [key, d.def])));
  }
  // The compiler fills a code block's dur from its effect's descriptor.
  for (const [id, e] of Object.entries(effects)) check(id, 'code', { dur: e.dur[0] });
});

test('every example is one JSON block of its own type, with keys that block takes', () => {
  const common = ['type', 'id', 'at', 'off', 'note'];
  for (const [type, b] of Object.entries(blocks)) {
    const example = JSON.parse(b.example) as Record<string, unknown>;
    assert.equal(example.type, type);
    const allowed = new Set([
      ...common, ...Object.keys(b.params),
      ...(b.multi ? ['repeat', 'every', 'stagger'] : []),
      ...(b.sfxAt === 'none' ? [] : ['sfx']),
      ...(type === 'code' ? ['effect', 'dur', 'params'] : []),
    ]);
    for (const key of Object.keys(example)) assert.ok(allowed.has(key), `${type}: ${key}`);
    if (type === 'code') assert.ok(String(example.effect) in effects, type);
  }
  for (const [id, e] of Object.entries(effects)) {
    const example = JSON.parse(e.example) as { type: string; effect: string; dur?: number; params?: Record<string, unknown> };
    assert.equal(example.type, 'code');
    assert.equal(example.effect, id);
    if (example.dur !== undefined) assert.ok(example.dur >= e.dur[1] && example.dur <= e.dur[2], id);
    for (const key of Object.keys(example.params ?? {})) assert.ok(key in e.params, `${id}: ${key}`);
  }
});

test('sounds, code effects, limits and the catalogue version are consistent', () => {
  assert.deepEqual(Object.keys(SOUND_LEN).sort(), [...SOUNDS].sort());
  for (const s of SOUNDS) assert.ok(SOUND_LEN[s] > 0, s);
  assert.deepEqual(CODE_IDS, Object.keys(CODE_FX));
  assert.equal(FT, UNITS_FT);
  for (const [key, v] of Object.entries(FX_LIMITS)) assert.ok(Number.isFinite(v) && v > 0, key);
  assert.ok(Number.isInteger(CATALOG_VERSION) && CATALOG_VERSION > 0);
});

// The expected errors below are the test, and only the server type check sees them: the root config leaves test files out.
test('the spec types are derived from the descriptors', () => {
  const list: FxBlock[] = [
    { type: 'projectile', id: 'shot', at: 0.5, dur: 0.45, shape: 'bolt', to: 'targets.head', sfx: 'whoosh' },
    { type: 'burst', at: 'shot.hit', radius: 'area', on: { at: 'point.feet', offset: [0, 0, 3] } },
    { type: 'code', effect: 'gate-ring', dur: 10, params: { radius: 'area', count: 12 } },
    // @ts-expect-error a size that is not a length of the aimed shape
    { type: 'projectile', size: 'area' },
    // @ts-expect-error an option the parameter does not have
    { type: 'projectile', shape: 'cube' },
    // @ts-expect-error a part that does not exist
    { type: 'beam', to: 'target.chest' },
    // @ts-expect-error a code effect that does not exist
    { type: 'code', effect: 'portal' },
  ];
  const spec: FxSpec = { palette: { main: '#7a5cff' }, blocks: list };
  const shake: Resolved<'shake'> = { dur: 0.4, power: 0.4, freq: 28, decay: true };
  assert.equal(spec.blocks.length, 7);
  assert.equal(shake.freq, 28);
});

test('the two marker words of the leak guard appear nowhere under shared, engine/fx and engine/table', () => {
  const words = ['reveal', 'trap'].map((w) => `${w}-`);
  const hits = ['shared', 'engine/fx', 'engine/table']
    .flatMap(sources)
    .filter(([, text]) => words.some((w) => text.toLowerCase().includes(w)))
    .map(([file]) => file);
  assert.deepEqual(hits, []);
});

test('code effects carry no Cyrillic text, since every one of them ships in the players\' bundle', () => {
  assert.deepEqual(sources('engine/fx/code').filter(([, text]) => CYRILLIC.test(text)).map(([file]) => file), []);
});

test('effects draw the same on every screen: nothing under engine/fx calls Math.random', () => {
  assert.deepEqual(sources('engine/fx').filter(([, text]) => text.includes('Math.random')).map(([file]) => file), []);
});

test('every module under engine/fx/code is a code effect of the catalogue, or its api, index or run', () => {
  const dir = join(ROOT, 'engine/fx/code');
  const own = new Set(['api.ts', 'index.ts', 'run.ts']);
  const modules = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !own.has(f)) : [];
  assert.deepEqual(modules.filter((f) => !(f.slice(0, -3) in CODE_FX)), []);
});
