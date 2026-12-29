import { PROTOCOL } from './protocol.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_COLOR, validateLook } from './figure.ts';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import type { SchemaHooks } from './hooks.ts';
import { textTag } from './ids.ts';
import type { Issue, IssueCode, Result } from './issue.ts';
import { LIMITS } from './limits.ts';
import { defaultCharacter, defaultSettings } from './model.ts';
import type { AssetId, Look } from './model.ts';
import type { Requests } from './protocol.ts';
import { mulberry32 } from './rng.ts';
import { printAbility, printCharacter, printSettings, printTable } from './stable-json.ts';
import {
  READ_LEGACY, abilityRoll, createReaders, decodeJsonText, parseAbilityFile, parseAssetIndex, parseCharacterFile, parseSettingsFile,
  parseTableFile, readHandshake,
} from './validate.ts';
import type { RefCtx } from './validate.ts';

// ── Helpers ──────────────────────────────────────────────────────────────────

const enc = (s: string) => new TextEncoder().encode(s);

function accepted<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`refused: ${JSON.stringify(r.issues)}`);
  return r.value;
}

function refused<T>(r: Result<T>): Issue[] {
  if (r.ok) assert.fail(`accepted: ${JSON.stringify(r.value)}`);
  assert.ok(r.issues.some((i) => i.level === 'error'), 'a refusal names at least one error');
  return r.issues;
}

function warningsOf<T>(r: Result<T>): Issue[] {
  if (!r.ok) assert.fail(`refused: ${JSON.stringify(r.issues)}`);
  return r.warnings;
}

function hasIssue(issues: Issue[], path: string, code: IssueCode, level: Issue['level'] = 'error'): void {
  const found = issues.some((i) => i.path === path && i.code === code && i.level === level);
  assert.ok(found, `no ${level} ${code} at "${path}" in ${JSON.stringify(issues)}`);
}

/** Every array and object inside a value. Walks with its own stack: a fuzzed value may nest deeply. */
function containers(value: unknown): Set<object> {
  const seen = new Set<object>();
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const v = pending.pop();
    if (typeof v !== 'object' || v === null || seen.has(v)) continue;
    seen.add(v);
    pending.push(...Object.values(v));
  }
  return seen;
}

function sharesNothing(input: unknown, output: unknown): boolean {
  const inside = containers(input);
  for (const c of containers(output)) if (inside.has(c)) return false;
  return true;
}

const KEYS = ['id', 'name', 'kind', 'set', 'op', 'at', 'p', 'look', 'vitals', 'hp', 'x', '__proto__', 'constructor', ''];
const STRINGS = ['', 'rin', 'Рин', 'pc', 'add', '#ffffff', '3fa9c1d2e4b5a6978812.webp', '\u{0}', 'a\u{202e}b', '\u{1f642}', 'x'.repeat(70)];

/** Any JSON value, small and deep enough to reach every branch of a reader. */
function randomJson(rnd: () => number, depth: number): unknown {
  const roll = rnd();
  if (depth <= 0 || roll < 0.35) {
    const kind = Math.floor(rnd() * 7);
    if (kind === 0) return null;
    if (kind === 1) return rnd() < 0.5;
    if (kind === 2) return Math.floor(rnd() * 200) - 100;
    if (kind === 3) return (rnd() - 0.5) * 10 ** (Math.floor(rnd() * 12) - 4);
    return STRINGS[Math.floor(rnd() * STRINGS.length)];
  }
  const size = Math.floor(rnd() * 5);
  if (roll < 0.6) return Array.from({ length: size }, () => randomJson(rnd, depth - 1));
  const out: Record<string, unknown> = {};
  for (let i = 0; i < size; i++) {
    Object.defineProperty(out, KEYS[Math.floor(rnd() * KEYS.length)], {
      value: randomJson(rnd, depth - 1), enumerable: true, writable: true, configurable: true,
    });
  }
  return out;
}

/** A copy of `value` with one member somewhere replaced by a random value. */
function mutate(value: unknown, rnd: () => number): unknown {
  const copy = JSON.parse(JSON.stringify(value)) as unknown;
  const holders: Array<Record<string, unknown> | unknown[]> = [];
  for (const c of containers(copy)) holders.push(c as Record<string, unknown> | unknown[]);
  const holder = holders[Math.floor(rnd() * holders.length)];
  const keys = Object.keys(holder);
  const replacement = randomJson(rnd, 2);
  if (keys.length === 0 || rnd() < 0.2) (holder as Record<string, unknown>)[KEYS[Math.floor(rnd() * KEYS.length)]] = replacement;
  else (holder as Record<string, unknown>)[keys[Math.floor(rnd() * keys.length)]] = replacement;
  return copy;
}

const NO_REFS: RefCtx = {};

// ── decodeJsonText ───────────────────────────────────────────────────────────

test('decodeJsonText reads an object out of UTF-8 bytes, with or without a byte order mark, with either line end', () => {
  const r = decodeJsonText(enc('{\r\n  "name": "Рин",\r\n  "v": 1\r\n}\r\n'), 1000);
  assert.deepEqual(accepted(r), { name: 'Рин', v: 1 });
  assert.deepEqual(warningsOf(r), []);
  assert.deepEqual(accepted(decodeJsonText(new Uint8Array([0xef, 0xbb, 0xbf, ...enc('{"a": 1}')]), 100)), { a: 1 });
});

test('a file over the size cap is refused before it is read', () => {
  const text = '{"a": "' + 'x'.repeat(100) + '"}';
  assert.deepEqual(accepted(decodeJsonText(enc(text), enc(text).length)), { a: 'x'.repeat(100) });
  const issues = refused(decodeJsonText(enc(text), enc(text).length - 1));
  hasIssue(issues, '', 'size');
  // the cap counts bytes, not characters
  const cyrillic = '{"a": "ё"}';
  refused(decodeJsonText(enc(cyrillic), cyrillic.length));
});

test('a file in UTF-16 or in an old code page gets the exact text that says so', () => {
  const utf16le = new Uint8Array([0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00]);
  const utf16be = new Uint8Array([0xfe, 0xff, 0x00, 0x7b, 0x00, 0x7d]);
  for (const bytes of [utf16le, utf16be]) {
    const [issue] = refused(decodeJsonText(bytes, 100));
    assert.deepEqual([issue.path, issue.code, issue.msg], ['', 'encoding', 'файл в UTF-16, сохраните как UTF-8']);
  }
  // "Рин" in Windows-1251
  const cp1251 = new Uint8Array([...enc('{"name": "'), 0xd0, 0xe8, 0xed, ...enc('"}')]);
  const [issue] = refused(decodeJsonText(cp1251, 100));
  assert.deepEqual([issue.path, issue.code, issue.msg], ['', 'encoding', 'файл не в UTF-8']);
});

test('a syntax error names its line and column in Russian, and the words of the JSON parser go to the hint', () => {
  const [issue, ...rest] = refused(decodeJsonText(enc('{\n  "a": 1\n  "b": 2\n}'), 100));
  assert.deepEqual(rest, []);
  assert.deepEqual([issue.path, issue.code, issue.level, issue.line, issue.col], ['', 'syntax', 'error', 3, 3]);
  assert.equal(issue.msg, 'ошибка JSON в строке 3, столбце 3');
  assert.match(issue.hint ?? '', /Expected/);
});

test('an empty file and a file that breaks off are syntax errors where they end', () => {
  const empty = refused(decodeJsonText(enc(''), 100))[0];
  assert.deepEqual([empty.code, empty.line, empty.col], ['syntax', 1, 1]);
  const cut = refused(decodeJsonText(enc('{\n  "a": [1, 2'), 100))[0];
  assert.deepEqual([cut.code, cut.line, cut.col], ['syntax', 2, 13]);
  const marked = refused(decodeJsonText(new Uint8Array([0xef, 0xbb, 0xbf, ...enc('{"a" 1}')]), 100))[0];
  assert.deepEqual([marked.code, marked.line, marked.col], ['syntax', 1, 6]);
});

test('a second byte order mark is a syntax error at the very start', () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, ...enc('{"a": 1}')]);
  const [issue, ...rest] = refused(decodeJsonText(bytes, 100));
  assert.deepEqual(rest, []);
  assert.deepEqual([issue.code, issue.line, issue.col, issue.msg], ['syntax', 1, 1, 'ошибка JSON в строке 1, столбце 1']);
});

test('a key written twice in one object is a syntax error at its second spelling', () => {
  const [issue] = refused(decodeJsonText(enc('{\n  "hp": 10,\n  "hpMax": 12,\n  "hp": 7\n}'), 100));
  assert.deepEqual([issue.path, issue.code, issue.line, issue.col], ['', 'syntax', 4, 3]);
  assert.ok(issue.msg.includes('hp'), issue.msg);
  // the same key in two objects is no repeat
  accepted(decodeJsonText(enc('{ "a": { "id": 1 }, "b": { "id": 2 } }'), 100));
});

test('the top of a file is an object', () => {
  for (const text of ['[]', '5', '"rin"', 'null', 'true', '[{"name": "Рин"}]']) {
    const [issue] = refused(decodeJsonText(enc(text), 100));
    assert.deepEqual([issue.path, issue.code], ['', 'type'], text);
  }
});

test('the keys __proto__, constructor and prototype are refused at any depth, with their pointers', () => {
  hasIssue(refused(decodeJsonText(enc('{"__proto__": {}}'), 100)), '/__proto__', 'unknown-key');
  hasIssue(refused(decodeJsonText(enc('{"a": [{"constructor": 1}]}'), 100)), '/a/0/constructor', 'unknown-key');
  hasIssue(refused(decodeJsonText(enc('{"b": {"x/y": {"prototype": null}}}'), 100)), '/b/x~1y/prototype', 'unknown-key');
  accepted(decodeJsonText(enc('{"Constructor": 1, "__proto": 2, "prototypes": 3, "a": "__proto__"}'), 100));
});

test('a document nested a hundred thousand levels deep is decoded without running out of stack', () => {
  const depth = 100_000;
  const deep = '{"a":'.repeat(depth) + '1' + '}'.repeat(depth);
  assert.ok(decodeJsonText(enc(deep), 10_000_000).ok);
  const poisoned = '{"a":'.repeat(depth) + '{"__proto__":1}' + '}'.repeat(depth);
  const [issue] = refused(decodeJsonText(enc(poisoned), 10_000_000));
  assert.equal(issue.path, '/a'.repeat(depth) + '/__proto__');
});

// ── Character files ──────────────────────────────────────────────────────────

const RIN_TEXT = `{
  "v": 2,
  "id": "rin",
  "kind": "pc",
  "unique": true,
  "owner": "Катя",
  "name": "Рин",
  "subtitle": "1 ур., джаггернаут",
  "portrait": "3fa9c1d2e4b5a6978812.webp",
  "look": { "kind": "standee", "color": "#c8644a", "scale": 1, "figure": null, "image": null, "model": null, "standee": null, "modelYaw": 0 },
  "stats": [16, 14, 15, 10, 12, 8],
  "defense": 15,
  "speed": 30,
  "vitals": {
    "hp": 12, "hpMax": 12, "hpTemp": 0,
    "counters": [{ "id": "c8d1e2f3a4b5", "name": "Проклятая энергия", "cur": 4, "max": 4, "reset": "long", "pinned": true }]
  },
  "notes": "строка 1\\nстрока 2",
  "gmNotes": "",
  "abilities": ["divergent-fist"],
  "level": 2,
  "class": "Джаггернаут",
  "origin": "человек",
  "profession": "студент",
  "ceAbility": 4,
  "saves": [1, 0, 1, 0, 0, 0],
  "skills": { "athletics": 1, "arcana": 2 },
  "customSkills": [{ "id": "driving", "name": "Вождение", "stat": 1, "prof": 1 }],
  "overrides": { "defense": 15, "skill.arcana": 7, "hit.fist": 6 },
  "conditions": [{ "id": "poisoned", "n": null, "rounds": null }, { "id": "stunned", "n": null, "rounds": { "left": 1, "of": 2 } }],
  "deathSaves": { "ok": 1, "fail": 0 },
  "attacks": [{
    "id": "fist", "name": "Кулак", "stat": 0, "prof": true, "hit": 0, "damage": "1d6+3", "range": "5 фт", "note": "",
    "bonuses": [{ "to": "hit", "ref": null, "n": 1, "stat": null }]
  }],
  "features": [{
    "id": "alert", "name": "Бдительный", "source": "feat", "when": "passive", "text": "строка", "counter": null,
    "bonuses": [{ "to": "initiative", "ref": null, "n": 5, "stat": null }]
  }],
  "sections": [{ "id": "own", "title": "Своё", "rows": [{ "id": "r1", "label": "Число", "kind": "number", "n": 3 }] }],
  "wealth": 3,
  "bio": [{ "id": "backstory", "title": "Предыстория", "text": "текст", "vis": "gm" }],
  "dice": { "body": "#112233", "digits": "#ffffff", "material": "metal" },
  "bar": { "rows": 1, "cols": 6, "cells": [{ "kind": "technique", "id": "divergent-fist" }, null, { "kind": "roll", "roll": "skill.arcana" }] },
  "records": {
    "people": [{
      "id": "nazar", "name": "Назар", "portrait": null, "char": null, "who": "маг", "attitude": "ally", "met": "порт",
      "session": 3, "notes": "", "tags": ["УСД"], "vis": "party"
    }],
    "diary": [{ "id": "s3", "session": 3, "date": "2026-11-15", "title": "Сессия 3", "text": "", "quick": [{ "at": 1794510000000, "text": "строка" }], "vis": "me", "by": "катя" }],
    "inventory": {
      "vis": { "катя": "gm" },
      "items": [{
        "id": "vest", "name": "Бронежилет", "qty": 1, "where": "body", "worn": true, "note": "заметка", "bonuses": [], "attack": null,
        "ability": null, "counter": "c8d1e2f3a4b5", "by": "катя"
      }]
    },
    "pages": [{ "id": "notes", "title": "Заметки", "text": "текст", "vis": "gm" }]
  }
}`;
const rin = () => JSON.parse(RIN_TEXT) as Record<string, unknown>;
const rinWith = (edit: (raw: any) => void) => {
  const raw = rin();
  edit(raw);
  return raw;
};
const parseRin = (raw: unknown, ctx: RefCtx = NO_REFS, hooks: SchemaHooks = PERMISSIVE_HOOKS) => parseCharacterFile(raw, 'rin', hooks, ctx);

const defaultLookValue = (): Look => {
  const look = validateLook({}, '', []);
  assert.ok(look);
  return look;
};

test('the smallest character file gets every default', () => {
  const npc = parseCharacterFile({ kind: 'npc', name: 'Болотник 2 яруса' }, 'curse-2', PERMISSIVE_HOOKS);
  assert.deepEqual(accepted(npc), defaultCharacter('curse-2', 'npc', 'Болотник 2 яруса', null, defaultLookValue()));
  assert.deepEqual(warningsOf(npc), []);
  const pc = accepted(parseCharacterFile({ kind: 'pc', name: 'Рин' }, 'rin', PERMISSIVE_HOOKS));
  assert.equal(pc.unique, true);
});

test('a full character file comes back as it was written, without its version, known keys in their order', () => {
  const r = parseRin(rin());
  const expected = rin();
  delete expected.v;
  assert.deepEqual(accepted(r), expected);
  assert.deepEqual(warningsOf(r), []);
  assert.deepEqual(Object.keys(accepted(r)), Object.keys(expected));
  assert.ok(sharesNothing(rin(), accepted(r)));
});

test('the id of a character file is optional, must equal the file name when present, and is always set', () => {
  assert.equal(accepted(parseRin(rinWith((r) => { delete r.id; }))).id, 'rin');
  const [issue] = refused(parseRin(rinWith((r) => { r.id = 'yuki'; })));
  assert.deepEqual([issue.path, issue.code, issue.msg], ['/id', 'id-mismatch', 'id не совпадает с именем файла']);
});

test('kind and name are required, and a value that is not an object is refused', () => {
  const issues = refused(parseCharacterFile({}, 'x', PERMISSIVE_HOOKS));
  hasIssue(issues, '/kind', 'missing');
  hasIssue(issues, '/name', 'missing');
  hasIssue(refused(parseCharacterFile({ kind: 'boss', name: 'x' }, 'x', PERMISSIVE_HOOKS)), '/kind', 'format');
  for (const raw of [null, [], 'rin', 5]) hasIssue(refused(parseCharacterFile(raw, 'x', PERMISSIVE_HOOKS)), '', 'type');
});

test('a player character is always unique; an NPC may be either', () => {
  hasIssue(refused(parseRin(rinWith((r) => { r.unique = false; }))), '/unique', 'invariant');
  assert.equal(accepted(parseCharacterFile({ kind: 'npc', name: 'x', unique: true }, 'x', PERMISSIVE_HOOKS)).unique, true);
  assert.equal(accepted(parseCharacterFile({ kind: 'npc', name: 'x', unique: false }, 'x', PERMISSIVE_HOOKS)).unique, false);
});

test('the owner is stored cleaned; an empty, reserved or cut name is an error', () => {
  assert.equal(accepted(parseRin(rinWith((r) => { r.owner = '  Катя\u{200b} '; }))).owner, 'Катя');
  assert.equal(accepted(parseRin(rinWith((r) => { r.owner = null; }))).owner, null);
  for (const owner of ['', '   ', 'gm', 'Ведущий', '<>']) hasIssue(refused(parseRin(rinWith((r) => { r.owner = owner; }))), '/owner', 'format');
  hasIssue(refused(parseRin(rinWith((r) => { r.owner = 'К'.repeat(25); }))), '/owner', 'length');
  hasIssue(refused(parseRin(rinWith((r) => { r.owner = 5; }))), '/owner', 'type');
});

test('sheet numbers are whole and within their ranges; nothing is coerced', () => {
  const cases: Array<[(r: any) => void, string, IssueCode]> = [
    [(r) => { r.stats = [16, 14]; }, '/stats', 'count'],
    [(r) => { r.stats = [16, 1.5, 15, 10, 12, 8]; }, '/stats/1', 'type'],
    [(r) => { r.stats = [16, 14, 15, 100, 12, 8]; }, '/stats/3', 'range'],
    [(r) => { r.stats = '16 14 15 10 12 8'; }, '/stats', 'type'],
    [(r) => { r.defense = -1; }, '/defense', 'range'],
    [(r) => { r.speed = '30'; }, '/speed', 'type'],
    [(r) => { r.nightSight = -5; }, '/nightSight', 'range'],
    [(r) => { r.vitals.hp = 1.5; }, '/vitals/hp', 'type'],
    [(r) => { r.vitals.hpTemp = -1; }, '/vitals/hpTemp', 'range'],
    [(r) => { r.vitals.hpMax = 100_000; }, '/vitals/hpMax', 'range'],
    [(r) => { r.vitals.counters[0].cur = 1_000_000; }, '/vitals/counters/0/cur', 'range'],
  ];
  for (const [edit, path, code] of cases) hasIssue(refused(parseRin(rinWith(edit))), path, code);
});

test('vitals take their defaults member by member; counters need an id and a name and keep their ids apart', () => {
  const partial = accepted(parseRin(rinWith((r) => { r.vitals = { hp: 3 }; })));
  assert.deepEqual(partial.vitals, { hp: 3, hpMax: 10, hpTemp: 0, counters: [] });
  const counter = accepted(parseRin(rinWith((r) => { r.vitals.counters = [{ id: 'ce', name: 'ПЭ' }]; })));
  assert.deepEqual(counter.vitals.counters, [{ id: 'ce', name: 'ПЭ', cur: 0, max: null, reset: 'none', pinned: true }]);
  const twice = { id: 'ce', name: 'ПЭ', cur: 1, max: 4 };
  hasIssue(refused(parseRin(rinWith((r) => { r.vitals.counters = [twice, { ...twice }]; }))), '/vitals/counters/1/id', 'invariant');
  hasIssue(refused(parseRin(rinWith((r) => { r.vitals.counters = [{ name: 'ПЭ' }]; }))), '/vitals/counters/0/id', 'missing');
  hasIssue(refused(parseRin(rinWith((r) => { r.vitals.counters = [{ id: 'ce' }]; }))), '/vitals/counters/0/name', 'missing');
  const many = Array.from({ length: LIMITS.counters + 1 }, (_, i) => ({ id: `c${i}`, name: 'x' }));
  hasIssue(refused(parseRin(rinWith((r) => { r.vitals.counters = many; }))), '/vitals/counters', 'count');
  accepted(parseRin(rinWith((r) => { r.vitals.counters = many.slice(1); })));
});

test('the abilities of a sheet are ids without repeats, at most forty', () => {
  hasIssue(refused(parseRin(rinWith((r) => { r.abilities = ['a', 'a']; }))), '/abilities/1', 'invariant');
  hasIssue(refused(parseRin(rinWith((r) => { r.abilities = ['Fire Ball']; }))), '/abilities/0', 'format');
  const many = Array.from({ length: LIMITS.abilitiesPerChar + 1 }, (_, i) => `a${i}`);
  hasIssue(refused(parseRin(rinWith((r) => { r.abilities = many; }))), '/abilities', 'count');
});

test('a file that names an asset or an ability nobody has gets warnings, not errors', () => {
  const ctx: RefCtx = { asset: () => null, ability: (id) => id !== 'divergent-fist' };
  const raw = rinWith((r) => { r.look.image = 'aaaaaaaaaaaaaaaaaaaa.png'; });
  const warnings = warningsOf(parseRin(raw, ctx));
  hasIssue(warnings, '/portrait', 'ref', 'warn');
  hasIssue(warnings, '/look/image', 'ref', 'warn');
  hasIssue(warnings, '/abilities/0', 'ref', 'warn');
  const known: RefCtx = { asset: (id) => (id.endsWith('.glb') ? 'model' : 'image'), ability: () => true };
  assert.deepEqual(warningsOf(parseRin(raw, known)), []);
  hasIssue(refused(parseRin(rinWith((r) => { r.portrait = 'aaaaaaaaaaaaaaaaaaaa.glb'; }))), '/portrait', 'format');
});

/** Hooks that note what was asked of them. */
function spying(over: Partial<SchemaHooks> = {}): { hooks: SchemaHooks; calls: string[] } {
  const calls: string[] = [];
  const hooks: SchemaHooks = {
    ...PERMISSIVE_HOOKS,
    look: (raw, path, out) => {
      calls.push(`look ${path}`);
      return PERMISSIVE_HOOKS.look(raw, path, out);
    },
    target: (raw, range, path, out) => {
      calls.push(`target ${range}`);
      return PERMISSIVE_HOOKS.target(raw, range, path, out);
    },
    fx: (raw, ability, path, out) => {
      calls.push(`fx ${ability.range}`);
      return PERMISSIVE_HOOKS.fx(raw, ability, path, out);
    },
    ...over,
  };
  return { hooks, calls };
}

const throwing = () => {
  throw new Error('broken validator');
};

test('the look goes through its hook, under the byte cap; what the hook says keeps its paths', () => {
  hasIssue(refused(parseRin(rinWith((r) => { r.look.kind = 'nope'; }))), '/look/kind', 'format');
  hasIssue(refused(parseRin(rinWith((r) => { r.look = 'standee'; }))), '/look', 'type');
  const spy = spying();
  const big = rinWith((r) => { r.look.figure = { parts: 'x'.repeat(LIMITS.lookBytes) }; });
  hasIssue(refused(parseRin(big, NO_REFS, spy.hooks)), '/look', 'size');
  assert.deepEqual(spy.calls, []);
  const model = warningsOf(parseRin(rinWith((r) => { r.look.kind = 'model'; })));
  hasIssue(model, '/look/model', 'missing', 'warn');
});

test('a hook that throws, or fails without saying why, is a hook issue on its path', () => {
  const thrown = refused(parseRin(rin(), NO_REFS, { ...PERMISSIVE_HOOKS, look: throwing }));
  const issue = thrown.find((i) => i.code === 'hook');
  assert.ok(issue);
  assert.deepEqual([issue.path, issue.msg], ['/look', 'внутренняя ошибка проверки']);
  hasIssue(refused(parseRin(rin(), NO_REFS, { ...PERMISSIVE_HOOKS, look: () => null })), '/look', 'hook');
  // without a look in the file the hook still makes the default one
  hasIssue(refused(parseRin(rinWith((r) => { delete r.look; }), NO_REFS, { ...PERMISSIVE_HOOKS, look: throwing })), '/look', 'hook');
});

test('unknown keys are kept, as copies, at every level of a character file, and each is a warning', () => {
  const raw = rinWith((r) => {
    r.extra = { nested: [1, 2] };
    r.vitals.note = 'x';
    r.vitals.counters[0].color = '#ffffff';
  });
  const r = parseRin(raw);
  const c = accepted(r) as unknown as Record<string, any>;
  assert.deepEqual(c.extra, { nested: [1, 2] });
  assert.equal(c.vitals.note, 'x');
  assert.equal(c.vitals.counters[0].color, '#ffffff');
  assert.equal(Object.keys(c).at(-1), 'extra');
  assert.ok(sharesNothing(raw, c));
  const warnings = warningsOf(r);
  for (const path of ['/extra', '/vitals/note', '/vitals/counters/0/color']) hasIssue(warnings, path, 'unknown-key', 'warn');
  assert.ok(warnings.every((w) => w.msg === 'неизвестное поле (сохранится как есть)'));
  // the version key is the file's, never an unknown key
  assert.ok(!warnings.some((w) => w.path === '/v'));
});

test('texts are cleaned one way everywhere: composed, without controls; notes keep their lines; nothing is cut', () => {
  const c = accepted(parseRin(rinWith((r) => {
    r.name = 'Ре\u{301}н\u{7}';
    r.subtitle = 'первая\nвторая';
    r.notes = 'a\r\nb\tc\u{202e}';
  })));
  assert.equal(c.name, 'Ре\u{301}н'.normalize('NFC'));
  assert.equal(c.subtitle, 'первая вторая');
  assert.equal(c.notes, 'a\nb\tc');
  hasIssue(refused(parseRin(rinWith((r) => { r.name = 'Р'.repeat(LIMITS.charName + 1); }))), '/name', 'length');
  hasIssue(refused(parseRin(rinWith((r) => { r.name = ' \t '; }))), '/name', 'length');
});

// ── Ability files ────────────────────────────────────────────────────────────

// The starter ability "cursed-strike", with the version key of the table.
const STRIKE_TEXT = `{
  "v": 1,
  "id": "cursed-strike",
  "name": "Усиленный удар",
  "status": "draft",
  "remarks": [],
  "icon": { "glyph": "拳", "color": "#4aa3ff" },
  "description": "Удар рукой, напитанной проклятой энергией. Одна цель в рукопашной.",
  "source": "стартовый набор: самый короткий полезный пример, рукопашный удар",
  "gmNotes": "",
  "cost": "действие",
  "range": 5,
  "target": { "kind": "token" },
  "fx": {
    "blocks": [
      { "type": "aura", "dur": 0.7, "motes": 6 },
      { "type": "strike", "id": "punch", "at": 0.25, "sfx": "thud" },
      { "type": "burst", "at": "punch.hit", "dur": 0.35, "shape": "star", "radius": 3 },
      { "type": "react", "at": "punch.hit" },
      { "type": "shake", "at": "punch.hit", "dur": 0.25, "power": 0.3 }
    ]
  }
}`;
const strike = () => JSON.parse(STRIKE_TEXT) as Record<string, any>;
const strikeWith = (edit: (raw: any) => void) => {
  const raw = strike();
  edit(raw);
  return raw;
};
const parseStrike = (raw: unknown, hooks: SchemaHooks = PERMISSIVE_HOOKS) => parseAbilityFile(raw, 'cursed-strike', hooks);

test('the smallest ability file is a name, a target and an fx; the rest takes defaults, and no description is a warning', () => {
  const s = strike();
  const r = parseAbilityFile({ name: 'Удар', target: s.target, fx: s.fx }, 'punch', PERMISSIVE_HOOKS);
  assert.deepEqual(accepted(r), {
    id: 'punch', name: 'Удар', status: 'draft', remarks: [], icon: { glyph: '✦', color: DEFAULT_COLOR }, description: '',
    source: null, gmNotes: '', cost: '', range: null, target: s.target, fx: s.fx,
  });
  assert.ok(!('approvedTag' in accepted(r)));
  const warnings = warningsOf(r);
  hasIssue(warnings, '/description', 'missing', 'warn');
  assert.equal(warnings[0].msg, 'нет описания для игроков');
});

test('the starter ability comes back as written, without its version', () => {
  const expected = strike();
  delete expected.v;
  const r = parseStrike(strike());
  assert.deepEqual(accepted(r), expected);
  assert.deepEqual(warningsOf(r), []);
  assert.ok(sharesNothing(strike(), accepted(r)));
});

test('castBy: "gm" marks an ability only the GM casts; any other value is refused', () => {
  assert.equal(accepted(parseStrike({ ...strike(), castBy: 'gm' })).castBy, 'gm');
  assert.ok(!('castBy' in accepted(parseStrike(strike()))));
  hasIssue(refused(parseStrike({ ...strike(), castBy: 'player' })), '/castBy', 'format');
});

test('range is read first, the target only with a valid range, the fx only against a valid target', () => {
  const ok = spying();
  accepted(parseStrike(strike(), ok.hooks));
  assert.deepEqual(ok.calls, ['target 5', 'fx 5']);

  const noRange = spying();
  accepted(parseStrike(strikeWith((r) => { delete r.range; }), noRange.hooks));
  assert.deepEqual(noRange.calls, ['target null', 'fx null']);

  const badRange = spying();
  hasIssue(refused(parseStrike(strikeWith((r) => { r.range = 'melee'; }), badRange.hooks)), '/range', 'type');
  assert.deepEqual(badRange.calls, []);
  hasIssue(refused(parseStrike(strikeWith((r) => { r.range = LIMITS.range[1] + 1; }))), '/range', 'range');

  const badTarget = spying({
    target: (_raw, _range, path, out) => {
      out.push({ path: `${path}/kind`, code: 'enum', msg: 'unknown kind', level: 'error' });
      return null;
    },
  });
  hasIssue(refused(parseStrike(strike(), badTarget.hooks)), '/target/kind', 'enum');
  assert.deepEqual(badTarget.calls, []);
});

test('target and fx: JSON objects within their byte caps, both required; a throwing hook is a hook issue', () => {
  hasIssue(refused(parseStrike(strikeWith((r) => { r.target = 'token'; }))), '/target', 'type');
  hasIssue(refused(parseStrike(strikeWith((r) => { r.target = { kind: 'token', pad: 'x'.repeat(LIMITS.targetBytes) }; }))), '/target', 'size');
  hasIssue(refused(parseStrike(strikeWith((r) => { r.fx = { blocks: [], pad: 'x'.repeat(LIMITS.fxBytes) }; }))), '/fx', 'size');
  hasIssue(refused(parseStrike(strikeWith((r) => { delete r.target; }))), '/target', 'missing');
  hasIssue(refused(parseStrike(strikeWith((r) => { delete r.fx; }))), '/fx', 'missing');
  hasIssue(refused(parseStrike(strike(), { ...PERMISSIVE_HOOKS, fx: throwing })), '/fx', 'hook');
  hasIssue(refused(parseStrike(strike(), { ...PERMISSIVE_HOOKS, target: () => null })), '/target', 'hook');
});

test('remarks: a positive whole time, unique within the ability; text, done, moment, block and reply as the model says', () => {
  const remark = { at: 1794510000000, text: 'Сделай удар резче\nи громче', done: true, t: 0.95, block: 'punch', reply: 'dur 0.5 → 0.8' };
  const back = accepted(parseStrike(strikeWith((r) => { r.remarks = [remark, { at: 1794510000001, text: 'Звук позже', block: 3 }]; })));
  assert.deepEqual(back.remarks, [remark, { at: 1794510000001, text: 'Звук позже', done: false, block: 3 }]);
  assert.deepEqual(Object.keys(back.remarks[0]), ['at', 'text', 'done', 't', 'block', 'reply']);
  const cases: Array<[unknown, string, IssueCode]> = [
    [{ ...remark, at: 0 }, '/remarks/0/at', 'range'],
    [{ ...remark, at: 1.5 }, '/remarks/0/at', 'type'],
    [{ ...remark, text: '' }, '/remarks/0/text', 'length'],
    [{ ...remark, text: 'x'.repeat(LIMITS.remarkText + 1) }, '/remarks/0/text', 'length'],
    [{ ...remark, done: 'yes' }, '/remarks/0/done', 'type'],
    [{ ...remark, t: 61 }, '/remarks/0/t', 'range'],
    [{ ...remark, block: 32 }, '/remarks/0/block', 'range'],
    [{ ...remark, block: 'x'.repeat(25) }, '/remarks/0/block', 'length'],
    [{ ...remark, block: true }, '/remarks/0/block', 'type'],
    [{ text: 'без времени' }, '/remarks/0/at', 'missing'],
  ];
  for (const [bad, path, code] of cases) hasIssue(refused(parseStrike(strikeWith((r) => { r.remarks = [bad]; }))), path, code);
  hasIssue(refused(parseStrike(strikeWith((r) => { r.remarks = [remark, { ...remark }]; }))), '/remarks/1/at', 'invariant');
  const many = Array.from({ length: LIMITS.remarks + 1 }, (_, i) => ({ at: i + 1, text: 'x' }));
  hasIssue(refused(parseStrike(strikeWith((r) => { r.remarks = many; }))), '/remarks', 'count');
});

test('status, approval tag, icon, source and cost of an ability', () => {
  hasIssue(refused(parseStrike(strikeWith((r) => { r.status = 'changed'; }))), '/status', 'format');
  const tagged = accepted(parseStrike(strikeWith((r) => { r.status = 'approved'; r.approvedTag = '9f3c1a7b02d4e6f8'; })));
  assert.equal(tagged.approvedTag, '9f3c1a7b02d4e6f8');
  hasIssue(refused(parseStrike(strikeWith((r) => { r.approvedTag = 'abc'; }))), '/approvedTag', 'format');
  assert.deepEqual(accepted(parseStrike(strikeWith((r) => { r.icon = { color: '#FFFFFF' }; }))).icon, { glyph: '✦', color: '#ffffff' });
  hasIssue(refused(parseStrike(strikeWith((r) => { r.icon.glyph = 'x'.repeat(LIMITS.glyph + 1); }))), '/icon/glyph', 'length');
  hasIssue(refused(parseStrike(strikeWith((r) => { r.icon.color = 'blue'; }))), '/icon/color', 'format');
  const drawn = accepted(parseStrike(strikeWith((r) => { r.icon.frame = 'curse'; r.icon.svg = "<circle cx='32' cy='32' r='9'/>"; }))).icon;
  assert.deepEqual(drawn, { glyph: '拳', color: '#4aa3ff', frame: 'curse', svg: "<circle cx='32' cy='32' r='9'/>" });
  hasIssue(refused(parseStrike(strikeWith((r) => { r.icon.frame = 'boss'; }))), '/icon/frame', 'format');
  hasIssue(refused(parseStrike(strikeWith((r) => { r.icon.svg = '<script>x</script>'; }))), '/icon/svg', 'format');
  hasIssue(refused(parseStrike(strikeWith((r) => { r.icon.svg = 7; }))), '/icon/svg', 'type');
  assert.equal(accepted(parseStrike(strikeWith((r) => { r.source = null; }))).source, null);
  hasIssue(refused(parseStrike(strikeWith((r) => { r.source = 'x'.repeat(LIMITS.source + 1); }))), '/source', 'length');
  hasIssue(refused(parseStrike(strikeWith((r) => { r.cost = 3; }))), '/cost', 'type');
  hasIssue(refused(parseStrike(strikeWith((r) => { r.name = ''; }))), '/name', 'length');
  assert.equal(warningsOf(parseStrike(strikeWith((r) => { r.description = ''; })))[0].path, '/description');
});

test('unknown keys of an ability are kept and reported, at the top and inside remarks and the icon', () => {
  const raw = strikeWith((r) => {
    r.later = 'kept';
    r.icon.size = 2;
    r.remarks = [{ at: 5, text: 'x', done: false, mood: 'ok' }];
  });
  const r = parseStrike(raw);
  const a = accepted(r) as unknown as Record<string, any>;
  assert.equal(a.later, 'kept');
  assert.equal(a.icon.size, 2);
  assert.equal(a.remarks[0].mood, 'ok');
  for (const path of ['/later', '/icon/size', '/remarks/0/mood']) hasIssue(warningsOf(r), path, 'unknown-key', 'warn');
});

// ── Settings, table, asset index ─────────────────────────────────────────────

test('campaign settings: every member has its default; six labels; the policy switch by switch', () => {
  const { session: _newCampaignSession, ...legacyDefaults } = defaultSettings();
  assert.deepEqual(accepted(parseSettingsFile({})), legacyDefaults);
  const s = accepted(parseSettingsFile({ v: 1, title: 'Сессия', policy: { maxOwned: 2, claims: false } }));
  assert.deepEqual(s.policy, { ...defaultSettings().policy, maxOwned: 2, claims: false });
  assert.equal(s.title, 'Сессия');
  hasIssue(refused(parseSettingsFile({ statLabels: ['1', '2', '3', '4', '5'] })), '/statLabels', 'count');
  assert.deepEqual(accepted(parseSettingsFile({ wealth: ['', 'снимает комнату'] })).wealth, ['', 'снимает комнату']);
  hasIssue(refused(parseSettingsFile({ wealth: Array(8).fill('') })), '/wealth', 'count');
  hasIssue(refused(parseSettingsFile({ statLabels: ['1', '2', '3', '4', '5', ''] })), '/statLabels/5', 'length');
  hasIssue(refused(parseSettingsFile({ policy: { maxOwned: 13 } })), '/policy/maxOwned', 'range');
  hasIssue(refused(parseSettingsFile({ policy: { claims: 'yes' } })), '/policy/claims', 'type');
  hasIssue(refused(parseSettingsFile({ title: '' })), '/title', 'length');
  const kept = parseSettingsFile({ counterPresets: ['ПЭ'], policy: { extra: 1 } });
  hasIssue(warningsOf(kept), '/counterPresets', 'unknown-key', 'warn');
  hasIssue(warningsOf(kept), '/policy/extra', 'unknown-key', 'warn');
});

const TABLE = () => JSON.parse(`{
  "v": 1,
  "scene": "example",
  "tokens": [
    { "id": "tok1", "char": "rin", "p": [1.5, 0, -2.25], "ry": 0, "hidden": false, "label": null, "vitals": null },
    { "id": "tok2", "char": "curse-2", "p": [0, 0, 0], "ry": -1.571, "hidden": true, "label": "Проклятие 2",
      "vitals": { "hp": 3, "hpMax": 7, "hpTemp": 0, "counters": [] } }
  ]
}`) as Record<string, any>;

test('a table file: tokens with unique ids, feet on the floor rounded to millimetres, facing wrapped', () => {
  const expected = TABLE();
  delete expected.v;
  assert.deepEqual(accepted(parseTableFile(TABLE(), 'example')), expected);
  assert.deepEqual(accepted(parseTableFile({}, 'example')), { scene: 'example', tokens: [] });
  const t = accepted(parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [1.23456, 0, -0.0001], ry: 7 }] }, 'example'));
  assert.deepEqual(t.tokens[0], { id: 'a', char: 'rin', p: [1.235, 0, 0], ry: 0.717, hidden: false, label: null, vitals: null });
  assert.ok(!Object.is(t.tokens[0].p[2], -0));
  hasIssue(refused(parseTableFile({ scene: 'other' }, 'example')), '/scene', 'id-mismatch');
  const twice = TABLE();
  twice.tokens[1].id = 'tok1';
  // one figurine that does not read never costs the others: it is left out with a warning that names it
  const doubled = parseTableFile(twice, 'example');
  assert.deepEqual(accepted(doubled).tokens.map((x) => x.id), ['tok1']);
  hasIssue(warningsOf(doubled), '/tokens/1/id', 'invariant', 'warn');
  const footless = parseTableFile({ tokens: [{ id: 'a', char: 'rin' }, { id: 'b', char: 'rin', p: [0, 0, 0] }] }, 'example');
  assert.deepEqual(accepted(footless).tokens.map((x) => x.id), ['b']);
  hasIssue(warningsOf(footless), '/tokens/0', 'missing', 'warn');
  assert.ok(warningsOf(footless)[0].msg.includes('/tokens/0/p'));
  const far = parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [0, 0, 2001] }] }, 'example');
  assert.deepEqual(accepted(far).tokens, []);
  hasIssue(warningsOf(far), '/tokens/0', 'range', 'warn');
  hasIssue(refused(parseTableFile({ tokens: Array.from({ length: LIMITS.tokens + 1 }, (_, i) => ({ id: `t${i}`, char: 'rin', p: [0, 0, 0] })) }, 'example')), '/tokens', 'count');
  const warnings = warningsOf(parseTableFile(TABLE(), 'example', { character: (id) => id === 'rin' }));
  hasIssue(warnings, '/tokens/1/char', 'ref', 'warn');
});

test('a table file keeps the hit points opened to the players; anything but true is no mark, with a word', () => {
  const t = (id: string, openHp?: unknown) => ({ id, char: 'rin', p: [0, 0, 0], ...(openHp === undefined ? {} : { openHp }) });
  const r = parseTableFile({ scene: 'x', tokens: [t('a', true), t('b'), t('c', false), t('d', 'да')] }, 'x');
  assert.ok(r.ok);
  assert.deepEqual(r.value.tokens.map((x) => ('openHp' in x ? x.openHp : null)), [true, null, null, null]);
  const again = parseTableFile(JSON.parse(printTable(r.value)), 'x');
  assert.ok(again.ok);
  assert.deepEqual(again.value.tokens.map((x) => x.openHp), [true, undefined, undefined, undefined]);
});

test('a table file keeps that the players were told of a fall; anything but true is no mark, with a word', () => {
  const t = (id: string, toldDown: unknown) => ({ id, char: 'rin', p: [0, 0, 0], toldDown });
  const r = parseTableFile({ scene: 'x', tokens: [t('a', true), t('b', 1)] }, 'x');
  assert.ok(r.ok);
  assert.equal(r.warnings.length, 1);
  const again = parseTableFile(JSON.parse(printTable(r.value)), 'x');
  assert.ok(again.ok);
  assert.deepEqual(again.value.tokens.map((x) => x.toldDown), [true, undefined]);
});

test('the angles a table stores stay put when read again', () => {
  const rnd = mulberry32(4242);
  const near = [Math.PI, -Math.PI, 3.1415, 3.1416, -3.1415, -3.1416, 0, -0, 1e-4, -1e-4, 7, -7, 1e6];
  for (let n = 0; n < 2000; n++) {
    const ry = n < near.length ? near[n] : (rnd() - 0.5) * 40;
    const once = accepted(parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [0, 0, 0], ry }] }, 's')).tokens[0].ry;
    assert.ok(once > -Math.PI && once <= Math.PI, `${ry} → ${once}`);
    assert.equal(Math.round(once * 1000) / 1000, once);
    const twice = accepted(parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [0, 0, 0], ry: once }] }, 's')).tokens[0].ry;
    assert.equal(twice, once, `${ry} → ${once} → ${twice}`);
  }
});

test('the asset index: entries keyed by their id, of the kind the id says', () => {
  const entry = { id: '3fa9c1d2e4b5a6978812.webp', kind: 'image', bytes: 20480, name: 'rin.webp', by: 'gm', at: 1794510000000, w: 512, h: 512 };
  const value = accepted(parseAssetIndex({ v: 1, items: { [entry.id]: entry } }));
  assert.deepEqual(value, { items: { [entry.id]: entry } });
  assert.deepEqual(accepted(parseAssetIndex({})), { items: {} });
  hasIssue(refused(parseAssetIndex({ items: { 'rin.webp': entry } })), '/items/rin.webp', 'format');
  hasIssue(refused(parseAssetIndex({ items: { [entry.id]: { ...entry, id: 'aaaaaaaaaaaaaaaaaaaa.webp' } } })), `/items/${entry.id}/id`, 'id-mismatch');
  hasIssue(refused(parseAssetIndex({ items: { [entry.id]: { ...entry, kind: 'model' } } })), `/items/${entry.id}/kind`, 'format');
  hasIssue(refused(parseAssetIndex({ items: { [entry.id]: { ...entry, bytes: -1 } } })), `/items/${entry.id}/bytes`, 'range');
  hasIssue(refused(parseAssetIndex({ items: [] })), '/items', 'type');
});

// ── Round trips ──────────────────────────────────────────────────────────────

/** What the store does with a file: decode, parse, print. */
function reprint<T>(text: string, parse: (raw: unknown) => Result<T>, print: (v: T) => string): string {
  return print(accepted(parse(accepted(decodeJsonText(enc(text), 10_000_000)))));
}

test('a printed file read and printed again gives the same text, for every kind of file', () => {
  const kinds: Array<[string, (raw: unknown) => Result<any>, (v: any) => string]> = [
    [RIN_TEXT, (raw) => parseRin(raw), printCharacter],
    [STRIKE_TEXT, (raw) => parseStrike(raw), (a) => printAbility(a, PERMISSIVE_HOOKS)],
    [JSON.stringify({ title: 'К', policy: { claims: false, x: [1] } }), (raw) => parseSettingsFile(raw), printSettings],
    [JSON.stringify(TABLE()), (raw) => parseTableFile(raw, 'example'), printTable],
  ];
  for (const [text, parse, print] of kinds) {
    const once = reprint(text, parse, print);
    assert.equal(reprint(once, parse, print), once);
  }
});

test('300 varied character files: what the parser accepts prints to a text that reads back the same', () => {
  const rnd = mulberry32(777);
  const tricky = ['Ре\u{301}н', 'a\u{0}b', '  два  пробела ', 'строка\nвторая', '\u{1f642}', 'x\u{202e}y', 'e\u{200d}\u{301}', '«ё»'];
  const pick = <T>(list: T[]) => list[Math.floor(rnd() * list.length)];
  let checked = 0;
  for (let n = 0; n < 300; n++) {
    const raw = rinWith((r) => {
      r.name = pick(tricky);
      r.subtitle = pick(tricky);
      r.notes = pick(tricky) + pick(tricky);
      r.vitals.counters[0].name = pick(tricky);
      r.look.scale = 0.2 + rnd() * 5.8;
      r.extra = { text: pick(tricky), n: rnd() };
    });
    const first = parseRin(raw);
    if (!first.ok) continue;
    const text = printCharacter(first.value);
    assert.equal(reprint(text, (x) => parseRin(x), printCharacter), text);
    checked++;
  }
  assert.ok(checked > 200, `only ${checked} files were accepted`);
});

// ── Request readers ──────────────────────────────────────────────────────────

const READ = createReaders(PERMISSIVE_HOOKS);
type Event = keyof Requests;

function readOk<E extends Event>(event: E, raw: unknown): Requests[E]['req'] {
  return accepted(READ[event](raw));
}

function readBad(event: Event, raw: unknown, path: string, code: IssueCode): void {
  hasIssue(refused(READ[event](raw)), path, code);
}

const LOOK = { kind: 'standee', color: '#4aa3ff', scale: 1.2, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const TAG = textTag('старый текст');

/** One valid request per event: the base of the fuzz below. */
const VALID: { [E in Event]: Requests[E]['req'] } = {
  'undo:step': { n: 'p1', again: true },
  'session:control': { action: 'start', rev: 1 },
  'rename': { to: 'Катя', carry: true },
  'door:watch': {},
  'players:set': { op: { kind: 'add', name: 'Катя' } },
  'player:admit': { id: 'k1', ok: true },
  'tv:set': { op: { kind: 'sound', on: true } },
  'tv:connect': { code: '0427' },
  'char:create': { kind: 'pc', name: 'Рин', init: { look: LOOK as Look } },
  'char:patch': {
    id: 'rin',
    set: {
      name: 'Рин', subtitle: '', portrait: null, look: LOOK as Look, stats: [16, 14, 15, 10, 12, 8], defense: 15, speed: 30,
      vitals: { hp: 7, hpTemp: 2 },
      counters: [
        { op: 'add', name: 'ПЭ', cur: 4, max: 4 }, { op: 'set', id: 'c1', cur: 3 }, { op: 'remove', id: 'c2' }, { op: 'order', ids: ['c1', 'c3'] },
      ],
      notes: { base: TAG, text: 'строка 1\nстрока 2' }, abilities: ['cursed-strike'], gmNotes: { base: TAG, text: '' },
      owner: 'Катя', kind: 'pc', unique: true,
    },
  },
  'item:give': { from: 'rin', item: 'rope', to: 'mio', qty: 2 },
  'item:back': { id: 'j-1' },
  'char:claim': { id: 'rin' },
  'char:release': { id: 'rin' },
  'char:delete': { id: 'rin' },
  'char:removed': {},
  'char:restore': { id: 'rin', copy: '20261225-101010-2.deleted.json' },
  'token:add': { char: 'curse-2', at: [[1, 0, 2], [2, 0, 2]], ry: 1.5, hidden: true, label: null },
  'token:move': { id: 'tok1', p: [1.5, 0, -2.25], ry: 0.5, final: true },
  'token:patch': { id: 'tok2', hidden: false, label: 'Проклятие 3', vitals: { hp: 3 }, counters: [{ op: 'set', id: 'c1', cur: 0 }] },
  'token:remove': { ids: ['tok1', 'tok2'] },
  'ability:new': { name: 'Новый удар', from: 'cursed-strike' },
  'ability:save': {
    id: 'cursed-strike',
    base: 1794510000123,
    ops: [
      { path: '/fx/blocks/1/at', value: 0.3 }, { path: '/target/area', remove: true }, { path: '/name', value: 'Удар' },
      { path: '/icon/glyph', value: '*' }, { path: '/fx/palette/main', value: '#ffffff' }, { path: '/fx/blocks/0/list', value: [1, 'a', true, null] },
      { path: '/range', value: null }, { path: '/fx/a~1b~0c', value: 1 },
    ],
  },
  'ability:block': { id: 'cursed-strike', base: 3, op: { kind: 'move', at: 1, to: 0 } },
  'ability:delete': { id: 'cursed-strike' },
  'ability:status': { id: 'cursed-strike', base: 3, status: 'approved' },
  'ability:remark': { id: 'cursed-strike', op: { kind: 'add', text: 'Сделай медленнее', t: 0.95, block: 'punch' } },
  'asset:ticket': { kind: 'image', bytes: 1000 },
  'asset:list': {},
  'cast': { ability: 'cursed-strike', caster: 'tok1', aim: { token: 'tok2', point: null, targets: [], dest: null }, dry: false },
  'cast:stop': { id: null },
  'cast:saves': { id: 'c-1', tokens: ['tok1', 'tok2'], own: true },
  'campaign:patch': { title: 'Сессия', statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'], policy: { claims: false, maxOwned: 2 } },
  'file:resolve': { file: 'abilities/hollow-purple.json', action: 'overwrite' },
  'turn:set': { op: { kind: 'next' } },
  'object:set': { op: { kind: 'patch', id: 'crate-1', set: { traits: { hp: { cur: 4, max: 10, tough: 0, at0: 'break' } }, hidden: true } } },
  'object:lib': { op: { kind: 'list' } },
  'construct': { caster: 't1', item: 'made-knife', at: [1, 0, 2], ry: 0.5, reaction: true },
  'construct:list': {},
  'make': { caster: 't1', ability: 'fetch', item: 'rope', at: [1, 0, 2] },
  'stash:take': { caster: 't1', ability: 'esoteric-take', item: 'camera' },
  'roll': { formula: '2d20kh1+5', label: 'Атлетика', vis: 'gm', from: { kind: 'skill', ref: 'athletics' } },
  'roll:landed': { id: 'k3v9q0x7m2ab' },
  'roll:ask': { to: ['Катя'], what: { kind: 'row', row: 'skill.perception' }, note: 'что-то шуршит', vis: 'gm' },
  'roll:unask': { id: 'k3v9q0x7m2ab' },
  'chronicle:places': { places: [{ name: 'Колодец', p: [1, 0, -2.5] }, { name: 'Двор', p: [0, 0, 0] }] },
  'say': { text: 'Я открываю дверь', to: 'gm' },
  'picture:show': { asset: `${'a1'.repeat(10)}.webp` as AssetId, title: 'Письмо', to: ['Катя'] },
  'picture:hide': {},
  'picture:forget': { id: 'j-1' },
  'picture:deck': { deck: [{ asset: `${'a1'.repeat(10)}.webp` as AssetId, title: '' }] },
  'journal:service': { on: true },
  'sight:check': { hash: '0123456789abcdef', build: 'fedcba9876543210' },
  'sight:put': { data: Uint8Array.from([1, 2, 3]), build: '' },
  'sight:drop': { build: 'fedcba9876543210', why: 'empty' },
  'sight:frames': { data: Uint8Array.from([1, 2, 3]), build: '' },
  'sight:get': {},
  'fog:eyes': { char: 'ilya' },
  'fog:dir': {},
  'fog:reset': { char: null },
  'fog:crossed': { token: 't-ilya', back: true },
  'mask:set': { op: { kind: 'add', action: { kind: 'stroke', mode: 'close', r: 1, points: [[0, 0], [2, 1]] } } },
  'door:set': { id: 'door-a1', open: true },
  'walls:forget': {},
  'walls:as': { name: 'Илья' },
  'encounter:save': { id: 'ambush', name: 'Засада у моста', tokens: ['t1', 't2'] },
  'encounter:set': { id: 'ambush', name: 'Засада', gone: true },
  'encounter:place': { id: 'ambush', figures: [{ char: 'rin', p: [1, 0, 2], ry: 0.5, label: null }] },
  'party:land': { to: [{ char: 'rin', p: [1, 0, 2] }] },
  'stairs:go': { place: 'stairs-1', token: 'tok-1' },
  'floor:show': { id: 'up', on: true },
  'walls:parts': {},
  'sketch:draw': { color: 0, points: [[0, 0], [2.5, 1]] },
  'sketch:erase': { ids: ['k3v9q0x7m2ab'] },
  'sketch:clear': {},
  'sound:play': { channel: 'music', asset: `${'a1'.repeat(10)}.mp3` },
  'sound:set': { channel: 'ambient', volume: 0.35, loop: false },
  'sound:stop': { channel: 'music' },
  'sound:list': { items: [{ asset: `${'a1'.repeat(10)}.mp3`, ms: 184_000 }], shuffle: true },
  'sound:next': { index: 2 },
  'sound:mark': { asset: `${'a1'.repeat(10)}.mp3`, on: true },
};

/** As the wire carries a request: JSON, except binary members, which Socket.IO sends as they are. */
function wire(v: unknown): unknown {
  return JSON.parse(
    JSON.stringify(v, (_k, x: unknown) => (x instanceof Uint8Array ? { $bytes: [...x] } : x)),
    (_k, x: unknown) => (x !== null && typeof x === 'object' && '$bytes' in x ? Uint8Array.from((x as { $bytes: number[] }).$bytes) : x),
  );
}

test('every request has a reader, and each valid sample is read back as sent', () => {
  for (const event of Object.keys(VALID) as Event[]) {
    const r = READ[event](wire(VALID[event]));
    assert.deepEqual(accepted(r), VALID[event], event);
  }
  assert.deepEqual(Object.keys(READ).sort(), Object.keys(VALID).sort());
});

test('a request is an object with exactly its own keys', () => {
  for (const event of Object.keys(VALID) as Event[]) {
    for (const raw of [null, 5, 'x', [], [VALID[event]]]) readBad(event, raw, '', 'type');
    readBad(event, { ...VALID[event], extra: 1 }, '/extra', 'unknown-key');
    // an instance of something else is no plain object, whatever members it has
    readBad(event, Object.assign(Object.create({ inherited: 1 }), VALID[event]), '', 'type');
  }
  readBad('char:patch', { id: 'rin', set: { nickname: 'x' } }, '/set/nickname', 'unknown-key');
  readBad('char:patch', { id: 'rin', set: { vitals: { mana: 1 } } }, '/set/vitals/mana', 'unknown-key');
  readBad('cast:stop', {}, '/id', 'missing');
  readBad('cast:saves', { id: 'c-1', tokens: [] }, '/tokens', 'count');
  readBad('cast:saves', { id: 'c-1', tokens: ['tok1'], dc: 3 }, '/dc', 'unknown-key');
  readBad('char:patch', { id: 'rin' }, '/set', 'missing');
});

test('roll: a formula the dice module reads, a label, one of three visibilities, an optional source', () => {
  assert.deepEqual(readOk('roll', { formula: '1d20', label: '', vis: 'all' }), { formula: '1d20', label: '', vis: 'all' });
  assert.deepEqual(readOk('roll', { formula: 'd6', label: 'x', vis: 'me', from: { kind: 'free', ref: '' } }).from, { kind: 'free', ref: '' });
  readBad('roll', { formula: '1d7', label: '', vis: 'all' }, '/formula', 'format');
  readBad('roll', { formula: '5', label: '', vis: 'all' }, '/formula', 'format');
  readBad('roll', { formula: '', label: '', vis: 'all' }, '/formula', 'length');
  readBad('roll', { formula: '1d6+'.repeat(30) + '1', label: '', vis: 'all' }, '/formula', 'length');
  readBad('roll', { formula: '1d6', label: 'К'.repeat(LIMITS.rollLabel + 1), vis: 'all' }, '/label', 'length');
  readBad('roll', { formula: '1d6', label: '', vis: 'gm-only' }, '/vis', 'format');
  readBad('roll', { formula: '1d6', vis: 'all' }, '/label', 'missing');
  readBad('roll', { formula: '1d6', label: '', vis: 'all', from: { kind: 'luck', ref: '' } }, '/from/kind', 'format');
  readBad('roll', { formula: '1d6', label: '', vis: 'all', from: { kind: 'skill', ref: 'r'.repeat(LIMITS.rollRef + 1) } }, '/from/ref', 'length');
  readBad('roll', { formula: '1d6', label: '', vis: 'all', from: { kind: 'skill' } }, '/from/ref', 'missing');
  readBad('roll:landed', { id: 'Not An Id' }, '/id', 'format');
});

test('roll:ask: a row every sheet has or a formula, names of players, words of one line', () => {
  const base = VALID['roll:ask'];
  for (const row of ['stat.0', 'save.5', 'skill.stealth', 'init']) assert.deepEqual(readOk('roll:ask', { ...base, what: { kind: 'row', row } }).what, { kind: 'row', row });
  for (const row of ['ce', 'custom.c1', 'stat.6', 'skill.luck', '']) readBad('roll:ask', { ...base, what: { kind: 'row', row } }, '/what/row', 'format');
  assert.deepEqual(readOk('roll:ask', { ...base, what: { kind: 'formula', formula: '2d6+3' } }).what, { kind: 'formula', formula: '2d6+3' });
  readBad('roll:ask', { ...base, what: { kind: 'formula', formula: '1d7' } }, '/what/formula', 'format');
  readBad('roll:ask', { ...base, to: [] }, '/to', 'count');
  readBad('roll:ask', { ...base, note: 'я'.repeat(LIMITS.rollAskNote + 1) }, '/note', 'length');
  readBad('roll:ask', { ...base, vis: 'me' }, '/vis', 'format');
});

test('say: one cleaned line of 1..LIMITS.sayText characters, to all or to the GM', () => {
  assert.deepEqual(readOk('say', { text: '  Привет,\n  всем  ', to: 'all' }), { text: 'Привет, всем', to: 'all' });
  assert.equal(readOk('say', { text: 'я'.repeat(LIMITS.sayText), to: 'gm' }).text.length, LIMITS.sayText);
  readBad('say', { text: 'я'.repeat(LIMITS.sayText + 1), to: 'all' }, '/text', 'length');
  readBad('say', { text: '   ', to: 'all' }, '/text', 'length');
  readBad('say', { text: 'x', to: 'Катя' }, '/to', 'format');
  readBad('say', { text: 'x' }, '/to', 'missing');
  assert.deepEqual(readOk('say', { text: 'x', to: 'gm', names: ['Катя'] }), { text: 'x', to: 'gm', names: ['Катя'] });
  readBad('say', { text: 'x', to: 'all', names: ['Катя'] }, '/names', 'invariant');
  readBad('say', { text: 'x', to: 'gm', names: [] }, '/names', 'count');
  readBad('journal:service', { on: 'yes' }, '/on', 'type');
  readBad('picture:show', { ...VALID['picture:show'], asset: `${'a1'.repeat(10)}.glb` }, '/asset', 'format');
  readBad('picture:show', { ...VALID['picture:show'], asset: '../players.json' }, '/asset', 'format');
  readBad('picture:show', { ...VALID['picture:show'], to: [] }, '/to', 'count');
  readBad('picture:deck', { deck: [{ asset: `${'a1'.repeat(10)}.mp3`, title: '' }] }, '/deck/0/asset', 'format');
  readBad('picture:deck', { deck: Array(LIMITS.pictureDeck + 1).fill(VALID['picture:deck'].deck[0]) }, '/deck', 'count');
});

test('sight: a hash of sixteen hex digits; a build id of sixteen or none; bytes as binary, at least one, at most the cap; why a drop', () => {
  readBad('sight:check', { hash: 'ABCDEF0123456789', build: '' }, '/hash', 'format');
  readBad('sight:check', { build: '' }, '/hash', 'missing');
  readBad('sight:check', { hash: '0123456789abcdef' }, '/build', 'missing');
  readBad('sight:check', { hash: '0123456789abcdef', build: 'abc' }, '/build', 'format');
  readBad('sight:put', { data: [1, 2, 3], build: '' }, '/data', 'type');
  readBad('sight:put', { data: 'AQID', build: '' }, '/data', 'type');
  readBad('sight:put', { data: new Uint8Array(0), build: '' }, '/data', 'range');
  readBad('sight:put', { data: new Uint8Array(LIMITS.sight.bytes + 1), build: '' }, '/data', 'range');
  readBad('sight:put', { data: Buffer.from([7]), build: 'ABCDEF0123456789' }, '/build', 'format');
  assert.equal(readOk('sight:put', { data: Buffer.from([7]), build: '' }).data[0], 7);
  readBad('sight:drop', { build: '', why: 'tired' }, '/why', 'format');
  readBad('sight:drop', { why: 'over' }, '/build', 'missing');
  readBad('fog:eyes', {}, '/char', 'missing');
  readBad('fog:eyes', { char: 'Илья!' }, '/char', 'format');
  assert.equal(readOk('fog:reset', { char: null }).char, null);
  assert.equal(readOk('campaign:patch', { fog: true }).fog, true);
  readBad('campaign:patch', { fog: 'yes' }, '/fog', 'type');
  assert.deepEqual(readOk('campaign:patch', { dark: { when: 'night', range: 9.144 } }).dark, { when: 'night', range: 9.144 });
  readBad('campaign:patch', { dark: { when: 'dusk', range: 9 } }, '/dark/when', 'format');
  readBad('campaign:patch', { dark: { when: 'night', range: 1 } }, '/dark/range', 'range');
  readBad('campaign:patch', { dark: { when: 'night' } }, '/dark/range', 'missing');
});

test('chronicle places: names and world points, within the caps', () => {
  readBad('chronicle:places', { places: [{ name: '', p: [0, 0, 0] }] }, '/places/0/name', 'length');
  readBad('chronicle:places', { places: [{ name: 'Двор', p: [0, 0] }] }, '/places/0/p', 'type');
  readBad('chronicle:places', { places: [{ name: 'Двор', p: [0, 0, 0], gm: true }] }, '/places/0/gm', 'unknown-key');
  readBad('chronicle:places', { places: Array.from({ length: LIMITS.chroniclePlaces + 1 }, () => ({ name: 'Двор', p: [0, 0, 0] })) }, '/places', 'count');
  assert.deepEqual(readOk('chronicle:places', { places: [] }), { places: [] });
});

test('rename: the new name is cleaned, and a name nobody could have is refused', () => {
  assert.deepEqual(readOk('rename', { to: '  Катя\u{200b} ', carry: false }), { to: 'Катя', carry: false });
  for (const to of ['', '   ', 'gm', 'GM', 'ведущий', '<>']) readBad('rename', { to, carry: true }, '/to', 'format');
  readBad('rename', { to: 'К'.repeat(LIMITS.playerName + 1), carry: true }, '/to', 'length');
  readBad('rename', { to: 'Катя' }, '/carry', 'missing');
  readBad('rename', { to: 'Катя', carry: 1 }, '/carry', 'type');
});

test('players:set: add, a new key and removal by a cleaned name; never a key from the page', () => {
  assert.deepEqual(readOk('players:set', { op: { kind: 'add', name: '  Мио ' } }), { op: { kind: 'add', name: 'Мио' } });
  assert.deepEqual(readOk('players:set', { op: { kind: 'rekey', name: 'Мио' } }), { op: { kind: 'rekey', name: 'Мио' } });
  assert.deepEqual(readOk('players:set', { op: { kind: 'remove', name: 'Мио' } }), { op: { kind: 'remove', name: 'Мио' } });
  readBad('players:set', { op: { kind: 'rename', name: 'Мио' } }, '/op/kind', 'format');
  for (const name of ['', 'gm', 'ведущий']) readBad('players:set', { op: { kind: 'add', name } }, '/op/name', 'format');
  readBad('players:set', { op: { kind: 'add', name: 'Мио', key: 'AAAAAAAAAAAAAAAAAAAAAA' } }, '/op/key', 'unknown-key');
});

test('character requests: kinds, names, ids, and a patch member by member', () => {
  readBad('char:create', { kind: 'boss', name: 'x' }, '/kind', 'format');
  readBad('char:create', { kind: 'pc', name: '' }, '/name', 'length');
  readBad('char:create', { kind: 'pc', name: 'x', from: 'Rin' }, '/from', 'format');
  readBad('char:create', { kind: 'pc', name: 'x', init: { look: { kind: 'nope' } } }, '/init/look/kind', 'format');
  readBad('char:claim', { id: 'con' }, '/id', 'format');
  for (const qty of [0, 1.5, 100_000]) readBad('item:give', { from: 'rin', item: 'rope', to: 'mio', qty }, '/qty', qty === 1.5 ? 'type' : 'range');
  const patch = (set: unknown) => ({ id: 'rin', set });
  const cases: Array<[unknown, string, IssueCode]> = [
    [{ stats: [1, 2, 3] }, '/set/stats', 'count'],
    [{ stats: [1, 2, 3, 4, 5, 6.5] }, '/set/stats/5', 'type'],
    [{ vitals: { hp: 1.5 } }, '/set/vitals/hp', 'type'],
    [{ vitals: { hpTemp: -1 } }, '/set/vitals/hpTemp', 'range'],
    [{ counters: [{ op: 'jump' }] }, '/set/counters/0/op', 'format'],
    [{ counters: [{ op: 'set', id: 'c1' }] }, '/set/counters/0', 'missing'],
    [{ counters: [{ op: 'add', name: 'x', cur: 1 }] }, '/set/counters/0/max', 'missing'],
    [{ counters: [{ op: 'add', name: '', cur: 1, max: null }] }, '/set/counters/0/name', 'length'],
    [{ counters: [{ op: 'order', ids: ['a', 'a'] }] }, '/set/counters/0/ids/1', 'invariant'],
    [{ counters: [{ op: 'remove', id: 'c1', cur: 1 }] }, '/set/counters/0/cur', 'unknown-key'],
    [{ notes: { base: 'xyz', text: '' } }, '/set/notes/base', 'format'],
    [{ notes: { base: TAG } }, '/set/notes/text', 'missing'],
    [{ notes: { base: TAG, text: 'x'.repeat(LIMITS.notes + 1) } }, '/set/notes/text', 'length'],
    [{ abilities: ['a', 'a'] }, '/set/abilities/1', 'invariant'],
    [{ owner: '' }, '/set/owner', 'format'],
    [{ portrait: 'aaaaaaaaaaaaaaaaaaaa.glb' }, '/set/portrait', 'format'],
    [{ look: { ...LOOK, figure: { pad: 'x'.repeat(LIMITS.lookBytes) } } }, '/set/look', 'size'],
    [{ kind: 'boss' }, '/set/kind', 'format'],
    [{ unique: 'yes' }, '/set/unique', 'type'],
    [{ defense: 100 }, '/set/defense', 'range'],
    [{ name: 'Р'.repeat(LIMITS.charName + 1) }, '/set/name', 'length'],
  ];
  for (const [set, path, code] of cases) readBad('char:patch', patch(set), path, code);
  assert.deepEqual(readOk('char:patch', patch({ notes: { base: TAG, text: 'a\r\nb' } })).set.notes, { base: TAG, text: 'a\nb' });
  assert.deepEqual(readOk('char:patch', patch({})), { id: 'rin', set: {} });
});

test('token requests: points inside the world, facing wrapped, labels and counts within their limits', () => {
  const add = readOk('token:add', { char: 'rin', at: [[1.23456, 0, 2]], ry: 4 });
  assert.deepEqual(add.at, [[1.235, 0, 2]]);
  assert.equal(add.ry, Math.round((4 - 2 * Math.PI) * 1000) / 1000);
  readBad('token:add', { char: 'rin', at: [] }, '/at', 'count');
  readBad('token:add', { char: 'rin', at: Array.from({ length: LIMITS.tokensPerAdd + 1 }, () => [0, 0, 0]) }, '/at', 'count');
  readBad('token:add', { char: 'rin', at: [[1, 2]] }, '/at/0', 'type');
  readBad('token:add', { char: 'rin', at: [[3000, 0, 0]] }, '/at/0', 'range');
  readBad('token:add', { char: 'rin', at: [[0, 0, 0]], label: '' }, '/label', 'length');
  readBad('token:add', { char: 'rin', at: [[0, 0, 0]], label: 'x'.repeat(LIMITS.label + 1) }, '/label', 'length');
  readBad('token:add', { char: 'rin', at: [[0, 0, 0]], hidden: 'yes' }, '/hidden', 'type');
  readBad('token:move', { id: 'tok1', p: [0, 0, 0] }, '/final', 'missing');
  readBad('token:move', { id: 'tok1', p: [0, 0, 0], ry: Number.NaN, final: false }, '/ry', 'type');
  readBad('token:remove', { ids: [] }, '/ids', 'count');
  readBad('token:remove', { ids: Array.from({ length: LIMITS.removeIds + 1 }, (_, i) => `t${i}`) }, '/ids', 'count');
  readBad('token:remove', { ids: ['a', 'a'] }, '/ids/1', 'invariant');
  readBad('token:patch', { id: 'tok1', vitals: { hp: '3' } }, '/vitals/hp', 'type');
  // an emoji cut in two on the page
  readBad('token:patch', { id: 'tok1', label: 'Страж \u{d83d}' }, '/label', 'format');
});

test('ability saves: pointers into the editable parts only, leaf values only, between 1 and 200 operations', () => {
  const save = (op: unknown) => ({ id: 'cursed-strike', base: 1, ops: [op] });
  for (const path of [
    '/id', '/status', '/approvedTag', '/remarks/0/text', '/remarks', '/unknown', 'name', '', '/', '/fx', '/icon', '/target',
    '/name/x', '/range/0', '/fx/__proto__/x', '/fx/blocks/constructor', '/target/prototype', '/fx/a~2b', '/fx/a~',
    '/roll', '/roll/junk', '/roll/junk/deep', '/roll/save/dc', '/roll/save/stat/0', '/roll/damage/x',
    '/choice', '/choice/junk', '/choice/min/0',
  ]) {
    readBad('ability:save', save({ path, value: 1 }), '/ops/0/path', 'format');
  }
  readBad('ability:save', save({ path: '/name', value: { a: 1 } }), '/ops/0/value', 'type');
  readBad('ability:save', save({ path: '/name', value: [[1]] }), '/ops/0/value', 'type');
  readBad('ability:save', save({ path: '/name', value: Number.POSITIVE_INFINITY }), '/ops/0/value', 'type');
  readBad('ability:save', save({ path: '/name' }), '/ops/0/value', 'missing');
  readBad('ability:save', save({ path: '/name', remove: false }), '/ops/0/remove', 'format');
  readBad('ability:save', save({ path: '/name', value: 'x', remove: true }), '/ops/0/value', 'unknown-key');
  readBad('ability:save', { id: 'cursed-strike', base: 1, ops: [] }, '/ops', 'count');
  readBad('ability:save', { id: 'cursed-strike', base: 1, ops: Array.from({ length: LIMITS.saveOps + 1 }, () => ({ path: '/name', value: 'x' })) }, '/ops', 'count');
  readBad('ability:save', { id: 'cursed-strike', base: -1, ops: [{ path: '/name', value: 'x' }] }, '/base', 'range');
  readBad('ability:save', { id: 'cursed-strike', base: 1.5, ops: [{ path: '/name', value: 'x' }] }, '/base', 'type');
  readBad('ability:status', { id: 'cursed-strike', base: 1, status: 'changed' }, '/status', 'format');
});

test('remark operations address a remark by its time; an added remark may name a moment and a block', () => {
  const remark = (op: unknown) => ({ id: 'cursed-strike', op });
  assert.deepEqual(readOk('ability:remark', remark({ kind: 'add', text: 'a\nb', t: 0.951234, block: 3 })).op, { kind: 'add', text: 'a\nb', t: 0.951, block: 3 });
  assert.deepEqual(readOk('ability:remark', remark({ kind: 'done', at: 1794510000000, done: true })).op, { kind: 'done', at: 1794510000000, done: true });
  assert.deepEqual(readOk('ability:remark', remark({ kind: 'remove', at: 5 })).op, { kind: 'remove', at: 5 });
  const cases: Array<[unknown, string, IssueCode]> = [
    [{ kind: 'edit', at: 5 }, '/op/kind', 'format'],
    [{ kind: 'add', text: '' }, '/op/text', 'length'],
    [{ kind: 'add', text: 'x', t: 61 }, '/op/t', 'range'],
    [{ kind: 'add', text: 'x', block: 32 }, '/op/block', 'range'],
    [{ kind: 'add', text: 'x', block: '' }, '/op/block', 'length'],
    [{ kind: 'done', at: 0, done: true }, '/op/at', 'range'],
    [{ kind: 'done', at: 5 }, '/op/done', 'missing'],
    [{ kind: 'remove', at: 1.5 }, '/op/at', 'type'],
    [{ kind: 'remove', at: 5, text: 'x' }, '/op/text', 'unknown-key'],
  ];
  for (const [op, path, code] of cases) readBad('ability:remark', remark(op), path, code);
});

test('a cast: ids, an aim and an fx as JSON objects within their caps, copied; a dry flag', () => {
  const sent = { ability: 'cursed-strike', caster: 'tok1', aim: { token: 'tok2', point: [1, 0, 1], targets: ['a'], dest: null }, fx: { blocks: [{ type: 'burst' }] }, dry: true };
  const read = readOk('cast', sent);
  assert.deepEqual(read, sent);
  assert.ok(sharesNothing(sent, read));
  readBad('cast', { ...sent, aim: 'tok2' }, '/aim', 'type');
  readBad('cast', { ...sent, aim: { pad: 'x'.repeat(LIMITS.aimBytes) } }, '/aim', 'size');
  readBad('cast', { ...sent, fx: [] }, '/fx', 'type');
  readBad('cast', { ...sent, fx: { pad: 'x'.repeat(LIMITS.fxBytes) } }, '/fx', 'size');
  readBad('cast', { ...sent, dry: 'yes' }, '/dry', 'type');
  readBad('cast', { ...sent, caster: 'Tok' }, '/caster', 'format');
  readBad('cast', { ability: 'x', caster: 'y' }, '/aim', 'missing');
  assert.deepEqual(readOk('cast:stop', { id: 'c1' }), { id: 'c1' });
});

test('assets, campaign settings and file repairs', () => {
  readBad('asset:ticket', { kind: 'image', bytes: 0 }, '/bytes', 'range');
  readBad('asset:ticket', { kind: 'video', bytes: 10 }, '/kind', 'format');
  assert.deepEqual(readOk('campaign:patch', {}), {});
  readBad('campaign:patch', { statLabels: ['1', '2', '3', '4', '5'] }, '/statLabels', 'count');
  readBad('campaign:patch', { policy: { maxOwned: 13 } }, '/policy/maxOwned', 'range');
  readBad('campaign:patch', { policy: { other: true } }, '/policy/other', 'unknown-key');
  readBad('campaign:patch', { title: '' }, '/title', 'length');
  readBad('file:resolve', { file: 'abilities/x.json', action: 'delete' }, '/action', 'format');
  for (const file of ['', '../secret.json', 'abilities/../../x.json', '/etc/passwd', 'a\\b.json', 'C:/x.json', 'a\u{0}.json', 'x'.repeat(301)]) {
    readBad('file:resolve', { file, action: 'restore' }, '/file', 'format');
  }
  assert.deepEqual(readOk('file:resolve', { file: 'characters/Rin (1).json', action: 'restore' }).file, 'characters/Rin (1).json');
});

test('2 000 random JSON values per reader: no throw, and what is accepted shares nothing with what was sent', () => {
  const rnd = mulberry32(20261113);
  for (const event of Object.keys(VALID) as Event[]) {
    for (let n = 0; n < 2000; n++) {
      const raw = n % 2 === 0 ? randomJson(rnd, 4) : mutate(VALID[event], rnd);
      const r = READ[event](raw);
      if (r.ok) assert.ok(sharesNothing(raw, r.value), `${event}: ${JSON.stringify(raw)}`);
      else assert.ok(r.issues.length > 0 && r.issues.every((i) => typeof i.msg === 'string' && i.msg.length > 0), event);
    }
  }
});

test('2 000 random JSON values per file parser: no throw, and what is accepted shares nothing with the input', () => {
  const rnd = mulberry32(1113);
  const parsers: Array<[unknown, (raw: unknown) => Result<unknown>]> = [
    [rin(), (raw) => parseRin(raw)],
    [strike(), (raw) => parseStrike(raw)],
    [defaultSettings(), (raw) => parseSettingsFile(raw)],
    [TABLE(), (raw) => parseTableFile(raw, 'example')],
    [{ items: {} }, (raw) => parseAssetIndex(raw)],
  ];
  for (const [sample, parse] of parsers) {
    for (let n = 0; n < 2000; n++) {
      const raw = n % 2 === 0 ? randomJson(rnd, 4) : mutate(sample, rnd);
      const r = parse(raw);
      if (r.ok) assert.ok(sharesNothing(raw, r.value), JSON.stringify(raw));
    }
  }
});

// ── Handshake and the scene relay ────────────────────────────────────────────

test('the handshake: the GM role is asked for, a player name is cleaned and cut as always, the protocol is a number', () => {
  assert.deepEqual(readHandshake({ role: 'gm', name: 'Катя', protocol: PROTOCOL }), { role: 'gm', name: '', key: null, device: null, protocol: PROTOCOL });
  assert.deepEqual(readHandshake({ role: 'player', name: '  Катя  ', protocol: PROTOCOL }), { role: 'player', name: 'Катя', key: null, device: null, protocol: PROTOCOL });
  // a personal key is read only when it is one: a key of another form is no key, and a GM page carries none
  const key = 'AAAAAAAAAAAAAAAAAAAAAA';
  assert.equal(readHandshake({ role: 'player', key, protocol: PROTOCOL }).key, key);
  assert.equal(readHandshake({ role: 'gm', key, protocol: PROTOCOL }).key, null);
  for (const bad of [`${key}A`, 'short', 42, null, ['x']]) assert.equal(readHandshake({ role: 'player', key: bad }).key, null);
  assert.equal(readHandshake({ name: 'К'.repeat(40) }).name, 'К'.repeat(LIMITS.playerName));
  for (const auth of [null, undefined, 5, 'gm', [], { role: 'admin' }]) {
    assert.deepEqual(readHandshake(auth), { role: 'player', name: '', key: null, device: null, protocol: null });
  }
  for (const protocol of ['2', 1.5, -1, null, Number.NaN]) assert.equal(readHandshake({ protocol }).protocol, null);
  assert.equal(readHandshake({ name: 'gm' }).name, '');
});

test('the scene relay keeps its limits: ids, shown things, props and their keys', () => {
  assert.equal(accepted(READ_LEGACY.id('cache-2')), 'cache-2');
  for (const id of ['Cache', 'x'.repeat(41), '', 5, null, 'a b']) refused(READ_LEGACY.id(id));
  const r = { id: 'cache', title: 'Тайник', level: 'cellar', object: { uuid: 'a1' }, view: { place: 'vault' } };
  assert.deepEqual(accepted(READ_LEGACY.reveal(r, true, null)), { r, fly: true, to: null });
  assert.deepEqual(accepted(READ_LEGACY.reveal({ ...r, extra: 1 }, 'yes', ['Катя'])), { r, fly: false, to: ['Катя'] });
  assert.equal(accepted(READ_LEGACY.reveal(r, false, undefined)).to, null);
  for (const to of [[], Array.from({ length: 13 }, () => 'x'), ['К'.repeat(25)], [5], 'Катя']) refused(READ_LEGACY.reveal(r, true, to));
  for (const bad of [{ ...r, title: 'x'.repeat(201) }, { ...r, level: 'Cellar' }, { ...r, object: null }, { ...r, view: 'vault' }, { ...r, id: undefined }]) {
    refused(READ_LEGACY.reveal(bad, true, null));
  }
  const prop = { id: 'grate', title: 'Решётка', level: 'hall', height: 2, object: { uuid: 'b2' }, keys: [[0, 0], [500, 1]] };
  assert.deepEqual(accepted(READ_LEGACY.prop(prop)), prop);
  for (const bad of [{ ...prop, height: 201 }, { ...prop, keys: [] }, { ...prop, keys: [[0, 2]] }, { ...prop, keys: Array.from({ length: 13 }, () => [0, 0]) }]) {
    refused(READ_LEGACY.prop(bad));
  }
  assert.deepEqual(accepted(READ_LEGACY.propKeys('grate', [[0, 0]])), { id: 'grate', keys: [[0, 0]] });
  refused(READ_LEGACY.propKeys('Grate', [[0, 0]]));
});

test('marks, camera looks and live switches from the relay', () => {
  assert.deepEqual(accepted(READ_LEGACY.mark({ p: [1, 2, 3], look: true })), { p: [1, 2, 3], look: true });
  assert.deepEqual(accepted(READ_LEGACY.mark({ p: [1, 2, 3], look: 'yes' })), { p: [1, 2, 3], look: false });
  refused(READ_LEGACY.mark({ p: [2001, 0, 0] }));
  refused(READ_LEGACY.mark(null));
  assert.deepEqual(accepted(READ_LEGACY.look({ position: [4000, 0, 0], target: [0, 1, 0] })), { position: [4000, 0, 0], target: [0, 1, 0] });
  refused(READ_LEGACY.look({ position: [5001, 0, 0], target: [0, 0, 0] }));
  refused(READ_LEGACY.look({ position: [0, 0, 0], target: [2001, 0, 0] }));
  assert.deepEqual(accepted(READ_LEGACY.settings({ camLock: true, marks: 'x', freeze: false, lockSheets: true, other: 1 })), { camLock: true, lockSheets: true });
  assert.deepEqual(accepted(READ_LEGACY.settings({ light: 'dusk' })), { light: 'dusk' });
  assert.deepEqual(accepted(READ_LEGACY.settings({ light: 'noon' })), {});
  assert.deepEqual(accepted(READ_LEGACY.settings({ weather: 'snow' })), { weather: 'snow' });
  assert.deepEqual(accepted(READ_LEGACY.settings({ weather: 'frogs' })), {});
  refused(READ_LEGACY.settings(null));
  const rnd = mulberry32(5);
  for (let n = 0; n < 2000; n++) {
    const raw = randomJson(rnd, 3);
    for (const read of [
      () => READ_LEGACY.reveal(raw, raw, raw), () => READ_LEGACY.prop(raw), () => READ_LEGACY.propKeys(raw, raw),
      () => READ_LEGACY.mark(raw), () => READ_LEGACY.look(raw), () => READ_LEGACY.settings(raw), () => READ_LEGACY.id(raw),
    ]) {
      const r = read();
      if (r.ok) assert.ok(sharesNothing(raw, r.value));
    }
  }
});

test('the legacy settings patch ignores the switch «Игроки» and its permission, which are gone; the rest applies', () => {
  const read = (p: unknown) => {
    const r = READ_LEGACY.settings(p);
    assert.ok(r.ok);
    return r.value;
  };
  assert.deepEqual(read({ players: 'stop' }), {});
  assert.deepEqual(read({ permit: ['Мио'], lockSheets: true }), { lockSheets: true });
  assert.deepEqual(read({ players: 'later', permit: [''], camLock: true, freeze: true }), { camLock: true });
});

test('an inventory holds at most LIMITS.inventoryAuthors authors: those with a choice and those with an item, together', () => {
  const item = (i: number, by: string) => ({ id: `item-${i}`, name: `вещь ${i}`, by });
  const keys = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `автор ${i + from}`);
  const withInv = (vis: Record<string, string>, items: unknown[]) => rinWith((raw) => { raw.records.inventory = { vis, items }; });
  const half = LIMITS.inventoryAuthors / 2;
  const vis = Object.fromEntries(keys(half).map((k) => [k, 'gm']));
  // half with a choice, half with an item: all of them
  accepted(parseRin(withInv(vis, keys(half, half).map((k, i) => item(i, k)))));
  // one author more, by an item
  hasIssue(refused(parseRin(withInv(vis, keys(half + 1, half).map((k, i) => item(i, k))))), '/records/inventory', 'count');
  // an author with a choice and an item counts once
  accepted(parseRin(withInv(vis, [...keys(half), ...keys(half, half)].map((k, i) => item(i, k)))));
});

test('an ability roll reads near, the normal distance of a weapon, in feet within the range limits', () => {
  const read = (v: unknown) => { const out: Issue[] = []; return { value: abilityRoll(v, '/roll', out, {}), out }; };
  const ok = read({ attack: ['pistol-9mm'], near: 100 });
  assert.deepEqual(ok.value, { attack: ['pistol-9mm'], near: 100 });
  assert.equal(ok.out.length, 0);
  for (const bad of [-1, LIMITS.range[1] + 1, '100']) {
    const r = read({ attack: ['pistol-9mm'], near: bad });
    assert.ok(r.out.some((i) => i.path === '/roll/near'), `near ${String(bad)} is refused`);
  }
  // the saving throw of the targets: one of the six, and a half only as `true`
  assert.deepEqual(read({ damage: '8d6', save: { stat: 1, half: true } }), { value: { damage: '8d6', save: { stat: 1, half: true } }, out: [] });
  assert.deepEqual(read({ save: { stat: 4 } }), { value: { save: { stat: 4 } }, out: [] });
  assert.deepEqual(read({ damage: '2d8+3', heals: true }), { value: { damage: '2d8+3', heals: true }, out: [] });
  const grown = { damage: '1d8', plus: 'ce', grows: [5, 11, 17] };
  assert.deepEqual(read(grown), { value: grown, out: [] });
  for (const [bad, path] of [[{ plus: 'str' }, '/roll/plus'], [{ grows: [0] }, '/roll/grows/0'], [{ grows: [5, 5] }, '/roll/grows/1'], [{ grows: [] }, '/roll/grows']] as const) {
    assert.ok(read({ damage: '1d8', ...bad }).out.some((i) => i.level === 'error' && i.path === path), path);
  }
  assert.ok(read({ damage: '2d8', heals: false }).out.some((i) => i.level === 'error' && i.path === '/roll/heals'));
  for (const bad of [{ stat: 6 }, { stat: 'dex' }, { half: true }, { stat: 1, half: false }, 'dex']) {
    assert.ok(read({ save: bad }).out.some((i) => i.level === 'error' && i.path.startsWith('/roll/save')), `save ${JSON.stringify(bad)} is refused`);
  }
});
